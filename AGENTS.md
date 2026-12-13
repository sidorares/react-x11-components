# AGENTS.md

Guidance for AI agents (and new contributors) working on
`@react-x11/components`.

## What this package is

A collection of components for
[react-x11](https://github.com/sidorares/react-x11) that do **not** belong in
the core package. Everything here is built on react-x11's public API — the
built-in host elements, or the `registerElement` seam in `react-x11/host` —
so nothing here needs a change to core to exist, and core does not grow to
carry it.

Read react-x11's own `AGENTS.md` first for how the renderer works. This file
only covers what is different about living out here.

## What belongs here, and what belongs in core

This is the governing decision for the whole repository. When a change
arrives that adds something, the first question is not "how" but "where".

**It belongs in react-x11 (core) when any one of these holds:**

- the vast majority of UI apps use it; or
- it depends on react-x11 internals — implementing it externally would mean
  exposing details that should not be public, or compromising performance; or
- it needs enough standards compliance that the behaviour is hard to agree on
  or to implement piecemeal.

**It belongs in `@react-x11/components` when all of these hold:**

- a smaller fraction of apps need it;
- it can be built on the public react-x11 API — core host elements, or the
  "register a custom element" path;
- it is big enough that core would pay for it, in install closure or in
  maintenance.

### The boundary can run _through_ a feature

The most useful worked example is 3D, because the line does not fall between
two features but inside one:

- **`<glarea>` stays in core.** It is a real child X window on a GLX visual,
  created top-down in the commit phase. That is renderer internals; there is
  no public API it could be built on.
- **The scene graph over it does not.** `<mesh>`, `<group>`, geometry and
  material nodes, a Three.js / react-three-fiber-shaped layer, `Canvas3D` —
  all of that is composition over a public element, wanted by a small
  fraction of apps, and heavy. That is this package.

Apply the same cut before assuming a whole subsystem moves or stays. Ask
which part is standing on internals and which part is standing on the
element.

### Four backends, and which side of them a component is on

core has four backends — X11, native macOS (Cocoa), Windows (Win32, Direct2D
and DirectWrite) and native Wayland (`createRoot({ backend })`,
`REACT_X11_BACKEND`) — and **the default assumption for anything added here
is that it runs on all of them** — because the things this package builds
on, host elements and the 2D context and the text engine contract, are what
every backend answers. Most of what is here needed no work at all to cross over;
what work there was is recorded where it happened, and is worth reading
before writing the next component:

- the glyph-run seams the vt terminal needs, and the degrade when an engine
  has none ("The terminal that is not somebody else's program");
- device versus logical pixels, which is the bug the second backend
  _introduced_ for every drawn element here, because 1x hid it
  ("Drawing beats composing");
- `CGContextStrokePath` being superlinear in subpath count, which is why
  `<Map>`'s `batchVertices` was a per-backend probe until core chunked the
  stroke itself ("A map, and the three caches under it");
- frame pacing, because a Cocoa window paints at the display's rate with no
  server backpressure behind it (`docs/prd-frame-pacing.md`).

**Three components embed over XEmbed, and that part of them is X11-only
for good**: `<Terminal>`'s embedded emulators, `<MediaPlayer>`'s mpv and VLC,
and `<TrayHost>`. macOS has no cross-process window embedding — react-x11's
own `docs/macos.md` says so and names this package in as much — Windows'
`<foreign>` refuses, since a cross-process child window there ties the two
programs' input queues together, and Wayland leaves another client's window
to the compositor. That is a wall, not a gap, so do not file it as one; the answer
where an app needs the capability on every backend is a native sibling,
which is what `backend="vt"` is for the terminal and `backend="ffmpeg"` is
for the player: a decoder pushing frames into core's `<video frames>`,
silent, drawn in the paint order (react-x11 `docs/architecture/video.md`
§8.3).

All three embedders degrade the same way there — `status: 'unavailable'` plus
`fallback` — and all three find out from the **app**, never the machine:
core's Cocoa and Windows `X` is a stub with no selection machinery and no
reparent, Wayland's has no reparent and no root window, and the headless
mock's has neither. `<TrayHost>`'s manager asks for
`SetSelectionOwner`; `canHostXEmbed(app)` in `src/embed/` asks that and
`ReparentWindow`, and `useEmbeddedClient` answers `'unavailable'` with an
`EmbedUnsupportedError` on the first render instead of trusting
`<foreign onReady>`. That is the trap the check closes: on the Cocoa backend
`<foreign>` still calls `onReady`, with `windowId: undefined`, so the two
spawning components used to run their plans with it — `xterm -into
undefined`, `mpv --wid=undefined` — over a blank pane, with no error.
`<Terminal backend="auto">` asks before its `PATH` probe, so a Mac with
XQuartz's xterm installed lands on vt, and `<MediaPlayer backend="auto">`
the same way lands on ffmpeg without looking for an mpv it could not use. **That is the posture to copy for
anything else that reaches for raw X**: ask the connection, answer on the
first render, and mount no `<foreign>` where it has no socket to be — on
core's headless mock one throws from the commit.

The rule this leaves for a new component: **if it can only work on one
backend, its docs page says which, in the first screenful.** A reader who
finds out from a blank window has been failed by the page.

## Layout

- `src/<component>/` — **one directory per component.** Each has an
  `index.ts` (the React component, its props interface, and the
  `registerElement` call if it has one) and whatever private modules it
  needs. No component imports another component.
- **Shared modules are directories too**, with their own `index.ts` and
  subpath, and the difference from a component is that they are
  side-effect free: `src/richtext/` (the styled-text element behind
  `<Markdown>`, `<Code>` and `<TerminalOutput>` — it paints per-run
  decoration and answers
  core's four text accessors, so a document selects across it — plus the
  edit menu a read-only surface offers, and links: the click hook and the
  link kinds whose hover cards show what a link points at), `src/codeblock/` (the look of a
  block of code: the palette, the runs and the chrome `<Code>` and
  `<Markdown>`'s fences share), `src/code-language/` (the tokenizer
  seam, the built-in languages, the token palettes — under `<CodeEditor>`,
  `<Code>` and `<Markdown>`'s fences alike), `src/ansi/` (a captured
  terminal session reduced to a document of styled spans: the escape-sequence
  parser, the flow reducer and the palette under `<TerminalOutput>`, with no
  React and no dependency in it) and `src/embed/` (the spawn,
  watch and hand-back lifecycle under `<Terminal>` and `<MediaPlayer>`,
  plus the `ProcessHost` seam — see "Running someone else's program"). A
  shared module never calls
  `registerElement` at module scope; `richtext` exports
  `registerRichText()` instead, and **each component that renders the
  element calls it at its own module scope**, so "a component registers
  its element in its own index.ts" keeps holding and an app that imports
  neither component registers nothing.
- `src/internal/` is the half-step **below** a shared module: code two
  components share — the height index, window, layout tick and
  scroll-reveal under `<Tree>`, `<Table>` and a long `<RichTextEditor>`,
  the typed `hx()` every composed widget writes its
  elements
  with, the change event and dismiss-on-blur subscription under
  `<Calendar>`/`<DatePicker>` and `<ColorPicker>`/`<ColorField>`, the
  signed distance field `<Map>`'s and `<Flow>`'s GL labels are drawn from
  (`sdf.ts`), and the blocks of lines `<Code>` and `<Markdown>`'s fences
  draw code in (`codelines.ts`) — that no app needs yet. `calendar/` is the
  one an app does reach: the month grid and its day arithmetic, which
  `src/calendar/` re-exports as `<Calendar>` and `<Html>` drops as a date
  input's picker, so the subpath stays its public face. Deliberately without an `index.ts`,
  so it has no subpath and no docs page; `test/docs.test.ts` and
  `scripts/check-package.ts` both key on `src/<name>/index.ts`, and that
  is the seam this uses. Giving it an `index.ts` and the full
  shared-module treatment is the promotion path.
- `src/index.ts` — the convenience barrel. Re-exports only. Never put
  anything with a side effect here.
- `dist/` — **the build output, and what ships.** `tsc` writes it, git
  ignores it, and nothing in the repo edits it by hand.
- `test/` — `node --test` files run through `tsx`, one per component plus
  the repo-wide guards (`treeshake.test.ts`, `package.test.ts`). **What a test
  makes up comes from `mulberry32`** (`test/mulberry32.ts`), whose numbers are
  all good. `seed * 1103515245 + 12345` on a double loses its low bits and
  comes round in 10,466 numbers, or 220 from some seeds, and the same on
  integers has a low bit that takes turns, so `seed % 6` can leave half of a
  test's cases unmade. Neither says so: `<Html>`'s `rem` was wrong in one
  generated document in twelve for as long as its tests could not make one.
- `test/html/` — `<Html>`'s tests, a file a subject (`floats.test.ts`,
  `tables.test.ts`, `media.test.ts`, …) over the `harness.ts` they share.
  They were one file of eighteen thousand lines that every change appended
  to, so any two changes conflicted at its end. **A new test goes in the
  file its subject has, beside the tests it is like**, and not at the end
  of the longest one; a helper a second file comes to need moves to
  `harness.ts`.
- `test/types/` — type-level tests, compiled by `npm run typecheck`.
- `scripts/check-package.ts` — the exports-map/publishability check. `tsc`
  is the build now, but it has no opinion about the exports map, so this
  still runs.
- `examples/` — one runnable file per component. These need a display: a real
  `$DISPLAY`, or a Mac running core's native backend
  (`REACT_X11_BACKEND=cocoa`), which is the cheapest way to see whether a
  component holds up on the other one. CI does not run them.
- `docs/` — the reference, one page per component under `docs/components/`,
  plus design documents. **The only copy** — see "Documentation".
- `website/` — the Docusaurus site that renders `docs/`. Its own
  `package.json` and lockfile; nothing in it is published to npm.

Two tsconfigs, and the split matters. `tsconfig.json` typechecks
_everything_ — `src`, `test`, `examples`, `scripts` — and emits nothing;
it is what `npm run typecheck` and your editor use. `tsconfig.build.json`
extends it, narrows `include` to `src`, and is the only config that writes
files. It also sets `types: []`, so a `process` or a `Buffer` that wanders
into `src/` fails the build instead of becoming a `@types/node` dependency
a consumer has to satisfy.

`src/richtext/` is the smallest worked example of the element half of all
this — one `registerElement` call, one `Node` subclass, one props interface —
and `src/code-editor/` is the same shape at full size, registering at its own
module scope the way a component does.

### Not every component registers an element

`<CodeEditor>` does; `<Calendar>` does not. A calendar is a composition of
`<box>`, `<text>` and `<canvas>` — there is nothing for the reconciler to
learn, so `src/calendar/` has no `registerElement` call, no JSX augmentation
and **no side effect at import time at all**. `src/color-picker/` is the same
shape and the sharper example of it: a saturation/value field _looks_ like an
element that should draw itself, and it is three `<canvas>` panes and a
couple of absolutely positioned `<box>` thumbs, because ntk's gradients do
the drawing server-side and a thumb that is a node is a thumb whose drag
repaints nothing else. Both shapes belong here; the `registerElement` seam is
a tool, not an entry requirement.

### Drawing beats composing when the viewport is a transform

`src/flow/` is the third shape, and the reason it is not the second is worth
recording because the next component with a viewport will face it too.

A graph editor looks like composition: a `<box>` per node, absolutely
positioned. It cannot be. Pan and zoom are a _transform_, and this renderer's
style vocabulary has no transform — so a composed graph would have to
re-render every node through React and re-lay-out every node through yoga on
every pointer step of a pan, and zoom could not scale text at all. `<Flow>`
therefore registers one element and draws the whole graph in its `paint`,
the way `<codeeditor>` draws a whole text editor: panning is two numbers and
one node's damage rect, zoom is arithmetic, and React sees nothing until the
graph itself changes.

What that costs is the thing react-flow is best known for — the default node
type is a `paint` callback rather than a React component. `FlowPainter`
exists so that a type's drawing is written against something that also works
on the mock backend.

**And then the escape hatch, which is worth understanding before it is
copied.** A node whose body is a form cannot be a picture, so a node type may
`render` a real react-x11 tree instead. The pane cannot _contain_ it —
`Node.paint` paints a node's children before the node's own drawing, so
anything mounted inside the pane would be painted over by the graph — so
`<Flow>` renders a `<box>` around the pane and mounts the bodies as
absolutely positioned _siblings_, at rectangles the pane hands over through
`onNodeBodies`. The pane stays the only thing that knows where a node is; the
React half only places boxes.

Three consequences are load-bearing and are documented at the seam: a mounted
body re-renders as the viewport moves (the cost the drawn path exists to
avoid, paid only by the nodes that opt in), it **zooms with the pane** — the
subtree is mounted in a box carrying core's `scale` prop (react-x11 2.6,
react-x11#452), which multiplies every length under it with CSS `zoom`
semantics rather than a transform, so a body is written in graph units and
its text is shaped at the size it is drawn at, and below `zoom` 0.6 it is not
mounted at all — and its type reserves a `headerHeight` strip the body does
not cover, because a node made entirely of text fields has nothing left to
drag.

The rule to carry forward: **ask whether the feature's viewport is a
transform.** If it is, the element draws, and anything that has to be a real
widget is mounted beside it rather than inside it. If it is not — a calendar,
a date picker — compose.

**And whichever it is, know which unit you are in.** react-x11 hands a
registered element two (its `docs/scale.md`): `abs`, `contentBox()`,
`this.style`, the paint context, `paintDamage()`, a rect handed to
`invalidate` or `scrollContents` and an a11y scene rect are _device_ pixels,
while a synthetic event's `x`/`y`, every style length an app writes and so
the boxes `<Flow>` mounts bodies in are _logical_ ones. On a 1x display —
the in-process server the suite runs on, XQuartz — the two coincide, which
is how `<Flow>` compared `ev.x` with `contentBox()` and passed everything,
then hovered at half the distance, panned at half speed and framed the graph
at half size the day react-x11's native macOS backend reported a retina
panel. The pane now thinks in logical pixels and converts at the crossings —
`_pane()`, `_screenRect()`'s device-grid rounding, `_claim()`, the blit, the
grid tile and the painter — and `test/flow.test.ts` runs its gestures at
`scale: 2`. A drawn element that compares `ev.x` with `this.abs` has the
same bug. The vt terminal, `<Html>`, `<RichText>` and the chart plot had it
and convert now — the terminal reads the event back through
`ev.nativeEvent` (core's own idiom, `_devicePoint`), the other three take
logical points at their public queries (`elementAtPoint`, `hrefAtPoint`,
`hitAt`) and multiply once inside — and each has a `scale: 2` test that
failed before. The same audit found the second shape of the bug, **a
constant that never passes through a style**: the terminal's default font
size, every CSS pixel `<Html>` lays out, a `TextRun.size`, a chart's gutters
and stroke widths were all drawn as device pixels and came out half size at
2x; each now multiplies by `this.scale` where it enters. `<Formula>`'s `size`
was the same shape — pixels per em that no style ever scales — so the
mathematics came out half the size of the text beside it; the node builds
its layout at `size × scale`, and everything downstream of the layout (`abs`,
the accessors, the paint) stays device. Core's
`textIndexAt`/`textCaretRect`/`textRangeRects` seam is the deliberate
exception — it speaks device pixels, and the accessors here answer it that
way. `<CodeEditor>` is the terminal's shape again — device pixels inside,
because every measurement it makes is a layout `app.fonts` shaped at the
device font size: `_devicePoint()` on the way in, `caretRect()`,
`metrics()`, `measureText()` and `scrollBy()` divided on the way out, the
caret, gutter pad and scroll thumbs multiplied where they are drawn — and
`test/code-editor.test.ts` clicks, drags and opens the completion popup at
`scale: 2`, holding every number to `abs` and a core-shaped `<text>` ruler
rather than to another answer of the editor's, which a doubled `metrics()`
would have made pass. `<ColorPicker>`'s `fractionIn` compared a logical
event with a device `abs` until it was the last one left: it reads
`node.getClientRects()[0]` now — the same box already divided, which is the
third way through this and the one to reach for when there is a rect to ask
for at all, since it leaves the arithmetic in one unit instead of converting
into the other. `test/color-picker.test.ts` drags the area and clicks the
hue strip at `scale: 2`, which is the test the file never had.

Composing is no exemption once a component reads geometry back. The QML
family draws nothing and still carried device numbers into documents
written in logical ones: `mouse.x` (a logical event less a device `abs`),
the RowLayout read-back and the root's implicit size (a device `abs` in a
logical slot), and a `Text`'s implicit size — `app.fonts.layout` measures
at `resolvedTextStyle()`'s size, and that is the device one, because the
cascade resolves a theme's size once, at the root. The read-back fed
itself: an author `width:` is the slot it writes, so at 2x the item drew
double. Each now divides by the node's scale where it crosses. The
read-back subtracts first, since `(a - b) / s` rounds once; it and
`mouse.x` read `abs` rather than `getClientRects()`, which answers nothing
for a 0×0 box, and a 0×0 QML item still has an `x` and still hears a click
on a child that hangs outside it. `test/qml.test.ts` runs each at
`scale: 2`.

`src/internal/hx.ts` is what makes the no-JSX rule survive TypeScript.
`React.createElement`'s own overloads are `@types/react`'s and describe the
DOM, so a `<box onKeyDown>` handler gets checked against React's
`KeyboardEvent` rather than react-x11's. `hx('box', …)` looks the name up in
react-x11's element table instead, and `hx('div', …)` is an error. Reach for
it in any component that writes more than a couple of elements.

### Vendored from core

`src/internal/calendar/dates.ts` and `src/internal/widget.ts` began as copies
of core's code — the day arithmetic, `changeEvent`,
`useDismissOnWindowBlur`. They were copied rather than imported because they
were not on core's exports map, and they are pure, so the copy was cheap.
(`widget.ts` started as `src/calendar/internal.ts` and moved when
`<ColorPicker>` became its second consumer, and `Calendar.ts` and `dates.ts`
moved under `src/internal/calendar/` when `<Html>`'s date inputs became
theirs — the promotion `src/internal/` exists for.)

**Core has dropped `<Calendar>` and `<DatePicker>`** (react-x11 3.0 ships
neither), so this package is their only owner, and divergence from what core
had is nothing to undo.

Everything else the calendar stands on is public API: `useTheme`,
`createStyles`, `tint`, `<Icon>`, `useAnchor`/`useAnchorTracking`, the `XK_*`
keysyms, and `cssColorStraight` off `react-x11/ntk`.

**The rule when core catches up is: delete the copy, import the export.**
`tint` is the worked example. It was vendored three times over — the
calendar's copy, `src/richtext/`'s, and `src/flow/`'s — each with the same
paragraph about `cssColorStraight` not being on the exports map. It is on
`react-x11/style` now (with `readableInk` and `interpolate` beside it), so all
three are gone and every surface imports core's. `/richtext` stopped
re-exporting it at the same time: a subpath of this package forwarding a core
symbol under its own name is a claim of ownership that is no longer true.

### Affordance glyphs come from core's set; nouns do not

Core ships a **system icon set** — twelve affordance glyphs (the four
chevrons, `check`, `dash`, `dot`, `close`, `plus`, `moreVertical`, `eye`,
`eyeOff`) drawn over `<canvas mono>` and reached through `<Icon name size
color />`. Anything in this package that means _something about the control_
takes its mark from there rather than drawing its own, so a `<Calendar>` a
user opened from a core `<Select>` agrees with it without being told to. The
month nav is the worked example: two `<Icon name="chevronLeft|chevronRight">`
where there used to be a local `<canvas>`.

The line core draws is affordances, not nouns, and it holds here too:
`DatePicker`'s wall-calendar glyph stays a local `<canvas>` because a
calendar page is a noun, and the set will never have one. A component that
wants a noun draws it, or the app brings an icon library.

Two things every call site has to know, because neither is inherited:
**colour and size do not cascade** — an icon inside a row painted in
`theme.hoverText` is handed that colour by name — and **`:hover` marks the
ancestor chain rather than the children**, so a glyph that has to follow a
hover follows it through React state. Both are the current model in core
rather than a settled verdict; if a real cascade lands, the explicit
arguments become defaults rather than mistakes. Three of react-x11's declarations are
narrower than its runtime, and each is worked around locally with a comment
saying so — `theme` on any node (not just `<window>`), `'@supports
transparency'` as a style block, and `cssColorStraight` not being in
`ntk.d.ts`'s named list. None of them is patched globally: a package should
not quietly change what type-checks in an app that merely installs it.

## Tree-shaking is a constraint, not a nice-to-have

An app that uses one component and a bundler must pay for one component.
That is a promise the package makes, so it is enforced by
`test/treeshake.test.ts` rather than left to good intentions.

What that means in practice:

1. **`"sideEffects": false` stays true.** Every module must be safe to drop
   when nothing imports its exports.
2. **A component registers its element in its own `index.ts`, at module
   scope.** That is the one side effect the design relies on, and it is fine
   precisely because it lives in the module a bundler keeps only when the
   component is used. Hoisting a registration into `src/index.ts` is the
   single edit that would drag every component into every bundle.
3. **Every component gets its own subpath export.** `check-package.ts`
   fails the build if a `src/<name>/index.ts` has no `./<name>` entry — the
   no-bundler and the deep-import cases both need it.
4. **No component imports another component.** Shared code goes in a shared
   module that both import; a lateral import makes two components one unit.
5. **No side effects at import time anywhere else.** No eager theme install,
   no feature probe, no registry warm-up.

The first tree-shaking test is the one that actually catches regressions:
importing the barrel for _no_ exports must bundle to nothing.

`treeshake.test.ts` bundles `dist/`, not `src/`, because `dist/` is what an
app installs and a compiler is perfectly capable of emitting something that
does not shake — a downlevelled class, a `namespace`, an `enum`. `pretest`
builds, so the artifact under test is never stale.

## react-x11 is a peer dependency, and it has to be

`react-x11` and `react` are `peerDependencies`, never regular ones. This is
not style. `registerElement` mutates module-level state inside react-x11 —
the registry `Map` that `createInstance` consults, and the `DRAWN_KINDS` set
that `paintOrder()` filters on. Two copies of react-x11 in one app means the
registration lands in one copy and the render happens in the other, so the
component's first render throws `unknown element type <chartplot>` and
suggests `registerElement()` — which is exactly what this package did, into
the other copy. The tell is that the error lists none of this package's
elements as registered. (Checked on 2.9.1 and 2.11.0, with a second core
nested under this package.)

### Current status: core is released, and the git pin is gone

react-x11 is published on npm, and it carries every subpath this package
imports — `react-x11` itself plus `/host`, `/node`, `/style`, `/keysyms`,
`/ntk`, `/yoga`, `/jsx-runtime`, and `/test` and `/debug` from the suite.
Both specs are ordinary registry ranges:

- `peerDependencies.react-x11` is `^3.10.0` — what a consumer must supply.
- `devDependencies.react-x11` is `^3.10.0` — what the suite runs against.

Keep them the same range. They are one decision written twice, and a
devDependency that drifts above the peer range means the suite passes
against a core that consumers are not required to have. The drift is one
command away: `npm install -D react-x11@latest` moves the devDependency and
leaves the peer where it was, which is the shape the 2.3.0 bump (PR #53) had
before it was redone as 2.3.1. `scripts/check-package.ts` fails CI on any
difference, and on `react-x11` or `react` in `dependencies` or
`optionalDependencies`.

Needing something core landed after the current floor is a normal release
wait, not a pin bump: it ships in the next core release and both ranges pick
it up. **The floor is a running one and moves often** — every move since
`^2.0.0`, both specs together each time:

- `^2.3.1` — the `Node.scale` declaration `<Flow>` had been reading through
  a cast (react-x11#430).
- `^2.5.0` — the Cocoa glyph-run seams (2.4.0, react-x11#432) and the
  offscreen `Surface` through `react-x11/ntk` (2.5.0, react-x11#433), the two
  things the vt terminal was feature-detecting and degrading on.
- `^2.6.0` — no seam adopted: the floor moved with `<Tabs>`'s overflow menu,
  the first thing here to place a `<popup>` from a node that moves under it.
- `^2.6.1` — the chunked Cocoa stroke `<Map>`'s profiling asked for
  (react-x11#456/#457).
- `^2.8.3` — `<ReorderList>` on core's drag and drop: the Cocoa backend in
  2.7.0, then 2.8.0–2.8.3 for the Cocoa drag faults its branch filed
  (react-x11#484, #488, #494).
- `^2.9.1` — the desktop calendar's move into core (react-x11#508). It also
  carried 2.9.0, the release the vt terminal's flood profiling asked for —
  `opaqueRect()`, the `copy` composite and the window's `frameRate`
  (react-x11#497/#501, `docs/prd-frame-pacing.md`).
- `^2.11.0` — the eyedropper's macOS rung, `NSColorSampler`
  (react-x11#517/#520 — before it, `useEyedropper().supported` was true on
  the Cocoa backend and the first press threw).
- `^2.13.0` — the pointer over a `<glarea>` delivered to the owning window
  (react-x11#545) and a `<glarea>`'s children drawn above its surface
  (#546), which retired `<Map>`'s listeners on the surface's child window
  and the `children` gate that kept an `'auto'` map off GL.
- `^2.15.0` — the three things the vt terminal's grid draws through, none
  of which the Wayland backend had: `fillRects` taking the flat rectangle
  list the other two accept (react-x11#564), `createSolidPicture` so
  `drawGlyphs` can be spelled the documented way (#565), and an offscreen
  `Surface`'s context being holdable rather than usable only inside
  `render()` (#566, which also retired putting the window's GL state back
  by hand). Each failed by drawing nothing rather than by throwing, so the
  terminal came up empty under `REACT_X11_BACKEND=wayland` while the rest
  of the UI was fine (#17).
- `^2.18.4` — `useSupports('glOverlay')`, false from the first render on
  XQuartz, where the macOS window server composites every GL surface above
  the window's X content (react-x11#653, fixed by #654): `<Flow>` draws a
  graph whose node types mount bodies with the 2D renderer there, rather
  than mounting bodies nobody can see.
- `^2.18.6` — `<Flow>`'s Windows round. The layers a `<glarea>`'s children
  are drawn on (2.18.5, react-x11#656, over windowkit/win32#2) need the
  bridge that has them, and core's range reaches `@windowkit/win32` 0.0.2
  only from 2.18.6 (#660 — a caret on 0.0.x is exact). The same two releases
  hold pointer motion for the next frame (#657), claim a move inside a
  surface on its panes alone (#659), and give the Windows and macOS context
  the `lineDashOffset` an animated edge marches with (#664).
- `^2.19.0` — `scalesText` on the context (react-x11#666), which
  `<Flow>`'s 2D zoom asks before drawing labels from the sizes it has; the
  content floors measured inside the card that changed (#668), half of a
  frame that ticks forty widget bodies; and the paint cache drawing through
  the translation an overlay pane paints with (#667), without which every
  card over a GL surface was painted live on Windows.
- `^2.20.0` — `scrollContents`'s riders (react-x11#671): the box `<Flow>`
  lays node bodies out in moves with a 2D pan, and now rides its blit
  instead of declining it. The same release claims a moved subtree once,
  clipped to what clips it, and moves the nodes Yoga did not lay out again
  instead of reading them back (#670) — a pan over bodies stopped
  repainting the whole window.
- `^2.21.1` — a text layout's own coverage, `layout.coverage({ pad })`
  (react-x11#673, #674, in 2.21.0): the GL label atlases of `<Flow>` and
  `<Map>` set a string's distance field from it rather than drawing the
  string onto a staging surface and reading it back. ntk's layouts answer
  it (8.11.0, X11, Wayland and the mock), CoreText's through
  `@windowkit/appkit` 0.13 and DirectWrite's through `@windowkit/win32`
  0.0.4 — which core's range reaches only from 2.21.1 (#676; a caret on
  0.0.x is exact, the `^2.18.6` story again), so 2.21.0 still answered
  null on Windows. The atlases still feature-detect it and keep the
  readback, for an engine that answers null.
- `^2.22.0` — `scrollContents`'s `pinned` rects (react-x11#682): `<Flow>`'s
  2D pan copies the whole pane and has core repaint the minimap and the
  controls in place, where it had to carve a band the pane's full width
  out of the copy. A scroll that reveals `<CodeEditor>`'s caret a line or a
  character away is a blit of the view the same way, with the rows that
  changed pinned and repainted where they land (#137); before it, a claim
  inside the blitted region refused the blit, and the scroll repainted the
  editor whole. The same release copies an opaque subtree that only
  moved rather than repainting it (#681) and stops a rounded box masking
  every fill inside it to round its corners (#685). Neither needed a
  change here; the stress example's widgets are what they were measured
  on.
- `^2.22.8` — a Cocoa text layout's runs hang off the spans they came
  from, as ntk's do (react-x11#710), so `<Html>`, `<Markdown>` and
  `<RichText>` draw their link underlines, code chips, highlights and
  strikethrough on macOS, where they drew none. The same release stops
  `<text>` shifting a line's leading a second time (#709) and takes
  @windowkit/appkit 0.15.0, which sets a line's glyphs where ntk does and
  leaves the white space a line ends on out of its width (windowkit/appkit#80,
  #81). All of it was found running the CSS 2.1 test suite through `<Html>`
  on both backends (`docs/html-conformance.md`).
- `^2.23.0` — `cursorAt` (react-x11#757): an element that draws what is
  inside it names the cursor for the point under the pointer, and `<Html>`
  answers it — a link's `pointer`, text's I-beam — where core set one cursor
  a node and a document is one node. The same release keeps a `<Frame>`
  pane's wheel to its notch (#755) and stops a press scrolling a document
  to its top, which turned every selection in a scrolled page into one from
  its start (#756); with 2.22.13's `<Frame>` pane that stays on its main
  thread on macOS (#747), all four were found in the browser example.
- `^2.25.0` — `viewportFixedRects()` (react-x11#795): an element says what
  it draws fixed to its scroll pane's viewport, and the pane's scroll blit
  repaints it rather than copying it with the content. `<Html>` places a
  `position: fixed` box and a fixed background against the pane that
  scrolls it and answers with them; without the hook a small scroll's blit
  smeared a fixed header up the pane. Found by the Zen Garden bench (041,
  051, 069, 090, 095). The same release draws shadows from tiles
  (react-x11#794, over ntk 8.16.1's `ntk/shadow-tiles`, sidorares/ntk#471):
  the 2d context draws the blurred shadow of a `rect`, a `roundRect` or a
  `rect` less one filled `evenodd` from a tile made once for its corners
  and blur, where CoreGraphics blurred it on every fill and Direct2D drew
  none. `<Html>` draws its box shadows that way and keeps no bake of its
  own, which it had keyed on the part a paint reached — so each strip a
  scroll exposed across one baked it again, and Zen Garden's header
  scrolled at 14 frames a second at 2x. It also has hover follow content
  that scrolls under a still pointer (#793), and `roundRect` take
  elliptical `{ x, y }` radii.
- `^2.26.0` — `<Select>`'s `labelStyle` and `chevronStyle` (react-x11#796),
  style slots over its caption and its chevron in the shape `<Slider>`'s
  took. A `<select>` the page gave a border, a background or
  `appearance: none` is mounted bare in its content box, as a text field
  is, its caption in the element's colour and font and its arrow in that
  colour, or left out at `appearance: none`. The caption had named the
  palette's `text` itself, so nothing reached it, and melbcss.com's select
  was the palette's white framed dropdown inside the page's padding. Either
  slot also makes it the drawn trigger, where a native popup bezel would
  draw AppKit's frame over the page's box.
- `^2.26.3` — an empty paragraph is one line on Cocoa (react-x11#798, in
  2.26.1), so the caret of an empty field is as tall as the text it will
  hold: CoreText set no line for no text, and an empty `<textinput>`'s
  caret was six device pixels on macOS — github.com's login field, which
  `<Html>` focuses on load, among them. The same three releases keep hover
  to the active window on macOS (#800) and make `-apple-system` and
  `BlinkMacSystemFont` the system font (#803), which head GitHub's font
  stack and had fallen to Helvetica.
- `^2.27.0` — `fadesSurfacesCheaply` (react-x11#812) over @windowkit/appkit
  0.18.0's `ctxDrawSurfaceFaded` (windowkit/appkit#94, react-x11#814):
  CoreGraphics draws an image under an alpha below 1 at some fifteen times
  its cost at 1, so on macOS a group faded on a surface cost more than
  fading each thing in it, and `<Html>` faded each thing — a card's
  background through its text (react-x11#810). The macOS context draws a
  surface's pixels scaled by the alpha now and says so, and `<Html>` hands
  it a faded element's group and keeps a fade's: a repaint of 24 faded
  cards went from 3.7–5.5 ms to 2.4–4.4 on macOS, a frame of a fade from
  0.65–1.2 to 0.39–0.73. Read at run time, so an older core still paints,
  a thing at a time. The lockfile held ntk at 8.17.8, the least 2.27.0
  takes, until 8.21.0: see "the in-process server is not pixman" under
  Gotchas for the `<Flow>` test that held it there.
- `^2.29.0` — the sprite seam (react-x11#821, over #819): an element hands
  the macOS surface presenter parts of its drawing, each lifted onto a
  layer of its own and run there by the render server, and `<Html>` offers
  each element whose CSS animation a layer can carry (`src/html/sprites.ts`)
  — a page with a fade and a turn on it went from 113 frames painted in two
  seconds to none. A lift needs @windowkit/appkit 0.19.0's matrices and its
  delays in the past (windowkit/appkit#97, react-x11#823), and the same
  bridge colour-manages the window on a wide-gamut display (#820). 2.28.0
  under it runs an opacity in the render server on a promoted box that
  fades as one group (#818), which a lift's own checks stand on, and stops
  a focus moving inside a scroll pane repainting the pane's whole viewport
  (#815): every Tab through an `<Html>` in its pane did (react-x11#813),
  and `test/html/focus.test.ts` holds one to the rows of its two links.
- `^2.30.0` — a sprite cut to a clip (react-x11#828, over #827): core puts
  a part's layer in a box that masks to the part's `clip` and to the clip
  of every ancestor with square corners, where an ancestor that did not
  hold everywhere the part could be refused it. `<Html>` hands over the
  clips of the boxes around an element (`clipFor`), so a carousel's slide,
  a marquee and a shimmer under `overflow: hidden` go on layers, and so
  does a fade scrolled half out of its pane, which went from 117 frames in
  two seconds to none on a real Mac. A core that takes no `clip` would show
  the layer uncut, so the floor moves with the feature rather than after
  it.
- `^2.32.0` — `decodeImageBytes` on `react-x11/ntk` (react-x11#834), the
  decoder ladder `<image>` reads bytes with since 2.31.0 (#832): WebP
  everywhere, and under Bun every format `Bun.Image` reads, off the
  JavaScript thread. 2.31.0 alone changed nothing here, because `<Html>`
  draws its own images and decoded them with ntk's `decodeImage`, PNG and
  JPEG, and the ladder was off core's exports map. `<Html>` decodes
  through it now, so an image shows in a document exactly where it would
  show in an `<image>`, and the browser example asks for WebP and passes
  it on.
- `^2.33.0` — a sprite's clip with round corners (react-x11#838): core
  rounds the box a part's layer is cut in by `clipRadius`, where a clip was
  a rectangle and a rounded clipping box had to keep clear of everywhere
  the part could be. `<Html>` hands over the corners of a rounded box an
  element reaches, where they are one circle's and no other clip cuts it
  again (`clipFor`), so a shimmer sliding through a card with a radius
  went from 117 frames in two seconds to none on a real Mac. A core that
  reads no `clipRadius` would cut the layer square and show the corners the
  document cuts away, so the floor moves with the feature. The same
  release sets text on a Retina display at its point size (#840), which
  needed no change here, and adds `<video>` (#836, #837): frames an
  application decodes into a `VideoFrames` sink on every backend, and a
  `src` AVFoundation plays on macOS. `<Html>` mounts one over each
  `<video>` it can, playing what the host answers `kind: 'video'` with
  (`src/html/media.ts`), where a video had been its poster. A sprite
  part's `paint` is optional from this release, since a part may show a
  source instead.
- `^2.34.0` — a sprite inside another (react-x11#842): a part names the
  one it is inside as its `parent`, its layer goes in that one's, and the
  presenter paints the parent's raster without it, handing the parent's
  `paint` the keys it lifted inside it. `<Html>` offers an element
  animating inside a lifted one so, where it had to keep it on the
  document's clock: a spinner turning in a card that pulses painted the
  card's layer again at every frame of the spinner's, 117 window frames
  and 117 uploads in two seconds on a real Mac, and none with both lifted.
  A core that reads no `parent` would lift the spinner on a layer of its
  own over the card's raster, which still holds it, unfaded with the
  card, so the floor moves with the feature.
- `^2.35.0` — `@windowkit/appkit` ^0.22.0 (react-x11#845), where core's
  range admitted 0.19 alone: a `<video src>` is played by AVFoundation,
  so `useSupports('mediaPlayback')` is true on a Mac and a `<video>` in
  a document plays the source its host answers with a `src`, where every
  one showed its poster. The player had been written as
  windowkit/appkit#104, merged into its parent's branch after the parent
  merged, and reached a release only as #107 in 0.22.0. The same range
  lifts a `VideoFrames` sink onto a layer, sets text on a Retina display
  at its point size and drops AppKit's own menu for a select; and the
  same release keeps a sprite none of which shows on its layer (#844),
  which `<Html>`'s parts needed no change for.
- `^2.36.0` — a part listed before another that the presenter turns down,
  and that the other overlaps, is turned down with it in that frame
  (react-x11#852): `<Html>` offers the parts a later part of its own
  covers, listed in the order it paints them, where it kept every one of
  them but the last on the document's clock — the rows of a list that
  slide in one into the next. A core without it would leave an earlier
  part's layer over a later part the document draws, so the floor moves
  with the feature. The same release declares `DesktopSettings.animations`
  (#851), and `<Flow>` reads it without a cast; it pauses a loop nothing
  of it can be seen from and runs an indeterminate `ProgressBar` and a
  scrolled list's loop in the render server (#847, #848, #849), which no
  component here needed a change for.
- `^2.38.0` — a `<Frame>` pane's `<video src>` played by its host
  (react-x11#856). The browser example runs each page in a pane, and on
  macOS a pane runs no AppKit, so a player it made never heard from
  AVFoundation: every video in a page sat on its poster and a press did
  nothing, samplelib.com's among them. The host makes the player now and
  copies its frames down through shared IOSurfaces, so `<Html>`'s videos
  play in a pane as they do in a window. The same release keeps a node
  inside a pane that is scrolling off promotion layers (#857): since #848
  a row's hover fade went on a layer, and a wheel over `<Table>` cost 29%
  more of a frame on macOS, found by round 45 of the perf sweep
  (`docs/perf-sweep-2026-09.md`). Neither needed a change here.
- `^2.39.0` — a sprite turned out of the plane (react-x11#859): a part's
  transform at rest and in its keyframes may be a `matrix3d()`, its corners
  asked about where the perspective shows them, and Core Animation draws
  the layer through it on the GPU. `<Html>` puts a box out of the plane on
  a layer, still or moving, where it drew it a tile at a time at every
  paint (`stillLiftOf`, `solidFrames`); Zen Garden 219 went from 25 frames
  a second to 54 at rest on macOS. A core without it has no
  `SpriteMatrix3D` to type one with, and turns down such a part as no
  sprite at all, warning, so the floor moves with the feature.
- `^2.40.0` — `filter` on the native context (react-x11#866): canvas's own
  property, the colour functions of a CSS filter list applied to everything
  drawn after it. `<Html>` hands a filtered element's group to it and draws
  it through, in the paint that draws the element (`through`), where on
  macOS it read the group back and drew it from the read a round trip late,
  and painted it a second time to read it at every frame a box moved. Read
  at run time, so an older core, and X11 and Wayland, which run no colour
  matrix, still draw it from a read. The same release carries
  `imageSmoothingQuality` on the native context over @windowkit/appkit
  0.24.0 (#861, #865): the smoothing `<Html>` asks a perspective's tiles to
  be drawn with had reached no Mac, since core's range admitted no bridge
  with the verb, and now does.
- `^2.42.0` — a sprite that is shadows alone (react-x11#883): CSS's outer
  box-shadows, which the render server draws and blurs on the GPU from a
  caster in a box masked to all but the part's rect, their blur, colour and
  offset animated there. `<Html>` offers the shadows of a box whose
  `box-shadow` is in transition as one (`shadowPartOf`), and leaves them
  out of its paint and of the box's damage while they are lifted: a frame
  of a Zen Garden card's hover went from 22 ms to 12 on macOS, and to 4
  while its glow is on the layer. A core without it turns such a part down
  as no sprite at all, warning, so the floor moves with the feature.
- `^2.43.0` — a surface on Wayland drawn as it was when it is destroyed
  straight after (react-x11#887): the draw was still in the window's batch
  when its texture went, and sampled nothing, so a surface `<Html>` drew
  and let go in one paint came out an opaque black box — Zen Garden 219's
  header was one. That is why the floor moves. The same release has
  `drawImageProjected` on the Wayland context (#888), an image drawn
  through a 3×3 projection as one quad, and `drawProjected` hands a box in
  perspective to it where it was a few hundred clipped tiles, each a GL
  batch: 219's sidebar went from 12 frames a second to 25 there. It is
  read at run time, so a context without it still tiles. The lockfile
  holds ntk at 8.23.2 with it: an image read through a transform keeps the
  picture state it was read with (sidorares/ntk#534), which halved the
  requests a surface drawn a tile at a time costs, and a path clip's
  coverage is rasterized in the process and its mask kept across restores
  (#536), where glamor read back a pixmap for every clip's traps — the
  rounded rows of 219's marquees cost Xwayland 53 ms a frame and cost 1.2.
- `^2.44.1` — a `<Frame>` pane's last frame shown at its size while the
  frame of a new size is on its way, on a Mac. Core's range had admitted
  only @windowkit/appkit 0.25.0 since 2.42.0, a bridge that does not read
  the `contentsRect` and `contentsCenter` the anchoring is set with, so a
  page in the browser example was stretched at every step of a drag
  (react-x11#897, over windowkit/appkit#117). That is why the floor moves.
  The same release stretches a pane that fell behind across only and
  never down (#898), since a height moves nothing a page lays out, and
  makes a pane's buffers as frames take them, one a size, where a drag
  made and cleared three at every step (#899): with #714 here, a frame of
  Zen Garden 101's drag in the browser example went from 16 ms to 9.
- `^2.45.0` — a scroll pane's offsets follow content an element moved
  under its viewport, in the same layout pass (`anchorScrollBy`,
  react-x11#900). `<Html>` keeps the block at the top of what a pane shows
  where it is on screen when a layout at another width moves it, and keeps
  what ended above it as it was while the width is dragged, so a drag half
  way down Wikipedia's article on the X Window System lays out what can be
  seen and not the article above it. A `<Frame>`'s pane hears that the
  window it is in is being resized live (#901), and the whole layout a drag
  owes waits for the drag to end. Both are read at run time, so an older
  core lays out as before. The same release has the content floors leave a
  document in a scroller unshaped where nothing reads its width (#902): a
  page in the browser example's pane was set a word to a line at every
  breakpoint a drag crossed, 220 ms of a frame.

- `^2.46.0` — `<Frame execArgv env>` (react-x11#923): the browser example
  starts each tab's page process with a heap bound of its own,
  `--max-old-space-size`, so a page whose script allocates without end —
  which no `node:vm` context bounds — ends its own tab rather than taking
  the machine's memory, where a pane could only inherit the browser's
  flags. Node enforces it and Bun 1.4 does not. The same range carries
  Tab through a `<Frame>` pane (2.45.3, react-x11#920): into the page at
  its first stop and out past its last, where the host cycled its own focus
  as well and on X11 Tab never left the pane, so the browser's Tab goes
  toolbar, page, strip.
- `^2.47.1` — `filter: blur()` on the native context (react-x11#926, in
  2.47.0), which `<Html>` draws a `backdrop-filter`'s surface through
  (`makeBackdrop`): reactmelbourne.com's sticky nav, `blur(10px)` over a
  tint, drew the heading scrolled under it sharp on macOS. The same release
  draws `createRadialGradient` through @windowkit/appkit's
  `ctxFillRadialGradient`, where every radial gradient a page drew on macOS
  came out flat; its range, `^0.27.0`, admitted no bridge with the verb, and
  2.47.1 widens it to `^0.28.0` (react-x11#928), which is why the floor is
  the patch. Both are read at run time, so an older core draws the backdrop
  sharp and the gradient flat. 2.47.0 also ends a `<Frame>` pane that stops
  answering for 15 seconds (#924), which reaches the browser example's
  `fallback` as any failure of its page's process does: the tab says its
  page stopped and offers Reload.
- `^2.48.0` — a drag on a Mac (react-x11#959). An app runs on a worker
  there by default, and core handed AppKit a `provide` callback on every
  drag, which @windowkit/appkit refuses off the main thread: a press
  dragged past the threshold threw from `beginDrag`, so `<ReorderList>`,
  `<RichTextEditor>` and every other drag source here crashed the app on
  macOS. On a worker every `dragData` thunk now resolves as the drag
  begins, which is why `<RichTextEditor>`'s slice payload reads the copy
  modifier at the drop rather than when its thunk runs.
- `^2.51.0` — full screen on a Mac (react-x11#978, over windowkit/appkit#124).
  `useWindowState().fullscreen` never moved on the Cocoa backend and
  `<window fullscreen>` did nothing, since the bridge had no window-state
  verbs or events; it follows the green button now, from the transition's
  begin, before the animation, and the zoom and the Dock come back as
  `maximized` and `minimized`. The browser example hides its strip and
  toolbar in full screen and brings them back at the top edge. The same
  range makes `background` a style shorthand, which `<flowgraph>`'s grid
  prop of that name now declares in `semanticNames` — undeclared, every
  `<Flow>` threw on mount in development — and widens `lineHeight`'s type to
  the strings a style takes, so `<RichText>` narrows it before its layout as
  core does. It also carries react-x11#969, from 2.50.0: an absolute box its
  content sizes, hung from a row, holds a change inside it in for the content
  floors. `<Table>`'s fast-scroll pill is one, so a new count in it lays out
  the pill alone, where it measured the whole table — 0.6 ms of a frame on a
  Mac at a million rows, where it was 8. `test/table.test.ts` counts the
  passes.
- `^2.54.0` — `decodeImageBytes(bytes, { offThread: true })`
  (react-x11#1004): under Node, a PNG, a JPEG or a WebP of 8 KB or more
  decodes on a worker thread for a caller that waits for a promise anyway,
  and `<Html>`'s images ask for it (`resources.ts`). Image decoding held the
  JavaScript thread for half of the Guardian's load and react.dev's; a
  load settles a quarter to a half sooner on such pages, for some 6% more
  processor time across the process, since each worker warms the decoders
  on its own. 2.53.0 under it converts a `<video frames>` frame on the GPU
  on Linux (#1003).
- `^2.55.0` — a field's selection set and read from outside
  (react-x11#1006): `selectionStart`, `selectionEnd`, `selectionDirection`,
  `setSelectionRange()` and `select()` on `<textinput>` and `<textarea>`,
  in the DOM's UTF-16 offsets. `<Html>` had asked for them at run time
  since #972 (`selectingField`), and on a core without them a page's
  `select()` set what a script read back while the widget showed none of
  it: Backspace after it took one letter, which is WPT's
  `user-select-none-on-input`, and Interop's webcompat area went from 77.7%
  to 88.8% with the move. The same release tells whether a `<Select>`'s
  menu is down through `onOpenChange` and lets an owner hold it through
  `open` (#1010), which a `<select>`'s picker drops through (#983), so
  `showPicker()` drops it and `:open` matches. Both are read at run time,
  so an older core still mounts the fields. `withFieldSelection` in
  `test/html/harness.ts`, which stood in for #1006, went with the move.
- `^2.55.2` — a variable face's font at its axis values made once and kept
  per handle on a Mac (react-x11#1015). `<Html>` hands every run in a
  variable web font the point on its axes (`layout/axes.ts`), and the Cocoa
  backend made a new CTFont for each span of each layout, which CoreText
  shapes with none of its caches warm: bun.com's blog, in Archivo and
  Martian Mono, held its page process for seconds after its first paint
  setting text, and is scrollable as it paints now. What the fonts
  themselves cost the page process — a WOFF2 rebuilt, opened and
  registered — is some 20 ms of the load. 2.55.1 under it gives each child
  of a `<glarea>` a pane of its own on Cocoa (react-x11#1011), which took
  `<Flow>`'s GL minimap from a quarter of a core to none.
- `^2.56.0` — `<audio src>`, the platform's player without a picture
  (react-x11#1019): AVFoundation on macOS and a `<Frame>` pane's host for a
  pane, with `<video src>`'s props, events and ref, taking no room and
  drawing nothing. `<Html>` mounts one for each `<audio>` a page's script
  plays (`sounds.ts`), and the page's clock follows what its player says:
  an OpenAI article's "Listen" button, a plain `<audio>` fed one MP3 after
  another, was silent in the example browser. The same release adds
  `fakeMediaPlayers(app)` to `react-x11/test`, a player that plays nothing
  for an app that has none, which `test/html/audio.test.ts` drives in place
  of AVFoundation. A core without `<audio>` throws on the element, so the
  floor moves with the feature. It also carries `<textinput mask>`
  (react-x11#1017), a bullet drawn for each character, which `<Html>`
  mounts a password field with: its widget was `sensitive`, which keeps
  the text off the clipboard, and drew what was typed as typed.
- `^2.56.1` — a `<textarea>`'s lines spaced by its `lineHeight`, as a
  `<text>`'s are (react-x11#1020). `<Html>` hands a text area the page
  draws the multiple its `line-height` comes to (`BareField.lineHeight`):
  a code editor lays its field over the `<pre>` it highlights, and on
  joshwcomeau.com's playgrounds the field's caret and selection fell
  behind the text a line by the twenty-fifth. A core before it reads no
  `lineHeight` on a field and sets it at its font's own, so the floor
  moves with the fix.
- `^2.56.3` — a press moves the focus after its `mousedown`, and not where
  a handler cancelled it (react-x11#1029, over #1028). Core moved it first,
  so a page's `preventDefault()` kept nothing, and a click on Monaco, in
  vscode.dev and the TS Playground, left the editor unfocused. `<Html>` and
  `<RichTextEditor>` each cancelled a press for a reason of their own, and
  stopped, since a press cancelled on this core moves no focus. A core
  before it tells a page the focus has gone before it hears the press, so
  the floor moves with the fix. 2.56.2 under it keeps pinned repairs apart
  (#1022), so a sticky header over a sticky sidebar is no repaint of the
  window at every scroll, which needed no change here.
- `^2.57.0` — media capture (react-x11#1038, #1040, #1041, #1042):
  `enumerateDevices`, `watchDevices`, `getUserMedia` and `getDisplayMedia`,
  tracks whose frames come off by callback, `<video srcObject>`,
  `<audio srcObject>` and `createAudioFrames`. `coreMediaDevices` hands a
  page the machine's cameras, microphones and screen through them, and a
  page's stream of core's plays in core's own `<video srcObject>`, a camera
  on a layer of its own on macOS. A core before it has none of it to
  import, so the floor moves with the feature. macOS has the camera, the
  microphone and audio out, and X11 the screen alone; a `<Frame>` pane on
  macOS captures nothing, since it runs no AppKit.
- `^2.58.0` — capture in a `<Frame>` pane on macOS, and the screen there
  (react-x11#1043, #1045). A pane's capture is its host's, asked up the
  frame channel: one camera session for the host and every pane, the
  picture by a ring of shared IOSurfaces, and a pane's sound played on the
  host's engine, where the echo canceller hears it. So the example browser's
  tabs, each a page in a pane, capture, where only a tab under
  `BROWSER_INLINE=1` did. `getDisplayMedia` streams the main display on a
  Mac over @windowkit/appkit 0.33's ScreenCaptureKit verbs, which core's
  range admits only from 2.58.0: over 0.32 it rejected with
  `NotSupportedError`. Neither needed a change here, since
  `coreMediaDevices` asks the app it is handed, and in a pane that is the
  pane's. A tab's microphone and its share of the display were checked on a
  Mac. Its camera was not: macOS refuses a camera, without a prompt, to node
  started from an app that declares no camera use, which a session's own
  shell was, in a window as much as in a pane.
- `^2.58.1` — an image drawn under `ctx.filter` on a Mac filtered by vImage
  (react-x11#1049, over windowkit/appkit#139's `ctxDrawSurfaceFiltered` in
  @windowkit/appkit 0.34.0, which core's range admits only from 2.58.1), where
  its pixels were read back and run through the filter in JavaScript. `<Html>`
  draws a CSS `filter` through it, and a stream's `<video>` under a filter is
  painted by the document from its frames: webrtc.github.io's getUserMedia
  filter sample spent 18 ms of a 33 ms frame in the filter, and spends 3–4.
  The same release takes ntk 8.28.0 (react-x11#1047).
- `^2.58.1 || ^3.0.0` — react-x11 3.0.0 admitted beside 2.x, with the floor
  where it was. 3.0.0's one break is `<popup onDismiss>`: it is handed a
  `DismissEvent` (`reason: 'press' | 'focus'`) where it had a `MouseEvent`,
  and a grabbing popup is dismissed when its window loses the keyboard
  (react-x11#1051). Nothing here reads the argument. `useDismissOnWindowBlur`
  (`src/internal/widget.ts`) closes the same popups on a window blur for 2.x,
  so on 3 both may call `close`, which is a `setState` to closed and does
  nothing the second time. **Delete the hook, and its three calls, when 2.x
  leaves the range.** The same release adds `visibility: 'hidden'`
  (react-x11#1052), which nothing here uses yet. The suite runs on 3, as the
  lockfile has it: a 2.x-only fault is no longer one CI finds.
- `^3.5.0` — `invalidateMeasure(reason, { claim: false })` (react-x11#1074):
  an element measured again without core repainting all of it, whose rects
  claimed from inside the layout pass land where the element did. `<Html>`'s
  compared build is owed to the frame's layout pass with it
  (`_buildCompared`, `_claimCompared`), so the changes a frame's tasks tell
  are built and compared once, where each of the first three was built as it
  was told and the rest repainted the whole element. On a core without the
  option the measure claims all of the element, so the floor moves with the
  feature. 2.x leaves the range with it, and `useDismissOnWindowBlur` with
  2.x: core 3 dismisses a grabbing popup when its window loses the keyboard
  (react-x11#1051).

- `^3.7.0` — layer promotion in a `<Frame>` pane (react-x11#1080): a pane
  runs core's promotion over a bridge that records its layer verbs, and the
  host makes the layers, so `<Html>`'s parts go on layers in a tab of the
  browser example as they do in a window. Where it had none, a slide deck's
  resting loops were painted on the CPU at every frame: in a pane it went
  from 60 frames a second and 116–120% of a core to none at 1%, with the
  deck's hidden loops held off (`_drawsNothing`). No seam here changed for
  it; the floor moves for what a tab is drawn with.

- `^3.7.1` — what draws nothing covers no layer (react-x11#1082): core asked
  whether a part was overlapped by the ink of everything painted after it,
  and a deck's hidden slides, `visibility: hidden` all through, covered
  every slide, so none went on a layer at a change of slide. With it, and
  with a fade out whose `visibility` jumps once it ends offered as a sprite
  (`liftOf`'s `jumps`) and a part a frame turns down for a moment keeping
  its frames (`SpriteOffer.last`), both slides of a change go on layers in a
  pane: 45–47 frames a second painted on the CPU went to 34–35, p95 from
  38 ms to 28–30, with no stall leaving the title slide. No seam here
  changed for it; the floor moves for what a change of slide is drawn with.

- `^3.7.2` — a layer given back comes down in the Core Animation commit
  that flips the bitmap redrawing it (react-x11#1084): it went in the
  presenter's own commit, before the window painted, and the whole slide was
  blank for as long as its repaint took at the end of a change, on some
  changes and not others. And a reach with no area covers no layer
  (react-x11#1085): `<Html>`'s key holder, a scroll box of no size at the
  window's corner, had kept every slide off a layer with a page's scripts
  on, which its `opacity: 0` (`stops.ts`) also answers. No seam here changed
  for it; the floor moves for what a change of slide is drawn with.

- `^3.9.0` — a caller's `onFocus` and `onBlur` on `<Checkbox>` and
  `<Radio>`, called after their own (react-x11#1105). `<Html>` hands both
  the focus a page's checkbox or radio button takes and gives up
  (`ctx.focused`, in `widgets.ts`), where they kept it to themselves: a page
  heard no `focus` or `blur` on one, a script's `focus()` included, and its
  `activeElement` stayed where a script had put it as Tab or an arrow key
  moved core's focus onto one (WPT's radio-focused-and-scrolled-into-view
  and radio-focus-navigation-disabled). A core before it keeps the props to
  itself, so the floor moves with the fix.

- `^3.10.0` — `drawFilterGraph` and `filterGraph` on the native context
  (react-x11#1108), over @windowkit/appkit 0.35.0's `ctxDrawFilterGraph`
  (windowkit/appkit#143), which core's range admits only from 3.10.0: an SVG
  `<filter>` run by Metal compute kernels and drawn into a surface, with
  nothing read back. `<Html>` hands a drawing's element whose list is one
  `url()` to it (`drawGraphed`, `docs/prd-svg-filters-gpu.md`). It is read at
  run time, so an older core still reads the element back and runs the filter
  in JavaScript; the floor moves for what a Mac draws FreeHand's strokes with.

- `^3.11.0` — `videoCodecs(app)` (react-x11#1113), H.264 and HEVC coded a
  frame at a time by the platform, over @windowkit/appkit 0.36.0's
  VideoToolbox verbs (windowkit/appkit#147), and `fakeVideoCodecs` in
  `react-x11/test`. A page's peer connections offer H.264 in each profile the
  platform has and send and receive it through those codecs
  (`src/html/platform-codecs.ts`, `docs/prd-platform-codecs.md`); a core
  without the export has nothing to import, so the floor moves with the
  feature.

- `^3.12.0` — @windowkit/appkit `^0.37.1`, four differences between
  CoreText's text and ntk's put right on a Mac (windowkit/appkit#151–#154):
  glyphs drawn with font smoothing off, so a square of Ahem covers its pixels
  and no more (#155, and #160 for the whole-pixel snapping #155 brought in
  0.37.0); a right- or centre-aligned line that ends in a no-break space set
  within its width (#156); a word wider than its line kept whole under
  `overflowWrap: 'normal'` (#157), which core hands the bridge from 3.12.0
  (react-x11#1117) and `<Html>` has always passed `fonts.layout`; and a
  caret in letter-spaced text at the letter's edge (#158). No seam here
  changed for it; the floor moves for what a Mac sets `<Html>`'s text with.
  The WPT tests they affect are css-view-transitions' inline and
  massive-element tests, css-anchor-position's `position-anchor-001` and
  css-highlight-api's `highlight-text`.

Do not reach back for a `github:` spec to get at unreleased core — cut a core
release instead.

**Every wait on an external release is indexed in
`docs/upstream-waits.md`**: what we work around or leave broken until a
runtime or a library outside our own stack ships a fix, and what to do when
it does. Add an entry when you file one, and go through the list when you
move a dependency or a runtime.

**A component's docs page should not restate the floor.** Say what that
change needed and why — "the Cocoa glyph-run seams landed in 2.4.0 and 2.5.0"
stays true forever — but leave "the floor is `^x.y.z`" to `package.json`,
which is the only copy that moves when the floor does. This section and
`package.json` are the two places the current number belongs.

<details>
<summary>Why the git pin named a full sha (history, for when this recurs)</summary>

Before 2.0.0 the devDependency was `github:sidorares/react-x11#<full sha>`,
never `#master`. A branch spec plus a locked commit reads like it pins, and
does on npm 10 — but npm 11 (Node 24) re-resolves the branch and installs
whatever master is now, so `npm ci` gave the CI matrix two different cores
and only the Node 24 leg failed. The lockfile alone does not hold a floating
ref; naming the sha is what made every `npm ci` install the same thing.

That made using a new core feature two edits, not one — use it, and move the
pin — and skipping the second was the failure that looks like nothing: a
working tree with the newer core already installed passed everything
locally, and every CI job failed on an import that was not there yet.

If this package ever has to track an unreleased core again, that is the
shape to return to.

</details>

**Palette tokens still need a grep, not a `tsc` run.** The 2.0.0 theme break
(react-x11#290, `feat(theme)!`) renamed `dim`/`dimActive` to
`textMuted`/`textMutedActive`, and both the `theme.dim` reads and the
`'$dim'` style tokens here moved with it. The `'$dim'` half is the one to
remember for the next such rename: string tokens type-check against any
palette and fail only at mount, in DEV, as an unknown-token throw — so a
palette migration is a repo-wide grep for the token, `examples/` and `test/`
included. The same change also grew base-class selection members
(`selectAll(): this` et al., react-x11#294's declarations), which a
registered element here must `override` with matching return types or stop
being structurally a `DrawnNode`.

## Talking to the desktop, and optional dependencies

`src/desktop-calendar/` used to live here: the user's real calendars — Google,
Microsoft, CalDAV, local — over D-Bus through Evolution Data Server, and the
reason `<Calendar dayContent>` exists at all. **It moved to react-x11 in
2.9.1** (sidorares/react-x11#508, over #504), and the move is the most
instructive worked example in this file of the question at the top of it,
because the code did not change — where it could be built did.

Three things decided it, and the next feature that talks to the system should
be held against them before a line is written:

- **A calendar is one of the things an app does _outside_ its own windows**,
  which is a family core had already claimed one member at a time —
  notifications, permissions, the tray, the file dialog, the Dock, deep
  links. Every one of them is a ladder in core with a freedesktop rung and a
  macOS one, and a seventh built out here would have been the odd one.
- **The macOS rung cannot be built from this side.** EventKit is reachable
  only through `@windowkit/appkit`, which react-x11 holds through
  `CocoaApp._native`, and core's cocoa modules are deliberately off its
  exports map. The only ways out were exporting the raw bridge or exporting
  a typed `app.calendars` — and the second _is_ the feature, so the design
  would have been split with the policy in the wrong package. **When the
  second clause of the inclusion rule (does it stand on public API) fails on
  one backend only, the whole feature belongs upstream**, not the failing
  half.
- **The grid stayed.** `<Calendar>`, `<DatePicker>` and `dayContent` are
  composition over public host elements that a small fraction of apps want:
  every clause points here. The boundary ran through the feature, exactly as
  it does for 3D — and the seam it left is a **string format**, not a
  function. `byDay`'s keys are the `'YYYY-MM-DD'` days `dayContent` is
  handed, which is why one half could move without the other noticing.

`docs/prd-desktop-calendar.md` is the survey and the record.

Two rules it established while it was here still hold, and both now have
their worked example elsewhere in this package:

- **Never open your own bus.** `useSessionBus()` (or `sessionBus()` off the
  render path) hands over react-x11's shared connection. A second one makes
  the app two names on the bus — the tray under one, the exported service
  under another — and leaks a connection per mount. The EDS client took its
  bus as a constructor argument for exactly this reason, which is also what
  let a fake one drive it in a test; anything here that reaches the bus
  should be shaped the same way.
- **A heavy dependency is loaded lazily and its types are ours.** A module
  that most apps will not touch is reached through a dynamic `import()` that
  is allowed to fail, and its types are written out structurally rather than
  imported, because `import type … from '<optional package>'` puts it in the
  type graph and an app that did not install it can no longer type-check
  against this package. `src/terminal/vt/xterm.ts` and `vt/pty.ts` are the
  live examples; `src/embed/host.ts` does it to node's own modules for a
  different reason (`types: []`). react-x11 does the same with `dbus-native`
  and `@windowkit/appkit` — but note that it made `ical.js` a **regular**
  dependency when it took the calendar, because at 268 KB with no
  dependencies and no native code it did not earn a missing-module state.
  Optionality is a judgement about weight and reach, not a reflex.

"No bus", "no EDS", "no notification daemon" are all ordinary states of a
perfectly healthy machine. None of them is an error to report — the feature
degrades, and the calendar still renders without its dots.

`src/code-editor/lezer.ts` follows the same dynamic-import rule with one
deliberate difference: `@lezer/highlight` is an **optional peer** rather
than an optional dependency. An optionalDependency installs by default,
which is the right trade for `@xterm/headless` (nothing else would bring
it) and the wrong one here — every `@lezer/<lang>` grammar package the app installs
already depends on `@lezer/highlight`, so listing it as optionalDeps would
install ~100 KB for apps that never touch the adapter, and the apps that do
touch it have it anyway. `peerDependenciesMeta.optional` also keeps the
bare `import('@lezer/highlight')` resolvable under pnpm's strict layout,
where a genuinely undeclared package would not be. The TextMate adapter
(`textmate.ts`) needs no dependency at all: the app hands it an initialized
grammar object, typed structurally.

`src/html/quico.ts` is the third shape of it: `quico`, the QUIC, HTTP/3 and
WebTransport stack a page's `WebTransport` sessions are opened over, is an
**optional peer** as `node-pty` is — never installed for anyone, since
three megabytes of a network stack is what an app that shows no
WebTransport page should never pay — and a devDependency, as `ondine` is,
for the loopback test. It is pure JavaScript on `node:dgram` and
`node:crypto`, which is why it was chosen over a native addon (it runs on
Bun as it does on Node, and needs no build) and over `node:quic` (in no
release build of Node 24); `docs/prd-html-scripts.md` has the comparison.
Absent, a session fails as one with no network does, and nothing throws at
import. **`quico.ts` uses quico's public API alone, and that is a rule.**
It had reached in once and mapped two of quico's behaviours, and filed
each upstream: colocohen/quico#8 (no way to put the page's `Origin` and
headers on the CONNECT, so it wrapped `_sendConnect`), #9 (only a 200
established a session, which left WPT's four "status code 204" subtests)
and #10 (a CONNECT stream ended with no capsule settled nothing, and a lost
connection resolved `closed` with code 0, both read off quico's insides
here). quico 0.8.0 fixed all three, and the adapter passes `origin` and
`headers` and reads `closed` as it settles, with the peer range starting
at 0.8. **Where quico next differs from a browser, file it, map it in
`quico.ts` with the issue named beside the mapping, and delete the mapping
and move the peer range when a release fixes it**, as "Vendored from core"
has it for a copy.

`src/html/werift.ts` is the same shape for a page's peer connections:
`werift`, ICE, DTLS, SCTP and SRTP in TypeScript, is an **optional peer**
and a devDependency, as quico is — some 29 megabytes installed — loaded
the first time a page makes a connection, its types written out. It runs
on Node 22 and later and on Bun, so `webrtc-werift.test.ts` skips on Node
20, and `webrtc-peer.test.ts` holds the page's API over a fake stack
(`test/fake-webrtc.ts`) on every runtime. What a connection offers is
`src/html/rtc-codecs.ts`, which `getCapabilities` answers from before
werift is loaded. Where werift differs from a browser the adapter
corrects what it can, and docs/prd-webrtc.md lists the rest as issues to
file upstream. **The adapter reaches into werift only where werift has no
public way to do what a browser does**, each reach named with the issue it
stands in for, and a werift without the field goes on as before. An empty
message, which werift sends as nothing, is put on its `RTCSctpTransport`'s
own send queue as RFC 8831's one byte under payload protocol 56 or 57
(`WeriftChannel._sendEmpty`). A packet of an SSRC no description named,
with no rid, is routed by its MID (`routeByMid`, wrapping its router's
`routeRtp`): werift drops it, and WPT's simulcast harness receives every
layer so. What a codec preference means is held through werift's
transceiver manager (`keepPreferredCodecs`). And four are negotiation's.
A remote offer's m-section is paired as JSEP 5.10 has it, only with a
transceiver `addTrack` made and only where the m-section receives, and a
rollback keeps one a remote offer made that `addTrack` gave a track,
whatever it sends by then. werift pairs so from 0.28.0
(`transceiverPairing: "standard"`, werift#816) and keeps so from 0.29.0
(`heldByApplication`, werift#817), knowing a transceiver's origin from what its own `addTrack`
marks it with, and the adapter makes every transceiver with
`addTransceiver`. So **a transceiver `addTrack` makes says so to the host**
(`RTCTransceiverInit.addTrack`), and so does one a remote offer made that
`addTrack` gave a track (`madeByAddTrack`), and the adapter sets werift's
marks for each (`byTrack`: `createdBy` and `reusedForAddTrack`, neither in
werift's declarations). And a rejected m-section is
recycled for a new transceiver of any kind (`recycleAnyKind`, which tells
`sdpManager.buildOfferSdp`, for the one call, that the m-section is of the
transceiver's kind), where werift recycles one only for its own. A
connection made with `alwaysNegotiateDataChannels`, which werift has no
option for, has werift's SCTP transport made before each offer, through its
private `createSctpTransport`, and the m-section for data moved first of
those the offer adds (`dataFirst`, wrapping `sdpManager.buildOfferSdp`),
where werift writes it after every new transceiver's. `recycleAnyKind`,
`dataFirst` and `restartsWithIceChars` name no werift issue yet: each is to
be filed, and named here when it is. An ICE
restart's credentials, which werift makes of base64url, are written in
ice-chars as werift stages them (`restartsWithIceChars`, wrapping its ICE
transport's `stageLocalRestart`): libwebrtc refuses a `-` or a `_` in one, and
so does the adapter's own check of a remote description. Ask werift for each
of these before reaching in anywhere else. Two more went with 0.27.0: a page that names no STUN server asks none
(`iceUseDefaultStunServer: false`, where werift asked Google's and held
`setLocalDescription` for five seconds on a network that did not answer),
and a close waits only for what werift has not handed to SCTP
(`WeriftChannel.close`), since werift's far side now holds a reset until the
retransmissions it overtook arrive (RFC 6525, 5.2.2), where it dropped them. And
two with 0.28.0 and 0.29.0, which is why the peer range starts at 0.29.1, the
release whose DTLS cookie Firefox takes: a later offer lists every codec
again (werift#818), which the adapter had widened by hand, and the pairing
and the rollback above. **A wrapper of a werift method hands on every
argument it is given**: `recycleAnyKind` and `dataFirst` passed
`buildOfferSdp` two, and werift 0.28's third, the codecs an offer lists,
went nowhere, which the widening had hidden. And `routeByMid` passed
`routeRtp` the packet alone, where its second is the transport it came on,
by which werift routes a packet with no MID either to the one m-line there
that takes its payload type: every such packet was dropped (WPT's
`rtp-demuxing`). What werift learns so it hands to the receiver's
`defaultTrack`, which no description lists, so **the media pipeline hears a
receiver's `defaultTrack` beside its `tracks`** (`MediaReceiver.watch`).
Simulcast itself uses only what werift
has in the open: werift's sender sends one stream, so a sender's other
layers go onto its DTLS transport through `sendRtp` with SSRCs of their own
(`MediaSender._sendVideo`), and the rids an offer writes are its
transceiver's `options.simulcast`. **Anything new a layer sends goes through
`_sendVideo`**, which writes its MID and rid where werift would.

`publicSuffixList()` in `src/html/cookies.ts` is the fourth: `tldts`, the
Public Suffix List with its private domains, is an **optional peer** and a
devDependency, loaded the first time a host asks for the list and handed
to a `CookieJar` as `publicSuffix`. Absent, a jar takes the last label of
a host for its suffix, which refuses `Domain=com` and not `Domain=co.uk`.

`src/html/undici.ts` is the fifth: `undici`, which offers HTTP/2 as an https
connection is made, is an **optional peer** and a devDependency, loaded the
first time `HtmlNetwork` sends over https, its types written out. Neither
runtime's `fetch` speaks HTTP/2 before Node 26, and the npm package's
`Agent` handed to Node's own `fetch` fails as it is used (the two undicis'
handler APIs differ by a major), so where the package is there an https
request goes through **its** `fetch` and an `Agent({ allowH2: true })`, and
anything else through the runtime's as before; on Bun none of it is loaded.
**It stands in for the runtime's own `fetch` alone** (`fetchIsRuntimes`): a
`fetch` put on the global after `undici.ts` was evaluated is asked, as every
test here that mocks `globalThis.fetch` for an https URL needs, and an
instrumented application too. `threadTransport`'s worker loads it the same
way, by `require`. **The peer range starts at 8.3.0, and the loaders hold to
it** (`fixedVersion`): before it undici's `fetch` over HTTP/2 never ended a
request whose body it knew was empty (fixed by nodejs/undici#5169, on no
7.x), and the server waited for the rest of it for good. npm only warns of a
peer out of range, so an older undici is not used, and the network stays on
HTTP/1.1. Node 20 cannot run undici 8 (it asks for 22.19), so HTTP/2 is Node
22.19's and later. A page's `wss:` sockets are its too, from a later floor
of their own (`socketsVersion`, "A page's WebSocket" below).

`src/html/compression-dictionary.ts` is Compression Dictionary Transport
(RFC 9842), in `HtmlNetwork._send`, where every hop goes: a response with
`Use-As-Dictionary` is kept as a dictionary once its body has been read, a
later request its `URLPattern` matches says `Available-Dictionary` and
`Dictionary-ID`, and a body coded `dcz` against it is decoded with it.
**A response the HTTP cache answers registers again** (`registerKept`), as
a browser reads a dictionary from its cache, or a `Clear-Site-Data` that
lets the dictionaries go and keeps the cache leaves a page that asks for the
same dictionary again with none. **A coding is offered only where it is
read**: Node's zlib takes a dictionary for Zstandard and passes over the one
it is handed for Brotli, so `dcb` is offered only where a probe finds Brotli
reading one (`codings`), and a server's every `dcb` answer would otherwise
be a network error. With no `URLPattern` (Node before 23.8) nothing is kept.
A `<link rel=compression-dictionary>` is a request of the document's like
any (`_preloadLink`, in CORS, told by its `load` or `error`): what it
brought is a dictionary only where the network keeps it as one, so nothing
in the realm says what a dictionary is.

`src/html/lenient-http.ts` is what reads a response the runtime's `fetch`
cannot: llhttp, under Node's and Bun's, refuses a line that ends in a bare
LF, a control byte in a header's value and a `Content-Length` given twice,
and refuses to send such a value too, where a browser reads and sends all of
them (Fetch has a value be any bytes but NUL, CR and LF). A request with such
a value goes there at once, and a safe one whose response failed to parse
(`parseFailed`) goes there again; an unsafe one is not sent twice, and fails
as before. It is one request on a connection of its own, closed after it,
over HTTP/1.1 alone, and only where the runtime's `fetch` is the one asked
(`fetchIsRuntimes`): **a fallback, never the way a request goes**, so nothing
of the pool, HTTP/2 or the dispatcher's `Sec-Fetch-Mode` is to be rebuilt in
it. Its names go as `casedHeaders` writes them. **And it reads no more than
a browser does** (`parseResponseHead`): a NUL anywhere in the head, a CR that
ends no line, a CR anywhere after a status line ended in a bare LF, white
space in the status line but one space either side of the code, white space
before the first field and a field line with no colon or no token for a name
are each a network error, as they were when llhttp refused them, and WPT's
h1-parsing tests hold a browser to them. A bare LF after a status line ended
in CRLF ends a line, as in every browser: WPT's CORS tests serve one. Anything
new it reads leniently is checked against those tests and wpt.fyi first.

## Running someone else's program

`src/embed/`, `src/terminal/` and `src/media-player/` are the first things
here that spawn a process and host another X client. They establish four
rules, and each one exists because getting it wrong fails somewhere else.
(`src/tray-host/` is the third XEmbed consumer and shares none of this:
nothing is spawned, so there is no `ProcessHost` and no backend probe — see
"Hosting a client nobody spawned" below.)

**`<foreign>` owns the protocol; this package owns the argv.** The reparent,
the save set, `_XEMBED_INFO`, the synthetic ICCCM ConfigureNotify, layout,
focus forwarding and handing the client back **without destroying it** on
unmount are all core's (react-x11 `src/foreignnodes.js`, ntk's
`XEmbedSocket`). What is left is: take the container id from `onReady`, build
a command line, spawn it, watch it, kill it. That is the whole of
`src/embed/client.ts`, and it is why a third wrapper around some other
`-into WID` program should be a `backends.ts` and nothing else.

**Node's API is an interface, not an import.** `tsconfig.build.json` sets
`types: []`, so `src/` cannot name `child_process`, `net`, `fs` or `process`.
`src/embed/host.ts` writes out the slice it uses structurally and reaches the
modules through a dynamic `import()` whose specifier is built at run time —
the same shape `vt/xterm.ts` uses for an optional dependency, for a
different reason. `globalThis` is how `process.env` and the timers are
reached (`src/embed/timers.ts`, and `code-language/timers.ts` before it).

**`ProcessHost` is public because it is a feature, not a test double.** It
happens to be what `test/fake-host.ts` drives — which is the only way CI,
with no xterm and no mpv, can assert what _would_ have been spawned — but the
reason it is exported is that "run the terminal in a container / over ssh /
under a sandbox" is a real thing to want and should not need a fork.

**A missing backend is not an error.** No emulator installed, no player
installed: both are ordinary states of a healthy machine, so `backend`
defaults to `'auto'`, detection is a `PATH` probe, and the result is
`status: 'unavailable'` plus a `fallback` — never a throw and never a
dependency on a binary. Same call react-x11's `useDesktopCalendarEvents`
makes about a desktop with no calendar service. A react-x11 backend with no
XEmbed is the same kind of news and gets the same status, but it is a fact
about the app rather than the machine, so it is asked first
(`canHostXEmbed`) and nothing on `PATH` can overrule it — see "Two backends"
above.

Three things about these components that are decisions rather than gaps, so
they are not re-litigated:

- **The launch key is a string, and it is the restart signal.** An external
  emulator cannot be handed a new command, so changing `command` respawns —
  but `command={['bash']}` is a new array on every paint, and an effect keyed
  on identity would respawn per frame. Both components serialize the
  launch-relevant props into one string and memoize the plan factory on it.
  `<MediaPlayer>` deliberately leaves `src`, `volume`, `muted` and `paused`
  _out_ of that key: those go over the control channel to the running player.
- **`write()` is per backend, and that is the API rather than a gap.** Over an
  external emulator there is no honest implementation — the pty belongs to
  xterm, and synthetic X key events are refused by xterm (`allowSendEvents`,
  off by default and not ours to change in a user's terminal) and dropped by
  alacritty — so it returns `false` there and works on `backend="vt"`, whose
  pty is ours. `false` rather than a throw is what lets an app feature-test
  with the call itself.
- **VLC's control channel is write-only.** Its rc replies carry no request id,
  so a reply cannot be matched to its question except by counting, and one
  dropped line desynchronises that permanently. `reportsProgress: false` says
  so in the type rather than shipping a parser that lies to a progress bar.

`<MediaPlayer backend="ffmpeg">` (`src/media-player/ffmpeg.ts`,
`frames.ts`) runs its program through the same `ProcessHost` and is the one
caller that reads a child's output: `SpawnOptions.output` pipes stdout and
stderr to `onStdout`/`onStderr`, which are optional on the interface so a
host written before them still type-checks. Its transport is signals and
restarts — SIGSTOP/SIGCONT for pause, a respawn with `-ss` for a seek — which
is why `kill()` asks whether the child has exited rather than reading node's
`killed`: that flag goes true after the first signal of any kind, and the
SIGCONT after a SIGSTOP was silently dropped. The route between it and the
embedders is `useRoute` in `index.ts`: `'auto'` on an app that can embed asks
`PATH` for mpv and VLC first, and nowhere else asks at all.

## The terminal that is not somebody else's program

`src/terminal/vt/` is the other half of `<Terminal>`: a pty, `@xterm/headless`
as the escape-sequence state machine, and `<vtterm>` — a registered element
that draws the cell grid itself. It shares `TerminalProps` with the XEmbed
path deliberately, so "use ours instead" is one prop.

The rules it adds, each of which exists because getting it wrong fails
somewhere else:

- **The side effect lives behind a dynamic `import()`.** `src/terminal/index.ts`
  still has none at import time; `vt/index.ts` is the module that calls
  `registerElement('vtterm')`, and it is loaded only when the backend is
  actually selected. That is what keeps `@xterm/headless` (2 MB) and the
  renderer out of an app that embeds a real xterm — asserted by the
  "vt backend is a lazy chunk" case in `test/treeshake.test.ts`, which bundles
  **with code splitting**, because that is what a bundler does with a dynamic
  import and an unsplit build inlines everything by design.
- **Two optional dependencies, two different postures.** `@xterm/headless` is
  an `optionalDependency` (installs by default — nothing else would bring it,
  and the terminal is a flagship); the pty is an optional _peer_, `node-pty`
  or `@lydell/node-pty`, probed in that order and never installed for anyone.
  node-pty alone unpacks to 64 MB with a native build, which is more than
  react-x11's entire closure. **Under Bun neither is probed**: `defaultPtyHost()`
  prefers `bunPtyHost()` (Bun 1.4's `Bun.spawn({ terminal })`, feature-detected
  on `Bun.Terminal`) over both, because a runtime that ships the capability
  should not make an app install a binary for it. Both absences are `status: 'unavailable'` plus
  `fallback`, never a throw — the same call core's calendar makes about a
  desktop with no calendar service.
- **Their types are ours.** `vt/xterm.ts` and `vt/pty.ts` write out the slice
  each package exposes structurally, for the reason "Talking to the desktop"
  gives: `import type … from '@xterm/headless'` would make an app that skipped
  optional dependencies fail to type-check against this package.
  `@xterm/headless` 6.0 also gates `buffer`, `parser` and `modes` behind
  `allowProposedApi: true` — `term.buffer` _throws_ without it — so the
  component sets the flag and the version is pinned.
- **Damage is a diff, not a story about escape sequences.** The renderer keeps
  a mirror of the signatures of what the surface currently shows and repaints
  the cells whose signature changed. Selection, cursor position and blink
  phase are inputs to that signature, so there is exactly one damage path for
  every cause. Two consequences worth not undoing: a skipped frame repairs
  itself on the next diff (eventual correctness is structural), and **nothing
  invisible may enter a row's hash** — a frame counter or a palette generation
  would make every row differ every frame and silently kill the scroll
  detector, which reads those same row signatures to find the band a scroll
  moved.
- **The renderer is two implementations of one interface**, and the fallback
  is not decoration: `RetainedRenderer` owns an ntk `Surface` and scrolls it
  with `Surface.copyWithin`, `DirectRenderer` draws into the paint context and
  refuses `copyRows`. The mock backend's context has no pixel API at all, so
  `createRenderer` answers `null` there and paint is a no-op — the repo
  convention that keeps components testable headlessly.
- **No escape hatches.** The design started on four (a raw `X.CopyArea` on a
  pixmap, a private `Render.FillRectangles`, an undocumented glyph-run shape,
  `altKey` off `nativeEvent.buttons`); all four were promoted upstream —
  ntk#252/#253/#254 and react-x11#284 — and the lockfile was bumped in the
  same change, per "react-x11 is a peer dependency". Do not reintroduce one:
  the two things still missing (mouse _encoding_ and underline colour, both in
  `@xterm/headless`) are worked around through its public parser instead, and
  filed.
- **A foreign text engine degrades; it does not throw.** `FontSet`
  feature-detects the glyph-run seams (`hasGlyphRuns`: `glyphIdFor` and
  `advanceOf` on a face) and reads line height under either engine's name
  (`lineGap`, or CoreText's `leading`). A face with `metrics` and `hasGlyph`
  and nothing else — react-x11's Cocoa backend up to 2.3.x, the default on a
  Mac — makes `_fontSet()` answer null, cached per font key, with a one-time
  development warning; the node then paints its background and nothing else,
  the same posture as the mock backend's missing pixel API. The seams were
  filed as sidorares/react-x11#432 (the face and ctx) and #433 (an offscreen
  `Surface`), over windowkit/appkit#1 (the CoreText natives), and landed in
  react-x11 2.4.0 and 2.5.0; adopting them was the floor bump to `^2.5.0`
  and nothing in `renderer.ts` or `fonts.ts`, because both already spoke the
  documented contract. The degrade path stays, for the mock backend and for
  the next engine. The streaming profile of 2026-09-07 asked for two more
  seams and got them in react-x11 2.9.0 — `Node.opaqueRect()`, which the
  node answers with its grid and claims a rect inside of, and a `copy`
  composite the Cocoa backend sends as a memcpy — plus `frameRate`, which is
  the window's policy and not the terminal's (`docs/prd-frame-pacing.md`,
  and the terminal page's "A flood of output").
- **`PtyHost` is public because it is a feature**, exactly as `ProcessHost` is:
  "run the shell in a container / over ssh / in a sandbox" is a real thing to
  want. `test/fake-pty.ts` drives it, which is how CI tests a terminal with no
  native module anywhere, and `examples/terminal-ssh.tsx` is the real thing —
  an ssh2 adapter, no pty on this machine at all. Two rules the seam carries
  for those hosts: **`onData` may hand over bytes** (`Uint8Array` straight to
  the emulator, because a `.toString()` per network chunk halves a multi-byte
  character and no care downstream repairs it), and **empty argv means "the
  default shell over there"** — substituting this machine's `$SHELL` would be
  wrong for every host that is not this machine.
- **A test that renders `<Terminal>` must pin `pty`.** Since `'auto'` falls
  through to vt, a `<Terminal>` with no emulator installed and no `pty` prop
  opens a _real login shell_ — which then keeps node's event loop alive, so
  the suite does not fail, it **hangs**. `'auto'` also goes straight to vt
  on any app that cannot host XEmbed, and the mock backend is one: there a
  `<Terminal>` opens a pty whatever `processes` says is installed. Every
  test here passes a `FakePtyHost`; the one that drives a real pty is
  opt-in behind `REACT_X11_COMPONENTS_REAL_PTY=1` for the same reason.

## Hosting a client nobody spawned

`src/tray-host/` is the same protocol as the two above pointed the other way:
the windows arrive because applications ask, so there is no argv, no backend
table and no `ProcessHost`. What replaces them is the freedesktop
[system tray spec][tray-spec], and the split inside the directory is the rule
worth keeping:

- **`protocol.ts` is the spec as data and pure functions** — atoms, opcodes,
  the balloon reassembler, the UTF-8 decode, and `argbVisualOf`. None of it
  needs a display, so all of it is asserted without one.
- **`manager.ts` is the only thing that talks to the server.** Selection
  ownership, the `MANAGER` broadcast, the two advertised properties, opcode
  routing, `SelectionClear`.
- **`index.ts` holds the icon list as React state** and renders one
  `<foreign>` per icon. That is the whole component.

[tray-spec]: http://specifications.freedesktop.org/systemtray/latest/

Four decisions in it that are load-bearing:

- **The selection is held on a window this creates with `X.CreateWindow`, not
  on a node.** A selection owned by something that can unmount is a tray that
  silently stops being the tray.
- **The ICCCM 2.1 timestamp comes from core.** `serverTime(app)` is a fresh
  server timestamp for an operation no user action caused, which is exactly
  what taking a manager selection at startup is; `lastInputTime(app)` is the
  other half, for something the user did. Never substitute `0` for either —
  that is `CurrentTime`, which ICCCM forbids and which leaves two clients
  racing for one selection unable to be ordered. **This needed a core bump
  when it landed**, back when core was a git spec; `serverTime` is in 2.0.0
  now, so it is just there. See "react-x11 is a peer dependency".
- **`X.on('event')` here is deliberate, not a gap.** Core has an
  element-scoped ClientMessage seam, and an application should use it — but
  `onClientMessage` is a **`<window>`** prop, and the tray's manager window is
  not an element. It cannot be: the selection has to be held on something that
  outlives the render. That is the case core's own `src/clientmessage.js`
  carves out in as many words — filtering `X.on('event')` "is the right shape
  _there_, because a settings daemon's window is nobody's element". Do not
  "fix" this by moving the selection onto the host `<window>`.
- **Advertising a capability the window does not have is worse than
  advertising none.** `_NET_SYSTEM_TRAY_VISUAL` is written only when the
  top-level window genuinely carries a 32-bit TrueColor visual, because an
  icon that believes it and draws an alpha channel into a 24-bit parent comes
  out as a black box.
- **Icon nodes are keyed on the window id and their `windowId` never
  changes**, so reordering is a move. Handing a client between two `<foreign>`
  nodes parks it at the root long enough for a window manager to frame it, and
  the second node then reports `onClientGone` for a live window
  (react-x11 `docs/embedding.md`).

`onIcons`-shaped mutation is the one bug to watch for here: the component
holds the icon list as state, so every change has to be a **new array**. A
splice removes the icon from the list and leaves it on screen.

## Replacing a core widget rather than moving it

`src/tree/` is the first component here that **supersedes a core widget that
is being retired**. react-x11's `src/components/Tree.js` is going away;
nothing in this package imports it, and the two share no code. That is a
different relationship from `<Calendar>` (moved, still exported by core for
now) and from `<Markdown>` (replaced an _ntk_ widget), so the rule it
establishes is worth stating: **a successor keeps the behaviour and drops the
implementation.** The keyboard map, type-ahead, and the twisty being its own
hit target are the same, because they are what a user has already learnt; the
rendering is new, because that is what needed to change.

What it had to grow to be worth replacing, and what each one costs:

- **The data is the app's.** `getId` / `getLabel` / `getText` /
  `getChildren` / `isBranch` / `isDisabled` — defaulting to
  `{ id, label, children }`, so a tree of that shape configures nothing.
  `getText` looks redundant next to `getLabel` and is not: a label rendered
  as an icon beside a `<text>` is a React element, `String()` of it is
  `[object Object]`, and type-ahead would silently stop matching.
- **It virtualizes rows it does not have to assume the height of.** A slice
  plus two spacer boxes, like `Table` — but `Table` may divide by a row height
  and this may not, because a tree row wraps, carries two lines, or is
  whatever `renderContent` returned. `src/tree/heights.ts` measures what each
  drawn row became and indexes it; `rowHeight` is a floor and
  `estimatedRowHeight` is what an unseen row is guessed at. `virtual` is
  `'auto'`, past 200 visible rows. The threshold survives because
  virtualization still costs one thing — only the built rows are in the
  accessibility tree — and a tree that is merely long should not pay it.
- **The focus is on the tree, not the row.** Core's focused each row node.
  A virtualized row unmounts the moment it scrolls out and the focus would go
  with it, so the container is the single tab stop and the selection is the
  cursor — `Table`'s model, and the reason `<Tree>` could not simply keep
  core's.
- **Every visible part is a seam**: `renderToggle`, `renderGuide`,
  `renderLabel`, `renderContent`, `renderSubtree`, plus a `styles` bag.

Five decisions in it that are decisions rather than gaps:

- **Layout runs after React's effects, so a row cannot be measured in one.**
  react-x11 lays out on a frame flush, not in the commit: `useLayoutEffect`
  and `useEffect` both read the _previous_ pass, and on the render that
  created a row `node.abs.height` is still 0. `src/tree/timers.ts` schedules
  the measurement a macrotask later, which is the first moment the geometry is
  real. Anything else in this package that needs to read back what layout
  decided has the same problem and the same answer.
- **The measure/render loop terminates because measuring is idempotent.**
  `RowHeights.measure` reports whether it changed anything, and only a change
  bumps the counter the component re-renders on. A second pass over the same
  rows finds nothing and stops. Break that — re-render unconditionally after
  measuring — and the tree spins at the frame rate, quietly, on a machine
  fast enough not to look broken.
- **`src/tree/rows.ts` is pure, and the flattening is iterative.** Which rows
  are visible, at what depth, which is the last of its siblings — all of it is
  answerable with no display, and it is where every subtle tree bug lives.
  The explicit stack is not fastidiousness: a generated tree (a dependency
  graph, a filesystem walked to the bottom) reaches depths that a call per
  level does not survive, and `test/tree.test.ts` flattens ten thousand.
- **`layout="nested"` is a regrouping of the flat rows, never a second
  traversal.** `groupRows` rebuilds the nesting from the flat array, so the
  two layouts cannot disagree about depth, order, or which row is last. It is
  also the layout that cannot virtualize — a slice of a list is a list, a
  slice of a tree is not — and the layout wins over `virtual` rather than the
  other way round.
- **The branch edge is computed per rendered row, not stored.** `branchEdges`
  is asked for the handful of rows on screen while a row may be one of a
  hundred thousand. The rule it encodes is the one an implementation gets
  backwards: column `k` carries the line joining the _children_ of the
  ancestor at depth `k`, so a row deep inside the **last** child of a branch
  has a blank column above it even when that branch's parent has siblings
  left. There is a test per case; get it wrong and the tree still draws,
  just wrongly.
- **A seam's return is keyed by the component.** `renderLabel` and
  `renderSubtree` land in arrays beside the guides, the twisty, and the row
  they hang off. "Remember to put a key on the box you return" is not
  something a render prop should have to know, and the obvious guess — key it
  on the row's id — collides with the row itself. Both are wrapped in a
  `Fragment` carrying the key.

The one thing it deliberately does **not** have is multiple selection.
Nobody agrees on the policy (does Shift extend from the anchor or the cursor?
does Ctrl+click on a branch take its children?), and every such policy is
expressible on what is here: hold the set yourself, pass `selected` for the
cursor, paint the rest from `styles.row`.

`examples/tree.tsx` is the seams used in anger — a real file explorer over
the real filesystem, lazily listed, with lucide-shaped folder glyphs and a
dotted branch edge. Its glyphs are **drawn in the example**, which is the same
line core's icon set draws: affordances are core's (the twisty's chevron is
`<Icon>`), nouns are the app's.

## A sortable layer over core's drag and drop

`src/reorder/` is the first component here built on **core's drag and
drop** — the `draggable`/`dragData`/`dropAccept` props, the in-app
transport, `<popup dragPreview>` — rather than on pointer events of its
own, and it establishes the rule for the next one: **a drag library out
here is a layer, never an engine.** Core already has the threshold, click
suppression, `:dragging`/`:drag-over`, edge auto-scroll, the payload by
reference on `e.items`, the preview window and the promotion of a drag to
XDND; a second sensor stack in the process would lose the last of those and
duplicate the rest. `docs/prd-reorder.md` is the survey (dnd-kit,
hello-pangea, pragmatic-drag-and-drop, React Aria, Framer) and the record.

Four decisions in it that are decisions rather than gaps:

- **The list is the only drop target.** One `dropAccept` on the root, one
  `onDragOver` that reads every item's `abs` (device pixels, divided by the
  node's `scale` once) and finds the closest edge; the item at that edge is
  told to draw the indicator through a per-item setter, so a pointer motion
  re-renders two items and never the list. `src/reorder/model.ts` is the
  arithmetic, pure and asserted on no display, and written to be promoted
  to `src/internal/` when `<Table>` grows a reorder rung.
- **Membership is in the payload's type name.** A list accepts
  `application/x-react-x11-reorder;scope=group:<g>` (or `list:<uid>`),
  which keeps "who takes this drop" a declarative fact core answers from
  `dropAccept` data. It has to be: `e.accept()` in `onDragOver` can only
  override a node whose `dropAccept` already matched — the engine keeps the
  accepting _node_, not the answer — so an `onDragOver` cannot conjure a
  target. And `onDragOver` reaches every node on the path whether or not it
  matched, so the list re-asks the accept question before it marks a slot.
- **A move between lists is two local handlers**, `onInsert` on the target
  and `onRemove` on the source (React Aria's model), in the order core
  already fires `onDrop` then `onDragEnd`. The target writes where the item
  landed onto the live payload object — a thunk in `dragData` resolves to
  it at the drop — which is how the source's `onDragEnd`, which carries no
  destination, can report `to`.
- **The indicator, not the slide.** No transform in this renderer means a
  displaced neighbour is a layout pass; a line at the closest edge answers
  the same question for a rectangle per item. Recorded as a rung if wanted.

Four more, from the round that closed the gaps a survey of
react-beautiful-dnd's storybook found (`docs/prd-reorder.md`, "The second
round"), and each is a rule for the next component that drives core's drag
and drop:

- **`onDragOver` cannot reach the payload.** Only `DropEvent` carries
  `items`, so a target has no way to write on the dragged object while the
  pointer is merely over it. A layer that needs a hover channel — "which
  list is under the pointer, at what index" — needs one module-scope object
  per gesture, written by the target and read by the source in its own
  `onDrag` (core dispatches to the target first, by documented order).
- **A `<popup>` outlives the gesture as a window.** Animating the ghost home
  after the drop leaves an override-redirect window over the list for the
  animation's length, and the next press lands on it — a double-click's
  second press hits a ghost. Anything that outlasts a drag should be a box
  with `pointerEvents: 'none'`, in the list's own coordinates.
- **A drag owns the thread on cocoa, and that is core's to solve.** Nothing
  an application renders during a drag reached the screen there before
  react-x11 2.8.0: AppKit's tracking loop holds the thread from the threshold
  to the release, so no timer, frame tick or microtask of ours runs.
  `<ReorderList>` shipped a layer workaround for it — draw the ghost
  in-window rather than in a `<popup dragPreview>` — and **the workaround
  could not have worked**, because an in-window box needs a frame just as
  much as a popup does. The reasoning was sound from what was visible here;
  the missing step was running it on the backend in question, which this
  machine cannot do without synthetic input. Filing what was actually
  observed (react-x11#482) is what got it fixed properly in core 2.8.0
  (#484), where a drag's frames are painted from the callback that reports
  them. **Treat a fix for a platform you cannot run as a hypothesis, and say
  so where it ships.** What survived on merit is `preview: 'inline'`, for a
  list that would rather not open a window per drag, and `transparent` on the
  preview popup — without it a rounded card shows the window's own ground in
  the corners its radius gives up.
- **Drive the transport when you cannot drive the backend.** The follow-up
  bug — a `<popup dragPreview>` registering as a _dragging destination_ on
  cocoa and swallowing the drop meant for the window under it
  (react-x11#488, fixed in 2.8.1) — was found in seconds by rendering
  `<ReorderList>` into a real `CocoaApp` over the recording fake bridge
  core's own `test/cocoa-dnd.test.js` uses, and driving
  `drag-enter`/`drag-over`/`drag-perform` by hand. Trying to drive a real
  cocoa session with synthetic CGEvents took an afternoon and never
  separated the product's behaviour from the rig's. The same rig then
  validated the upstream fix — `registerDropTypes` called for the list's
  window alone, where the release before called it for the ghost's too. That
  reading was **not enough**: it is a fact about react-x11's bookkeeping, and
  the drop still failed on a real machine, because the window server finds
  the window under the pointer whether or not it has a destination. The fix
  that worked was `ignoresMouseEvents` on the preview (2.8.2), and the rig
  earns its keep by showing the option reaching `createWindow2` — the
  mechanism itself rather than a proxy for it. **Check the thing that makes
  the behaviour, not the thing that correlates with it**, and remember that
  neither is proof of what the OS does with it. Core's cocoa modules are not on its exports map, so a scratch
  script reaches them by file URL: fine for investigation, not for a
  committed test, and keep the script outside the repository.
- **A drag's events bubble.** `DragStart`/`onDrag`/`onDragEnd` dispatch
  capture → target → bubble like every other event, so a draggable node that
  _contains_ the dragged one sees all of them — and `useDragSource` inside it
  will happily set a position and render a second preview. Nested lists (a
  board: a card, in a column's list, in a column, in the board) are where
  this bites, and the symptom is not only a stray ghost: the outer item's
  handlers claim the gesture. Check `ev.target` against the node the drag
  props were spread on before doing anything in a source callback.
  `preventDefault()` is not the tool — on this event it cancels the drag.
- **Core arms a drag from the nearest draggable ancestor**, so a press on a
  control inside a draggable drags the ancestor. The layer's answer is to
  remember the press target (`onMouseDownCapture`) and cancel at the
  threshold with `onDragStart`'s `preventDefault()`, which core defines as
  "the gesture continues as ordinary mouse events".
- **A keyboard step over a _set_ is not `from + 1`.** That index is inside
  the run being moved, so the run lands where it already was and the
  selection appears frozen. A step moves the run past its next non-member.

One more, learned the expensive way here: **a scratch file written into
`test/` or `examples/` is swept up by `git add -A`**, and `test/*.test.ts` is
a glob — a bisect file left behind runs in the suite and fails
`format:check` in CI long after the question it answered was settled. Delete
it in the same command that stops needing it.

Two traps found writing its tests: a `<popup dragPreview>` that re-renders
the item's children re-renders a `<ReorderHandle>` inside them, which must
find an _inert_ item context rather than throw or register itself; and an
assertion that hands a `DrawnNode` to `assert.strictEqual(node, null)`
dies with `RangeError: Invalid string length` formatting the cyclic node —
compare with `===` and pass a message. Two more from the second round: a
harness helper that seeds `useState(items)` silently ignores later prop
changes (the mid-drag test that looked like a product bug), and a press
injected during a live drag never reaches a widget, because the drag owns
the pointer — drive that state from outside the gesture. And one from CI:
the drop flight runs on the wall clock, so a test that looks at it holds
the clock (`holdClock(t, flightClock)`, `test/held-clock.ts`) — a runner
slow enough to spend the whole flight inside `release()` found it already
landed, and a check that there is _no_ flight passes that way whether one
flew or not.

## An HTML renderer that draws

`src/html/` is the largest thing here and the one that breaks the most house
rules, so each break is recorded with its reason.

**It draws a document instead of composing one, and the rule is new.**
"Drawing beats composing when the viewport is a transform" was `<Flow>`'s
rule. This adds a second: **ask whether the feature brings its own layout
model.** react-x11 lays out with yoga, which is flexbox; CSS block flow with
margin collapsing, an inline formatting context, floats and table column
sizing are not flexbox and cannot be expressed in it. Composing onto `<box>`
would mean _approximating the layout model_, which is exactly what makes
ntk's `HtmlView` untrustworthy — the markup is standard, the rendering is
not, and nothing tells an author which is which. Cost matters too (a document
is thousands of elements), but the model is the load-bearing reason.

**It is the first thing here with regular `dependencies`**, and that is a
fact rather than a preference. ntk already depends on `htmlparser2`,
`domhandler`, `domutils` and `css-select` for its own deprecated `HtmlView`,
and on `bidi-js` for its text layout, and ntk is react-x11's dependency — so
every app that can use this package has all five installed already.
Declaring them adds no packages to an install; it makes the resolution
correct under pnpm's strict layout instead of relying on npm hoisting.
**Check that this is still true before adding another.** If ntk drops the
first four when the document widgets go, the closure argument goes with
them and they become this package's to justify alone. `bidi-js` is the
UAX #9 ntk's own layout resolves with, which is why it is the one `<Html>`
resolves a paragraph's levels with where a line is laid out a piece at a
time: the two have to agree about every letter the engine orders. So both
hand it the same text: bidi-js reads a code unit at a time and takes a
surrogate for a left-to-right letter, and ntk since 8.30.0 resolves a
character of the supplementary planes as two stand-ins of its class, which
`bidiText` (`direction.ts`) copies. **Anything new that asks bidi-js for
levels asks `embeddingLevelsOf`**, or Adlam is read left to right there and
right to left on the line.
`image-in-browser` is on the same footing as the five: a dependency of
react-x11's, which decodes a still WebP with it, declared here because
`webp.ts` decodes an animated one's frames with it, and loaded by a dynamic
`import()` the first time one arrives, since evaluating it takes some
140 ms. `linebreak` is the sixth, on the same footing: ntk breaks every line with
it, and react-x11 depends on it directly to find a CoreText paragraph's
least width. `text-wrap: pretty` reads the places a line may break from it
(`layout/pretty.ts`), which is the engines' opinion and no third one. It
decodes its tables as it is imported, which no bundler can drop, so only
`<Html>`'s layout imports it, and this package's `sideEffects: false` drops
it with that layout from an app that renders no `<Html>`.

What is still written out, and why the line falls there: the **CSS parser**
(postcss is a tooling parser — positions, comments and raws, none of which
survives into a render, and the cascade wants rules pre-split with
specificity already computed) and the **rule index** (bucketing rules by
their rightmost simple selector is the difference between a 3 ms and a 300 ms
first paint on a document with a framework stylesheet). Flexbox is **Yoga's**,
reached through `react-x11/ntk` so there is one instance in the process. The
line is not "is there a library" but **"would a bug be visible"**: flexbox is
long, subtle and silently wrong when wrong; block flow and floats are none of
those.

**The index answers most rules without the matcher, and only ever says
no.** A rule that is nothing but the class or the id it is filed under —
`.p-4`, `#nav`, a utility framework's every rule — is the element's
whenever its bucket is asked (`keyOnly`). A rule that names an ancestor
(`.dark .card`, `#nav a`) is not the element's where no ancestor has the
name, which the cascade knows without css-select's climb to the root: it
keeps, for each element of a build, the names above it that some rule
asks of an ancestor (`_namesAbove`), one set shared by every element under
it that adds none, and outside a build works them out once for each
element matched. A rule whose names are all there still goes to the
matcher. Two things are load-bearing. **Only the names some rule asks are
kept** (`_needsOf` notes each, and drops what was kept when a rule asks a
new one), so a page of Tailwind utilities keeps `.dark` and `.group`
rather than every class of every ancestor. And **the path that keeps
nothing was measured on the deepest document there was**: the first cut
kept every name and, outside a build, worked them out again for each rule,
so the build it was written for got faster and a hover over a Tailwind
page 24 elements deep got 180 times slower. `test/html-selector-filter.test.ts`
holds both paths to css-select, over generated documents and selectors
and over a name first asked after the names above an element were worked
out. **A bucket is anything every element a rule matches has**
(`compoundKey`): the subject's id, a class, its type, else the first
attribute it tests (lower-cased, and never one in a namespace or any) or
`:root`, and the subject of an `:is()` or a `:where()` of one complex
selector; never anything inside `:not()`. Anything new that reads the
buckets reads `byAttr` and `rootRules` too — `names`, `_matchInto`,
`_shareable` — or a rule filed there is never asked.

**A document in quirks mode matches an id and a class with no regard to
ASCII case** (HTML's "case-sensitivity of selectors"; `Cascade.quirks`,
`NameCase`). css-select is told so (`quirksMode`), and every table that keys
a rule by an id or a class files it folded and is asked folded: the index's
buckets and what shares no style (`RuleIndex.fold`, through `key`), the names
a rule asks of an ancestor (`_needsOf`, `_ownAsked`, and a drawing's
`note`), a `:has()`'s anchors (`ChangeAnchors`) and what a change of a class
or an id reaches (`MutationRules.folded`). **Anything new that keys a rule by
an id or a class folds both sides or neither**: folded on one side alone,
`.Foo` is no rule of `class="Foo"`. A page's own query folds as well, where
the realm's document is in quirks mode (`_quirksQueries`): finding the
document a scope is in is a walk up, and a query is asked thousands of times
a load.

**CSS's white space is five characters, and JavaScript's many more.** A
selector, `selectorText` and a page's query trim and collapse `[ \t\n\r\f]`
alone (`trimSelector`, `QUERY_TYPES`): `trim()` and `\s` take a vertical
tab, after which `foo` is no selector (WPT's inclusive-ranges), and a
no-break space, which is part of a name. **Anything new that trims or splits
CSS text for what it means says which white space it means.** A byte order
mark a host left at a sheet's start is a space to the parser
(`parseStylesheet`), as CSS's decode would have taken it off.

**A rule says where it was written, and the parser is what keeps that
true.** `StyleRule.at` is the offset of its selector in the text the sheet
was parsed from, comments and all, for a developer's tools
(`MatchedRule.source`, `HtmlHandle.styleSheets`). Comments are cut before the
walk (`withoutComments`, whose `cuts` are what `asWritten` puts back), and a
block is walked as a string of its own, so **anything new that walks a slice
of a sheet carries where the slice starts** (`origin`, `bodyAt`), or a rule
in it points somewhere near the top of its sheet with nothing failing. That
number is all a page with no tools pays: a line and a column are worked out
as they are asked for (`ruleSource`), and a declaration's place by the tools
when one is clicked. And `Stylesheet.source` is set as the document places a
sheet, never as it is parsed: a parse is kept by its text, so two elements
that read alike can take one in turn (`_parseSheet`), and a cascade kept
across a new element has the element put right where it is kept.

**What a sheet imports is parsed before the sheet** (`_placeImports`, over
`importHead`), because a layer's rank is where the document first names it
(CSS Cascade 5, 2.2): an import's `layer` where the `@import` stands, and the
layers the sheet it brings in names, are ahead of any the importing sheet
names after them, and only a parse of the imported sheet in that place can
rank those. The imported sheet is parsed inside its import's layer
(`parseStylesheet`'s `outer`), which a parse kept by its text is kept by as
well. **Anything new that parses a sheet a document places goes through
`_placeImports` first**, or its imports' layers rank after its own.

**A rule in an `@scope` is matched from its roots, and its text says
more than it matches** (`StyleRule.scope`, `compileRule`, CSS Cascade 6,
2.5). The parser writes its selector absolute, `:where(:scope)` before one
that names no `:scope` and for each `&`, so its specificity and its bucket
are what they were, and keeps the starts and limits beside it. Its matcher
finds each root, the element or one above it that its start matches inside
the scope around it, with the element not a limit nor under one, and
matches from the nearest, whose distance is the candidate's `proximity`,
weighed after specificity (`byCascade`). Two things are load-bearing.
**A `:scope` in such a rule is the root a matcher sets** (`SCOPE_ROOT`,
`:-rx-scope-root`), never css-select's, whose context is fixed at compile
and absolutizes every `:is()` it reaches: anything new that compiles a
rule's selector goes through `compileRule`. And **what reads a rule's text
for what a change, a hover or a focus reaches reads `scopeProbes`**, the
selector with each `:scope` its start and each limit as itself and as what
it holds: read as written, a class that made an element a root restyled
nothing under it.

**In a shadow tree the host is a root above the tree's top** (`SCOPE_HOST`,
`ScopeTrees`, csswg-drafts#9025): a start's `:host` matches it, read with
`readHost` as a `:host` rule's is, an implicit scope whose sheet the tree
holds at its top or adopted has it for its root, and a combinator climbs
from the top of the tree to it while it is the root, and no further. It is
no element of its tree, so a scoped rule its host can be the subject of —
its innermost root can be the host and its subject compound is `:scope`
alone or in an `:is()`, which is all a featureless host matches — is also
one of the tree's `:host` rules (`hostRooted`, `_addHostRooted`). Two
things are load-bearing. **Anything new a scope's matcher asks of the
element above another goes through its `parentOf`**, or a scope reaches
past the host into the page. And **an implicit scope's root is found by
the sheet's place among its tree's own** (`SheetSource.index`,
`bindShadows`' owners): the trees whose sheets read alike share one parse,
whose `source.element` is the first tree's, and read from there the second
tree's scope was rooted in the first's.

**The document is a root as well, and only a combinator reaches it**
(`SCOPE_DOC`): an implicit scope in a sheet the document adopted, or one
the application hands in, has the document for its root, and a sheet an
`@import` brought in has the parent of the element whose sheet imported
it (`SheetSource.owner`). The climbing adapter takes the document for an
element while it is the root, with no name and no attribute, so `:scope`
alone matches nothing and `> html` and `:scope .a` reach through it.
**Nothing but the scope's own matchers is handed the document**: a start,
a limit and a pseudo-class read an element's name and attributes, and the
root walk passes it over for all three.

**A registered custom property is the root's from the start.** What an
`@property` rule registers (CSS Properties and Values 1) is kept by the
cascade (`_registered`), and its initial values are a set of custom
properties the root inherits (`_registeredBase`), so a `var()` finds one
wherever nothing set it. One that does not inherit is set back to its
initial value under any set that holds it at another
(`_resetsUnder`, in `_customFor`). **Anything new that makes an element's
custom properties goes through `_customFor`**, or a property that does not
inherit leaks from the parent, and one that inherits loses its initial
value at the root. A page drew a gradient's stops from `--blob-core`,
registered at `0%` and set on few elements, and the rest drew none.

**And it holds its computed value, which only the element's font can say**
(`_computedCustom`, `computeRegistered`). The set `_customFor` makes is the
one the element's font is read against, with the values as written; once the
font and the line height are settled, an element that sets a registered
property of a syntax that computes has its set made again from the same
declarations (`DECLARED`) with each such value computed against its units,
kept by the set and by what its values read of those units. So **anything
new that reads an element's custom properties after its font reads
`style.custom` as the cascade leaves it then**, and anything new an initial
value or a set reads of the element joins the key in `_computedCustom`, or
two elements alike in their declarations share a value one of them computed.

**What an `attr()` reads never reaches a URL** (CSS Values 5, 8.7.2). The
value an `attr()` substitutes is tainted, and so is the whole of anything
a substitution made with one: a custom property (`CustomProps.taint`), a
`var()`, its fallback, an `if()` whose condition read one. Nothing is
passed down for it: `vars.ts` counts every tainted value read (`taints`),
and a substitution compares the count before and after. A property that
is no custom property's goes through `substituteIn`, which makes the
declaration invalid where a tainted range is or is in a `url()`, a
`src()`, or a string an `image()` or an `image-set()` takes as one
(`taintsUrl`). Three things are load-bearing. **A substitution reads a
custom property with `read`, never `get`**, which counts it; a `get`
leaves what it read untainted. **Anything new that takes a string as a
URL joins `URL_STRINGS`**, and a string alone is no image
(`backgroundImageOf`): read leniently as one, `background-image:
attr(data-token)` would have asked for the attribute's value. And
**anything new that substitutes a value for a property goes through
`substituteIn`**, not `substitute`, whose result is not checked.
An `attr()` that names no namespace reads only an attribute in none
(`attributeIn`): one `setAttributeNS` gave a namespace and no prefix is
kept under its bare name, its namespace in `ATTRIBUTE_SPACES`, and was
read as though it had none. **So a name set again in no namespace tells
the host so** (`attrSpace` with `''`, from `setAttributeNS`), or the
attribute keeps the namespace it was set in before.
An attribute whose value reads itself, through others or not, has no value,
and nor has any attribute it reads itself through (`attrCycles`, kept while
the outermost `attr()` is worked out): only an `attr()` outside the cycle
takes its fallback, where the cycle had failed only where it closed and come
to the fallback of the last `attr()` in it.

**A longhand goes back alone, whatever it shares a field with.** A
declaration with a `var()` goes back as `unset` before what it substitutes is
applied (`Cascade._apply`), in case that is no value, and
`inherit`, `initial`, `unset` and `revert` copy the property from another
style. So a longhand that keeps part of a field takes that part alone:
`MASK_LISTS`, `ANIMATION_LONGHANDS` and `TRANSITION_LONGHANDS` for their
lists, and `FIELD_PARTS` for the rest. Taken whole,
`border-bottom-left-radius: var(--x)` undid the `border-top-left-radius`
before it, so GitHub's search box had a square corner, and `column-count:
var(--missing)` left a box with a `column-width` no multicol container.
**Anything new that keeps two longhands in one field joins `FIELD_PARTS`**,
and `INHERIT_TARGETS` goes on naming the whole field, for what animates it.
`background-position-x` and `-y` had a `case` and neither, so `inherit` went
nowhere and no transition named them ran. And where a style keeps one value
twice — the first layer's position beside the list of every layer's — a
transition runs on one of them and writes the other from it
(`POSITION_MIRRORS`, `mirrorPositions`), or one change is two transitions and
two `transitionend`s.

**It goes back by the name it was declared under, through
`applyDeclaration`**, which reads a logical property and `all` as what they
stand for, and a name WebKit had as the one it has now. A lookup of its own in
tables of physical names reset none of them, so `margin-inline-start: 4px;
margin-inline-start: var(--missing)` kept its 4px. **Anything new that takes a
declaration back goes through `applyDeclaration` too.** The one value that
does not go back is `revert` (`REVERT`), which only a fallback can come to,
since `--x: revert` is about `--x`, and which has to find what the cascade
reached still there. Chrome hands the `var()` in an `all` to each longhand, so
`all: var(--x)` with `--x: 4px` sets every margin to 4px there; Firefox and
WebKit have it `unset`, as the value is no `all`'s, and so does this.

**A `revert-rule` rolls back to the candidates before its own in cascade
order, its rule left out** (`_revertedRule`, `customBefore`, CSS Cascade 6,
7.4), through the style `revert-layer` rolls back to is made with
(`_rolledBack`). Cascade order and not the sheet's: an `!important` one
finds a normal declaration written after it. **Anything that lists the
CSS-wide keywords lists `revert-rule` beside `revert-layer`**, or a
property that tests for a keyword before it parses takes it for a value.

**A name with a `case` and no table goes back nowhere.** A keyword and a
`var()` reach a logical name through `LOGICAL` and any other through
`INHERIT_TARGETS`, and a `case` only parses a value. `place-content` stayed
centred under `unset`, and `scroll-margin-inline-start` was a fixed side in
every flow that nothing took back. **Anything new with a `case` joins
`LOGICAL`, or `INHERIT_TARGETS` with every field the `case` sets.**

**And one step of it is written out, because Yoga's is silently wrong.**
Yoga 3.2.1 shares a line out in two passes where CSS Flexbox 9.7 goes round
until no limit stops an item, divides by a running sum (react/yoga#2006),
and weighs, floors and starts items as 9.7 does not. So the one line of a
box that does not wrap is shared out here (`resolveLine` in
`layout/flex.ts`) wherever an item has a minimum or a maximum, or the
factors come to less than 1, and Yoga is handed every item frozen at its
size; it still breaks lines, places items and aligns them. The rule that
keeps it cheap: **compare before asking.** A line's flex base sizes are
nearly always known here — a length, or the content's size the measure
function found — so 9.7 is sums of numbers, and Yoga is asked again only
where its answer differs. A page of Tailwind rows, most of them
`min-w-0`, lays out no line more often for it.

**A box of one line makes no call into Yoga at all, and comes to what Yoga
comes to, to the bit** (`LineNode`, `layout/flex-line.ts`). A flex box that
does not wrap, running from the start of a row or down a column, is a root
and leaves, and what Yoga did for it was arithmetic behind a bridge: a node
for each item, each style a call, two or three layouts, each answer read
back a number at a time. On a webmail page 99% of the flex boxes in a window
drag were one, and Wikipedia's, GitHub's, Apple's and Tailwind's are 94 to
100%, columns as much as rows, and probes as much as layouts. So
`layoutFlex` hands such a box `LineNode`s, which take Yoga's calls and give
Yoga's answers, and nothing else in `flex.ts` knows which it has. Four things
are load-bearing.

- **It is a port, and not CSS Flexbox.** `calculateLayoutImpl` cut down to a
  line of leaves, in Yoga's order, with its two passes, its float32s and its
  measurement cache, because every correction `layoutFlex` makes is to what
  Yoga answers, and a sum of flex factors that rounds to nothing comes to
  Yoga's digits or to none. Do not make it more correct: `resolveLine` is
  where that goes, and both kinds of box have to get it.
- **`test/html/flex-line.test.ts` holds it to Yoga with `Object.is`**: every
  place and size of generated boxes, every question put to a measure
  function, through the changes `layoutFlex` makes between layouts
  (`LINE_SEEDS`, `LINE_FROM`), and whole documents with `lineNodesOn(false)`
  (`DOCUMENT_SEEDS`, `DOCUMENT_FROM`). A release of core that moves Yoga
  fails it where Yoga moved: port what changed.
- **Anything new `layoutFlex` calls on a node of a box of one line joins
  `FlexNode` and `LineNode`**, a setter marking the node dirty where Yoga
  does: a value set where none was counts, even 0, since Yoga forgets what it
  kept. What only a box that wraps asks stays on `yogaRoot` and `yogaItems`.
- **Anything new told to Yoga that a line of leaves cannot be keeps its box
  out of `onOneLine`**: an aspect ratio, an overflow, a limit that is a
  percentage, a baseline it should see. `row-reverse`, `column-reverse`, `rtl`
  and anything that wraps are Yoga's, and are rare enough to stay so.

**An item Yoga set at its flex box's far side ends where the box does**
(`flushFar`). Yoga's lengths are float32s and the box's float64s, so the
last item of a `space-between` line in a box `width: 40.1px` ended at
40.099998474121094, a hair short of the box, which a page reads back.
Its near side is 0 to both, so only the far side is moved, and only an
item whose far side Yoga put there: **anything new that places an item
from Yoga's answer goes through `placeItems`**, or it ends short.

**Along such a line of a row, what Yoga is asked before the line settles
is its widths** (`Laid.sizing`): the measure answers a height from what
the item has rather than laying it out (`sizingHeight`), and once
`resolveLine` and `autoMinimums` are done, one pass with each item frozen
at the width it came to lays each out there, alone. Laid out at each width
Yoga tried — its flex basis, the row's whole width for an item `width:
100%`, then Yoga's answer, then the line's — a webmail page's three rows
one inside another laid its message list out some fifty times a layout.
That stands on **a single-line row's widths being no function of its
items' heights**: anything new that makes one so — a ratio handed to Yoga,
a basis read from a height the measure found — turns sizing off for its
row, or the widths come out of heights nobody measured.

**A long row that comes to the same at any width keeps its layout** (`Row`,
`keptRow`, from `ROW_FROM` items). Items that neither grow nor shrink, one
after another from a row's start, stand in the same places however wide it is,
so a new width gives Yoga nothing to work out: a webmail page's strip of 2,499
senders, `overflow: hidden` around the few that show, was a Yoga node an item
at every step of a window's edge, some 40% of a step's layout. Three things are
load-bearing. **Anything new that makes where an item stands depend on the
row's width joins `placesFromItsStart` or `sizedApartFromItsRow`**, and a case
in `FLAWS` (`test/html/flex.test.ts`), each of which is a way to, in a row that
has room to share out and in one that does not. **Anything new that changes an
item in place forgets the row** (`forgetSizes`, through `forgetMaxContent`):
that is all that says a length taken in place moved it, since it keeps its box
and its serial. And **an item a probe laid out is not kept** (`Row.serials`): a
box's narrowest is first asked for when it is squeezed, and lays out at no width
an item it cannot answer for.

**Three phases, three invalidation reasons, and the split is the component.**
Boxes depend on the DOM and the stylesheets; layout depends on the width;
paint depends on neither. So a resize skips the cascade and an expose skips
layout — which is only true because **no computed style depends on the
width** (percentages and `auto` survive into layout as unresolved `Len`s) and
**no box depends on the scroll** (layout writes absolute document
coordinates). Both are properties of the data shapes in `css/values.ts` and
`layout/boxes.ts`. Breaking either turns every resize into a full restyle,
silently and only on large documents. `@media` is the deliberate exception:
the widths at which some rule changes its mind are collected at parse time,
so a resize restyles only when it crossed one — and then only the elements
the rules it turned on or off match (`Cascade.crossed`), with the elements
under them whose parent's style came out other than it was
(`KeptStyles.follow`): Wikipedia's 1120px breakpoint turns 55 rules over
that match 27 of its 4,386 elements. A query on the height or the aspect
ratio is a breakpoint too: its answer is in the band (`mediaBand`), and
`crossed` is handed both heights. That stands on **a child's computed
style being a function of the rules that match it and its parent's
style**: anything new that makes a style read more — a sibling's style, an
ancestor's past the parent — has to say so to `follow`, or a crossing keeps
a style that changed. And `crossed` answers null, a whole restyle, for
what is under a media query outside the rule indexes — a `@keyframes`, a
rule in a tree's edge lists (`_outsideIndexes`) — where that query's answer
turns between the two widths: GitHub keeps its `@keyframes` under
`prefers-reduced-motion`, which no resize turns, and every breakpoint a
drag crossed styled the whole page again. A shadow tree's own rules, and a
`:host()` rule with more after it, are in the indexes under their tree, and
the walk goes into every tree, so **anything new that a shadow tree's sheet
holds outside the indexes notes its media with `_outsideIndexes`**: MDN's
custom elements made every crossing a style of the whole page. The viewport
units are the other exception, handled the same way: a `vw` or a `vh` is a
number once computed, so the cascade notes as a length is resolved which
sides a style holds (`_viewportRead`, by the style, since a style is
shared), and a move of that side styles again those elements, with
`follow` (`viewportReaders`), and the root box, whose style is no
element's. They are restyled in place where that is all they need, as a
hover is (`_restyleInPlace`, up to an eighth of the document), and the
boxes are kept: a change only of ink, or of what nothing draws — under
`display: none` before and after, which `_restyleInPlace` takes whatever
the change is, since no box shows it. Node's API pages hold a hidden picker
`max-width: 75vw`, and every step of a drag built the whole document's
boxes for it. And since a layout follows, a change of a block's lengths
alone is taken in place too (`lengths`, `lengthChange`): its width and its
limits, its margins, paddings, offsets and gaps, on a block or a flex or
grid box that is not replaced, an element's or a `::before`'s or an
`::after`'s — Apple's product pages draw a stripe `width: 100vw` from one,
and every step of a drag built all the page for it — and its text's size, its lines' height and
its indent (`FONT_FIELDS`), on such a box, on an inline box in one, on a
`::before` or an `::after`, and on the anonymous boxes that inherit them,
since `collect` sets a paragraph's runs from each box's style as the block
is laid out; never a sizing keyword, nor a font where a `::first-line` is
styled from it as the boxes are built. The box takes the new style, and
what its layouts keep of its sizes for its life is forgotten for it and
every box it is in (`forgetSizes`), so the layout after measures them
again: MDN's, Python's, GitHub's, Next.js's and the Guardian's builds at
every step of a drag were each a length in `vw`, and Bootstrap's were its
headings' fluid type, `calc(1.3rem + .6vw)`. **A box that takes a new
font has its sizes forgotten too, whoever's style it is** — an anonymous
box around a flex row's text kept the max-content it was measured at, and
the row came out at the old size's widths. **And a root whose font is
such a length moves every `rem` and `rlh` with it**: the cascade notes
what of the root's font each style reads (`ROOT_READS`, as a style's
sides), and an element's pseudo-elements' and container queries' by the
element (`_pseudoRoot`, `_queryRoot`), and a resize that moves the root's
font in place styles them again (`rootReaders`) — under a `<body>` with a
size of its own, `follow` reached none. Anything new that takes the root's
font in place does the same; a build that finds it moved keeps no style
(`_rootMoved`).
**Anything new a box's layouts keep for its life that a length decides is
forgotten in `forgetSizes`**, or a drag lays the box out at the lengths it
had; `test/html/viewport.test.ts` holds the resize to a build of the whole
document over generated documents. Readers too many for a restyle in place
are followed down from (`_restyleInPlace`'s `from`), as a change to the
tree is. **Anything new that resolves a viewport unit outside a style's
computation goes through `_queryViewportRead`**, as a container query's
length does, which styles every element again: what reads it is no style
the build can find. The viewport
is the box that scrolls the element, whose height core's layout pass
decides _after_ the element was measured — so a document that reads it (a
`vh`, the root's percentage height, a box against the initial containing
block; `LayoutResult.readsViewportHeight`) finds the move at paint and asks
to be measured again, which costs a frame per resize and only for those.
**It asks whatever else moved with the viewport**: every size core was told
came from a layout under the old one, a width core asked about as much as
any. A quirks-mode frame's root fills its viewport, which is the window's
until the frame's pane has a height, and core's last question before the
paint was at a pixel's width: asked only where nothing but the viewport
moved, the frame's view stayed as tall as the window, and scrolled.

**A container query is the third exception, and it is answered after the
layout.** A container's size is layout's, so the cascade answers an
`@container` query, and a `cqw` or its kin, for the content box the last
layout gave the container (`Cascade._sizeOf`), and notes for each element
which container each read and what it came to (`_containerReads`). Every
layout then hands the containers' boxes back
(`HtmlViewNode._containersMoved`), and the subtrees of the elements whose
answers moved are built again and laid out again, at most
`CONTAINER_PASSES` times, and more only while each pass's answers move
strictly inside the elements the pass before answered for (`insideOf`): a
chain of containers nested deeper than four does, a level a pass, and ends
at its bottom, at most `DESCENDING_PASSES` past the four, and a cycle, which
answers again for what it answered for or for what is around it, stops at
four. Four things are load-bearing. **A read is noted
only where the selector matched**, so a query is a cost of the elements it
styles and not of its bucket. **An element a container rule reaches, or
whose style holds a container unit, shares no style** (`UNSHAREABLE`'s
buckets, `_containerUnitRead`): a sharing key is the element's ancestors'
and attributes, and two elements alike in all of them can be in containers
of other sizes. **The containers are measured from boxes taken as the tree
was built** (`BoxTree.containers`), or as a read first asks of a tree built
before one did, down what a dragged width set aside from the root's walk
(`asideOf`). And **a read asks the boxes, and keeps nothing**
(`laidOutSize`, and `laidOutScroll` for a scroll state): a layout hears of
a container only where a style has read it, and a restyle in place, which
no layout follows, may be the first to, or the first since a build forgot
who had. Read from what the last layout was told, a colour under a query
came out as though the container had no size, or the size before the one
it has, until something laid the document out. The boxes are the last
layout's that asked no question (`_sizedTree`), since a build's are laid
out by nothing yet and a question's are no container's, and nothing in
this costs a document anything until a query or a unit is read. Anything
new that makes a style read a container's size goes through `_sizeOf` and
`_containerReads`, or a layout that moves the container leaves the style as
it was. A query's container units are its container's — the nearest size
container above it, since a query's lengths are the container's
(`_queryUnit`) — noted for the element under a key per container and axis
(`_queryUnitKey`), and a query asked again after a layout reads them at the
sizes that layout gave, as every read does. **One element reads one query twice where it
is a container**: its `::after` finds the element, and the element what is
above it, so a pseudo-element's read is noted under a key of its own
(`_readKey`), or the second read takes the first's place and no layout moves
the element's answer. **And a query reads past the parent**, which `follow`
stands on it not doing: an element that comes to be a container, or stops, or
goes by another name or turns inline, changes what a query under it finds
whatever its parent's style came to, so everything under it is styled again
(`sameContainer`, `_newContainers`). Anything new a query finds a container by
joins `sameContainer`.

**A page's read of a style answers for an animation it sought around the
element** (`_settleSoughtAround`). A seek, and a script's animation, is
worked out at once for the element itself (`_styledNow`), and the frame it
asks for comes later; a query of a container around the element reads the
container's laid-out size and its custom properties, so a container sought
since its last style whose style now lays out otherwise, or holds other
custom properties, is styled and laid out again before the read.
So is the element itself where the page sought one of its own animations
or transitions (`sought`, which a transition's seek sets too), since what a
read takes from its box — an inset, a size — is where layout put it: a CSS
animation of `left` sought half way read the left before the seek. A
script's animation of the element is not laid out so, which a frame does,
or every read of it would be a layout.
**Anything new a page reads of an element's style asks it first**, as
`computedStyle` and `customProperty` do, or a query under a container whose
animation the page moved answers for where the animation was.

**Form controls are real widgets, mounted beside the element.** `<Flow>`'s
escape hatch, and the same reason: a drawn control takes no focus, says
nothing to an assistive technology, blinks no caret and opens no menu. The
cost is that the box in the flow has to be the size the widget will be
_before the widget exists_, which is why `controls.ts` measures against the
same font metrics and the same palette tokens (`fontFamily`, `fontSize`,
`paddingY`, `borderWidth`, `radius`) core's own widgets read — the UA sheet
sets a control's text in the palette's face and size, not its parent's, as
Chrome sets it in a system font, and the widget is handed the element's
computed face and size, the page's where it set its own (`font: inherit`).
`<textinput>` and `<textarea>` are elements rather than components and draw
no frame of their own, so the component supplies one from those tokens — a
form in a document and a form in the window around it have to be the same
height.
**A control runs along its own lines**: a field, a button or a range in a
vertical writing mode of its own is measured as a horizontal one and its box
turned (`Builder._replaced`), so it is as tall as the horizontal one is wide,
and the UA sheet sizes a `<meter>` and a `<progress>` by `inline-size` and
`block-size`. One a vertical flow's frame holds is not turned again: the
frame's turn is what makes it tall.
Two things are not widgets
of the palette's: a `<button>`, whose content is the document's and which is
drawn like any box (its press reported through `onControlChange`), and a
field the page styled — a border, a background, or `appearance: none`
(`styledField`) — whose box the document draws, the widget mounted bare in
its content box. A design system restyles every control it has, and a
palette frame inside the page's drew two boxes where it designed one.
And a widget is the palette's only in the palette's colour scheme: one
whose element is in the other (`ControlRect.colorScheme`) is drawn in
Chrome's control colours for that scheme, under a `ThemeProvider` of
them (`BROWSER_CONTROLS`), in the palette's shape. A browser host draws
a page that names no scheme light, so in a dark application Hacker
News's comment box was a dark well on a light page. **Anything new a
widget draws in reads its colours from the theme in force, or from
`fieldChrome`'s scheme**, never from `look` directly, and the UA sheet's
control rules name system colours rather than the look's values, so a
control the page styles builds on its scheme's colours as well.
**A control `field-sizing: content` sizes is measured from what it holds**
(`sizedByContent`, CSS Basic UI 4, 5.1): a field's value or its placeholder,
a text area's lines, the option a drop-down shows. What is typed lives in
`FormState` and changes no box, so the box takes the new size in place
(`HtmlViewNode.fieldChanged`, as an image takes its image's) and the document
is laid out again. Two things are load-bearing. **Anything new that sets a
field's text calls `answersMoved` after it**, which is what tells
`fieldChanged`, or a field sized by its content keeps the size of what it
held. And **a text area's height is its lines at the width the layout gave
it**, which no build knows: built, it is as tall as its lines wrapped
nowhere, and after a layout `_fieldsWrapped` wraps them at the width it came
to and lays the document out once more where that moved it.

**A widget shows the cursor its element computes to** (`ControlRect.cursor`).
Core shows the deepest node's cursor, and every widget names its own, the
pointer or the I-beam, so what a control computed and what it showed came
apart: a page's `cursor: not-allowed` on a field showed its I-beam. The
element's is handed to each widget and to the box around it, which is what
shows over a disabled one, whose widget names none, and a file input's
button is handed its `::file-selector-button`'s. **Anything new mounted for
a control is handed it.** Where a core component takes no style for it,
`<Radio>`, and on macOS the box inside a native `<Button>` and `<Select>`,
what core needs is written down rather than covered over.

**The pointer over a widget is over its element** (`pointerBeside`). Core
tells the `<htmlview>` the pointer left it as it goes onto a widget or a
frame's mount, and hands it none of their moves, so the root's move capture
hovers the element whose widget or mount it is, and the `<htmlview>`'s own
leave clears nothing: the root's does (`pointerLeft`). A leave with no move
after it is content that moved under a still pointer, and holds the hover as
a scroll does. **Anything new mounted beside the document that takes the
pointer is found from the root's capture** — `controlOf`, `elementOf`, or
what the document draws at the point — or `input:hover`, and the card around
the field, go off over it.

**A field's selection is its widget's, and `FormState` holds it only
between widgets.** A script's `setSelectionRange()` selects in the
`<textinput>` mounted for the field, through core's selection API, which is
read at run time (`selectingField`). The getters read the widget, so they
answer where the user left the caret. A selection set while no widget is
mounted, and the one a widget had as it went (`WidgetBoxes`' `leaving` and
`came`), is kept for the next widget. **Anything new that sets a field's
selection goes through `Forms.setSelection`.** It keeps the selection for a
widget not mounted yet, and it notes it as `seen`, so the user's next key
is not told as `select` for the script's selection.

**A focusable area is the host's to say, rendered and not inert** (the
`focusable` op, HTML 6.6.2): the markup's answer (`focusableElement`) is
asked of an element with a box, which a `hidden` one and what a closed
dialog holds have none of, and the op says whether Tab reaches it too, since
a dialog's focus delegate takes only that. The realm's `focusDelegate` is the
one algorithm a host that delegates its focus and a dialog are asked by, and
`autofocusDelegate` what a popover is: **anything new that picks what takes
the focus in an element goes through them**, never a selector of what might
be focusable, which took a hidden `autofocus` textarea and a button in a
closed dialog. What the host focuses itself, a press (`pressLanded`) and a
label's activation (`activateLabel`), asks the view's `focusDelegate`, the
host's twin of the realm's (`focusDelegateOf`), since a declarative shadow
root delegates its focus with no script to ask: **a change to what one
picks goes in the other**. A host that delegates its focus is never the
focus of a press itself, whatever its own `tabindex`: what in it has the
focus keeps it, and else its delegate takes it. A script's `focus()` of an
element in no document does nothing, and leaves the focus where it was;
nor does one of an element that is not being rendered (`_renderedForFocus`),
which a `focus()` had put the focus on, owed, to wait for a widget that
never came. What has no box is
rendered where it is relevant canvas fallback content — under a canvas
that has one, in the flat tree, with `display: none` between counting only
where the canvas's document runs no scripts and the canvas shows its
fallback — where it is an `<area>`, and where the outermost `<svg>` around
it has one, a drawing's element and the HTML in its `<foreignObject>`
among them. **Anything new that has the focus taken by what has no box of
the document's says so there.**

**A focus told is owed until something takes it** (`Forms.owe`,
`settleFocus`). A control has no widget until a render after it is laid out,
and a script's `focus()` is told at once, as HTML has it (`told`), so the
page goes by what it heard from there. It was asked of `<Html>` once more,
16 ms later, and let go of with nothing told: on a page still loading,
Monaco's textarea had no widget by then one load in five, and Monaco, told
it had the focus, asked for nothing when it was pressed, so a click on it
did nothing. The render that mounts a widget or a stop hands the focus on,
and `activeElement` answers for it until then. **Wait for what takes it, as
for a layout, and never for a count of turns.** Anything that moves the focus
before then goes through `Forms.focused` or `letGo`, which take the debt
back, and a press on the document does, as it lands (`pressLanded`). A
dialog with nothing in it to focus takes the focus itself the same way
(HTML 4.11.4.2): owed, with no widget or stop ever to take it, until
something else does or it closes, which lets it go (`closeDialog`). And one
whose element stops being a focusable area before anything took it — a host
its own `:focus` makes `display: none` — is the rendering update's fixup's
(`_waitingFocus`), as a stop's is, and the paint that finds it so wakes a
frame for it.

**The cascade has a focus before the page hears of it** (`Forms.focused`):
the document's `:focus` and `:focus-visible` are set before `focusin` and
`focus` are told, so a listener that reads its element's computed style
finds the ring, as WPT's focus-visible tests read it. Told first, the
listener read the style of before the focus. **Anything new that tells a
page of a focus sets the document's first**, and a blur clears it first
(`letGo`), or a `blur` listener reads the style of the focus it lost.

**And the keys are held while it is owed** (`stops.hold`, `keyHolder`). With
no focused node core sends a key to the window, past `<Html>`'s root, so a
key typed in that gap reached no page: `dialog-closedby-corner-cases.html`
heard the release of an Escape whose press it never had, and waited for good.
So core's focus goes to a box that stands in for the element as the focus is
told, in the op and not in a render: nothing races it, whatever the machine is
doing. A key then comes through the root, is told at the owed element
(`keyedAt`, through `elementOf`) and does what it does on a stop. The box is
of no size, so taking the focus damages nothing, and in a box of no size that
scrolls, since core scrolls what it focuses into view through the nearest
scroll container around it and the document's would be taken to the top. The
box that scrolls has `opacity: 0`: to core's promotion a scroll container
paints something whatever its size, and at the window's corner one of no size
was over every layer that reached the corner, so with a page's scripts on no
slide of a deck went on a layer. **Anything new `<Html>` mounts beside the
document that draws nothing says so** — no size is not enough. The
root will not do: core rings what a script focuses, round the whole document,
and repaints it. **Anything new that leaves core's focus nowhere while the
page has been told something has it calls `hold`.** Text typed before a field's
widget is there is heard and not typed, which nothing has yet asked for. So
does a script's `blur()` (the handle's `blur`): the focus goes to the viewport,
and a key to the body, where core let its focus go to no node and an Escape
after a `blur()` closed no dialog.

**Tab goes by the stops as the document stands** (`stopsNow`). What is
reported reaches React a layout and a render later, and a Tab straight after a
page's script changed the document found none, and went nowhere. Anything new
that steps through the stops from a key asks `stopsNow` and not the state.

**Tab's order is not the document's: it is the scopes'** (`tabOrder`, HTML
6.6.3). A document, each shadow host, each `<slot>` of a shadow tree and a
popover shown with an invoker are focus navigation scopes. In each, what has a
positive `tabindex` goes first, by its value, then the rest in the flat tree's
order; an owner stands among its parent scope's items by its own `tabindex`, a
host or a slot with none at 0, and what it holds follows straight after it. A
popover goes straight after its invoker and what that holds, wherever it is in
the document. What a host with a negative `tabindex` holds, and a host that
delegates its focus, are in the order and passed over. The stops stay in the
document's order, which the binary search for a place that is no stop stands
on, and `stepFrom` reorders them as it is asked; so **anything new that walks
the stops for Tab goes through `stepFrom`**, or a menu's items are reached where
the menu is in the markup and not after its button, and a slot's `tabindex=1`
is read as nothing. A positive `tabindex` orders only within the document:
running off its end, the window's order, which reads it as 0, goes on. A
document with no positive `tabindex` and no scope but its own takes the stops
as they are, with no sort (`scoped`).

**`:focus` holds of the hosts of the tree the focus is in** (`matchesFocus`,
CSS Scoping 1): the focused element, and each shadow host whose shadow tree
holds it, up through hosts alone, so a light child slotted into a host gives
the host nothing. `:focus-visible` is the element's alone. The cascade's
`:focus`, a page's `matches(':focus')` and the sharing key all ask
`matchesFocus`, and a restyle reaches the hosts through the focus's flat
chain (`within`), which holds them. **Anything new that answers `:focus`
asks `matchesFocus`**, never `=== focused`.

**A focused element a script takes out loses the focus in the same task**
(HTML's focus fixup steps), put back or not, and no event is told of it. `<Html>`
lets its widget go only at its next render, so the host notes the element as it
goes (`_focusFixedUp`, from `_childList`), which `activeElement` and the page's
`:focus` and `:focus-within` pass over, and the view lets the cascade's focus go
as the change is told (`_focusTakenOut`, from `touchDocument`), where a page
that read `getComputedStyle` straight after found the old chain still
`:focus-within`. A move (`isMove`) keeps the focus. **Anything new that answers
what has the focus from the page's side asks `focusedNow`** in the host, or a
taken-out element answers as focused until the next render.

**Which frame has the focus is the tree's, not a view's** (`DomShared.focused`).
Each `<Html>` knows only what it focused itself, so the document the focus is in
is kept where every realm of the page reads it: set by a script's `focus()` (a
frame's element hands it to the frame's document), by a `blur()` of what held
it, and by a user's `focusin` told through `dispatch`. A document's
`activeElement` is the frame on the way down to it, however deep, and
`hasFocus()` holds of it and of what is around it (`_frameToFocus`). As it moves
to another document, what has the focus in the one it leaves lets it go
(`_blurOther`), that document's window hears `blur` and the new one's `focus`,
before the element that takes it hears its own: Chrome's order, in whichever
realm runs each window (`DomShared.runs`, `__windowFocus`). A window's `focus()`
is the same move with `restore` (`focusWindowOf`): the document the focus leaves
keeps what it had focused, which hears `blur` before its window, and the one it
comes to tells its own focused element `focus` after its window, but for an
ancestor the focus goes down from, which lets its element go. A frame's window of
the page's realm, and one of another origin, have a `focus()` of their own
(`focusDocument`), not the page's. A popup's windows share the tree, so the
focused document is also which window has the focus: one a page opens takes it
as its first document comes in (`windowCame`), and one that closes gives it back
to its opener, where it was there last (`windowGoes`, `DomShared.lastIn`). A
`window.focus()` takes nothing from another top-level window: it only says where
its own window's focus will be. A press the page lets go on takes the focus to
the document it is in, whatever it lands on, a microtask after it is told, once
core's own focus has moved for it (`dispatch`): a press beside a frame's editor
takes the focus out of the frame. **Anything new that moves the focus between
documents goes through `focusCameTo`.** A key goes where that says, whatever
view core's focus is in: a script's `iframe.focus()` takes core's focus no
further than the page's view, and a frame's modal dialog takes it into the
frame's view and keeps it there as the focus moves on to a sibling. So a key
a view hears while the focused document is another of its page's is
dispatched in the realm that runs that document, at what it has focused, else
its body, and the document whose view heard it hears nothing (`_keyedFrame`).
Esc is a close request in the focused document's window so, where it was the
window of whichever view held core's focus.

**A radio button group is one stop for Tab** (`radiosPassed`, HTML
4.10.5.1.18): its checked button where that is a focusable area, else its
first in tree order, whichever way Tab goes, as Chromium and Gecko have it.
A group is its buttons of one name in one form, or in no form in one tree,
as `radioGroup` has it, and checkedness is the `checked` attribute where the
document draws it, as `:checked` reads it. So **anything new that keeps a
radio's checkedness anywhere else tells `radiosPassed`**, or Tab stops at a
button the user left unchecked. **The arrow keys step through the whole
group** (`radioKey` in the root's capture phase, `radioStep`): each radio is a
one-member core `RadioGroup`, whose own arrows would check the radio they are
on, so the root takes the key, after the page's `keydown`, and stops it. And
a radio whose group changes under it — its `name`, its `form`, a `type` that
makes it a radio — unchecks the others of its new group where it is checked
(`_radioRegrouped`), as setting `checked` does.

**A press on what has the focus leaves it there** (`pressLanded`, from
`defaultMouseDown`). Core's press goes to the nearest node that takes the
focus, and all the document draws has the root for that, after the page's
`mousedown` since 2.56.3. So a `button.focus()` in the handler lasted until
the handler returned. A browser keeps the focus where the nearest focusable
area around the press has it. The blur is told a microtask later, so one put
right here is one the page never hears. **And the nearest focusable area
around a press takes the focus where it does not have it**, as `mousedown`'s
default action gives it in every engine: a stop takes no press, and is
mounted for a few areas alone, so a click on a `tabindex` element focused
nothing, and WPT's focus-visible tests waited for a `focus` that never came.
**But not a link or a button with no `tabindex` of its own**
(`pressFocuses`): WebKit focuses neither on a press, and Chrome and Firefox
by the platform, so a press there leaves the focus nowhere, as it always
did, and `script-host.test.ts` holds it there. A press lights no ring, but on what
takes the keys typed in it, and a press that moves no focus keeps the ring as
it was. **A script's focus is ringed unless the last focus the user moved was
a press's on what takes the focus** (`pressFocused`, `pressedNothing`): a
press on the page's text focuses nothing, and one after it is ringed, as all
three engines ring it. A key typed while something has the focus rings it
(Selectors 4, 9.4). A palette widget that keeps its focus to itself, a
`<Button>` or a `<meter>`, is pressed and told of nothing here.

**An option's `selected` attribute is its selectedness, and its default is
kept aside** (`SELECTED_DEFAULTS`, `SELECTED_DIRTY`, `setSelectedness`,
HTML 4.10.10), as a box's dirty checkedness is. `:checked`, the widget and
the entry list read the attribute, so it holds what is selected; once
anything but the option's own content attribute decided that — a script's
`selected`, a select's `value` or `selectedIndex`, the user, another option of
a drop-down chosen — the content attribute a page set is kept apart, and the
host's `attr` and `attrs` answer it. **Anything new that changes which
options are selected goes through `setSelectedness`**, which keeps the
defaults, deselects the rest of a drop-down and returns the change records to
tell; written to `attribs.selected` directly, a page's `getAttribute` reads
the choice and a reset leaves it. The realm asks the host what is selected
(`selectedness`), never `hasAttribute('selected')`.

**A `<selectedcontent>` is a copy the host and the parser make by one rule**
(`selectedcontent.ts`, HTML 4.10.17). The parser updates a select's as it
inserts an option or a selectedcontent and as an option leaves the stack of
open elements (`_optionParsed`, the adoption agency's `removeOpen` as much as
an end tag), and says what it replaced (`takeReplaced`, which a host asks
before `takeMade`), so a page's observers hear it among the nodes it made.
The host updates them as a script sets a select's `value` or `selectedIndex`,
an option's `selected`, a reset, and what resets selectedness (`size`,
`multiple`, `disabled`); a tree change updates them only where it brought a
selectedcontent or moved which option is selected (`selectionMoved`), and a
removal waits for the page's next op (`_selectedPending`), which stands in
for HTML's microtask. **Anything new that changes which option is selected
updates them through `_selectedUpdate` or `_selectedChanged`**, or the button
of a customizable select shows the option before. None of it runs before a
`<selectedcontent>` is made in the process (`anySelectedContent`).

**A pseudo-class that is a function and a name both is two to css-select**
(`HEADING_PSEUDOS`, `headingBare`). css-select checks a function's arity
against whether the selector gave it an argument, so no one function takes
`:heading` and `:heading(2)`: `compileHoisted` writes a bare `:heading` as
`:-rx-heading` before anything compiles it. **Anything new that is both goes
the same way**, and anything that compiles a selector goes through
`compileHoisted`, or a bare one is an unknown pseudo-class and drops its rule.
A heading's level reads `headingoffset` and `headingreset` up its parents and
through a shadow root to its host, never through a slot (`headingLevel`), so
`:heading()` reaches what is in the element that changed, as `:lang()` does.

**A control's state has one answer, which a rule and a page both ask for**
(`CONTROL_PSEUDOS`, `control-state.ts`, over `form.ts`). `:valid`, `:invalid`,
`:user-valid`, `:user-invalid`, `:in-range`, `:out-of-range`,
`:placeholder-shown`, `:indeterminate`, `:default`, `:read-write`,
`:read-only`, `:dir()` and `:state()` were refused by css-select, which
dropped the rule with no error: Tailwind's `invalid:` was nothing. Its own
`:disabled` and `:enabled` read a control's attribute and no fieldset around
it. What they read is by element at `form.ts`'s module scope, typed text
included: a cascade has no `FormState`. `test/html/control-states.ts` is
Chromium's own answers over a document of 272 elements, which the cascade and
a page's `matches()` are each held to; `scripts/conformance/control-states.ts`
regenerates it, so do not write it by hand, and settle what a
new case answers in Chromium, since Gecko and WebKit differ in several, and
those are decisions (`docs/components/html.md`). `:blank` and `:local-link`
stay out: all three browsers refuse them, so a rule naming one is dropped
there too. Seven things are load-bearing.

- **css-select takes its alias before a function of the same name**, so a
  pseudo-class it has one for is taken over by a string naming a function of
  ours, as `:read-only` and `:read-write` are.
- **What no key says goes through `controlsReached`.** A form's and a
  fieldset's answers are read from what they hold, a radio's from its group
  and a submit button's from the buttons before it, and a key reaches the
  element it changed alone. Two of those meet in a fieldset, which answers
  for a radio in it wherever its group changed (`togetherIn`). So each
  change is widened, in `_changeScope`, to
  a change of `-rx-form` on the elements it can reach, only where a rule reads
  one (`readsControls`). **Anything new one of these reads of another element
  joins `controlsReached`**; `in a document of form controls` in
  `test/html/refresh.test.ts` finds what is missed, and `CONTROL_SEEDS` and
  `CONTROL_FROM` sweep more of it. Only what answers from what it holds is
  told: a `<div>` a control is put in is not, and a mail page's list, told so
  for each page of rows, restyled every row it held. `:dir()` reads
  `-rx-form` for a field with `dir=auto`, and like `:lang()` it reaches, below
  what it is told of, what its rule can style (`subject ?? stable`) and not
  all that is there.
- **A keystroke tells only what it turned** (`controlAnswers`,
  `answersMoved`): a refresh per keystroke would run the cascade and lay the
  document out for nothing. **Anything new a rule reads of what a field holds
  joins `controlAnswers`**, or typing leaves it as it was.
- **Anything new that sets a control's state tells `controlChange`**, as
  `setCustomValidity()` and `indeterminate` do, or a `:has()` keeps what it
  answered.
- **`UNSHAREABLE` names every one of them**: two forms alike in every
  attribute, a field in one typed in, come to different answers no sharing
  key says. A field does not show it, since the UA sheet's rules keep an
  `<input>` to its own style. Anything new that reads what is in no attribute
  joins it. **But for `:disabled` and `:enabled`, which the UA sheet reads**:
  what they read that no ancestor's attribute says is in the key
  (`_styleToShare`), whether a legend is its fieldset's first and whether a
  custom element takes part in forms. Named in `UNSHAREABLE`, every `<input>`
  and `<textarea>` was matched for itself, 2.5 ms more of a whole restyle of
  a page of 600 controls. Anything new they read joins the key.
- **A fieldset's first legend is told apart** (`legendMovedIn`, in
  `derivedChanges`): a legend put in or taken out of a disabled fieldset is
  told as a change of its `disabled`, which reaches all it holds
  (`PSEUDO_INHERITED`). Not through `controlsReached`, which only a document
  whose rules read `-rx-form` pays for: the UA sheet's `:disabled` would put
  every document among them, and `readsControls` has to stay off for one with
  no rule on a control's state.
- **A page's script is ahead of `treeGeneration`**, which moves at the flush,
  and `matches()` runs before it. So what is worked out of a tree's controls
  once (`controlIndex`) is kept by `controlsMoved` as well, which `_tell`
  moves. Anything new that keeps what it read of a tree for a page's query
  does the same.

**A widget is cut by what the document paints over its control.** A menu
opened over a form is painted over its fields, and a widget drawn whole
came out over the menu. `controlRectsOf` asks the layers painted after the
control (`layersOver`, which places a box in the flow where its layer, or
its context's own flow, is painted) what they fill with an opaque
background (`opaqueWithin`), takes the band off the widget that a box
across it from a side covers, and hides it with a clip of no area where
what covers it leaves no rectangle. Two things are load-bearing. **What is
translucent, or wholly inside the field, does not count**: a veil would
take every field under a dimmed page away, and an icon a page sets in a
field would take the field. And **anything new that can put a box over a
control without a layout reports the controls again**, as a restyle in
place that shows, hides, fades in or grounds a box does (`coverChange`),
a scroll that moves a fixed box does at paint (`_controlsShift`), and one
that moves a sticky box does through `_stickyMoved`. A report for a scroll
asks only the controls in the viewport (`near`), where a scroll can move a
box over one, and keeps the others' last answers while they have not moved
(`_covered`): asked of all of them, a page of three hundred fields in
cards under a fixed header paid a millisecond more at every frame of a
scroll.

**A last remembered size is the element's, and only the resize step takes
it** (`layout/remembered.ts`, CSS Sizing 4, 5.4). `contain-intrinsic-size:
auto` keeps a flag beside each length (`containIntrinsicAutoWidth`), and a
layout reads the length through `intrinsicContained`, which answers the size
the element remembers that way, logical by its writing mode against the
frames' turns, and only while `content-visibility` skips the box's contents:
under `contain: size` alone the length stands (WPT's `auto-012`). The size is
taken at the page's resize step (the `rememberSizes` op, before the observers),
or after a paint in a document whose scripts do not run, from a box laid out
with its contents, under `contain: size` too (`auto-011`), but never while
they are skipped, which would remember the placeholder. A document whose
scripts run takes nothing at a paint: one before its first animation frame
callbacks is too early (`auto-008`). Three things are load-bearing. **Anything new that reads
`containIntrinsicWidth` or `-Height` for a layout reads it through
`intrinsicContained`**, or a box skipped off screen collapses to its
placeholder. **A box whose style has no `auto` forgets as it is read**: Blink
drops it as the style comes to the box, which WPT's `auto-006` holds. And
**what is kept is a `WeakMap` beside a `Set` the step prunes** of elements
that left their document, which is all that keeps it from growing.

**What `content-visibility: hidden` holds has no boxes.** The builder makes
none of it where size containment applies to the box (`containmentApplies`,
which paint asks too), so it takes no press, no focus, no widget and no
part in the text, as CSS Containment 2, 4.1 says skipped content must not.
`hidden="until-found"` is it (HTML 15.3.1), not `display: none`, which a
page's own `display` won: a mega menu that keeps its closed panels so drew
every panel at once.

**What runs in it goes on, held** (`inSkipped`): it is in the document and
displayed, so a pass that styles every element cancels no animation or
transition of an element it holds, as it would under `display: none`, a
frame passes over it (`_skipLifted`), and a read styles it, which starts
what it made at once (`startPendingOf`), since no paint will.
`content-visibility: auto` skipping a section off screen had cancelled
every animation in it. **Anything new that ends what an element with no
style in the tree runs asks `inSkipped` first.**

**`content-visibility: auto` keeps an anchor a box outside it is placed
by** (`anchorsFoundIn`, in `_relevantToUser`): each anchored box notes the
elements its last placement found anchors in, any option it tried among
them, and an element that holds one is relevant to the user while the box
is outside it, as Blink has it. Skipped as it scrolled away, the anchor
went, and the box with it. **Anything new that finds an anchor for a box
goes through `referencedAnchor` or calls `noteAnchorFound`**, or a section
holding that anchor is skipped from under it.

**But what a page measures in it is laid out for the read**, as a browser
lays skipped content out when a script asks (`_skippedBoxOf`): a tree of
its own (`buildSkipped`), of the hidden element with the skipping taken
off, at the size its box came to, moved to where that box is and hung from
its parent in no list of it, so that what reads up from a box — a
containing block, an offset parent, a transform — reads the document's.
Built only as a read asks and kept until the boxes move (`_geometry`), so a
page that reads nothing there pays nothing. Four things are load-bearing.
**What a page measures asks `_measuredBoxOf`**, never `_ownBoxOf`: a rect,
the offsets, a client box, a used style, a scroll container's state and
its scroll. **Nothing else does**: a hit test, the focus, `checkVisibility`,
the text and a widget find no box there, and no walk of the document's
reaches one. Nor does a scroll into view, which went by the read's rect and
scrolled the page to it: **what scrolls to an element asks `hiddenFromUser`
first** (CSSOM View 7.1), as `scrollIntoView`, and the fragment's scroll
through it, do. **A scroll of a scroller in it is kept as any is**
(`_scrollSkipped`, `_scrollOffsets`), which the tree's next layout
applies. And **`innerText` of what it skips is `''`**, not the text
content an element nothing renders answers.

**A replaced element it applies to draws its box and none of its picture**
(`paintContent`), as Blink, Gecko and WebKit leave an image, a drawing, a
canvas and a frame undrawn, and nothing is mounted over its box
(`skipsPicture`): a video's player, a frame's document, which goes on
running unseen.

**A size-contained grid is its tracks with nothing in them** (`emptyGrid`,
CSS Containment 2, 3.2), and not nothing: its explicit tracks and gaps
sized with no items, its `contain-intrinsic-size` in their place where it
gives one.
That height is the definite one its items are laid out in, its rows'
percentages of it, and its items still size the tracks they are in, as
Blink, Gecko and WebKit lay one out.
**Anything that sizes a size-contained box as though it held nothing reads a
grid's `GRID_TRACKS` `empty`**, as `intrinsicWidth` and `finishHeight` do.

**An input button the page styles is a `<button>`, not a widget.** One the
page gives a border, a ground or `appearance: none` (`styledControl`) is
built as a box with its label in it and drawn by the document, its press
and its keyboard activation a `<button>`'s (`pressableAt`, `activate`); one
it leaves alone is the palette's widget. **Anything that asks whether a box
is a button asks `isButton` or `isButtonBlock`**, which answer for both,
and a restyle that turns the styling on or off builds the box again
(`drawnControl` in `_restyleInPlace`): a black pill was the palette's
white framed button, half as wide again. A checkbox or a radio button at
`appearance: none` is the same, a box the document draws with its
`::before` and `::after`, ticked by a press and by Space: **anything that
asks whether a control is mounted or drawn asks `drawnControl`**.

**What styles a control is CSS UI 4's list, cascaded** (`stylesControl`):
an author's value left, after `revert` and `revert-layer` roll theirs back,
for a property `DISABLING` names, or `appearance: none`, or a drop-down's
`menulist-button`. Who set it counts, not what to, so a page that writes
back what it read takes the look off. Two things are load-bearing. **A name
that sets one of the listed properties joins `DISABLING`**, a shorthand or a
prefixed name among them, or a page that writes it keeps the palette's look.
And **anything that answers a page from a control's style reads
`styleAsRead`**, which has the web's border and ground where the palette's
are in the style: read as the palette's, every value a page wrote back was
a look no browser draws, and 480 of WPT's 802 tests of the list failed for
it. Only what is on the list reads the web's: a padding or a size written
back takes no look off, and read as the web's it moved the box. A list
box and a colour well have no palette's look at all (`drawnByDocument`).

**A `<select>`'s menu is the document's to hold.** Its widget is core's
`<Select>` given `open` and `onOpenChange` (`renderControl`), so a press
asks and `pickerChanged` answers, a script's `showPicker()` sets the same
state, and `:open` reads it (`isPickerOpen`), told as a change of
`-rx-picker-open`, which restyles in place. **Anything new that opens or
shuts a control's picker goes through `pickerChanged`**, or the menu and
`:open` come apart. A core before `open` hands both props to the trigger's
box, which is how `holdsOpen` tells, so they go on the `<Select>` itself
and never on a box around it.

**A range is core's `<Slider>` with its handlers taken** (`range.ts`). A
`<Slider>` puts what it is handed over its own, so nothing can be said beside
them, and HTML's range differs from an application's in every one: a press
that was cancelled, or is on the thumb, or is of another button, moves nothing,
a release tells `change` only where the value moved, and keys are Chrome's in
each writing mode. So the pointer's, the keys' and the focus's handlers are all
here, and `<Slider>` is the drawing, the accessible node and what an assistive
technology sets. It runs only across, so one that runs down is composed in
`range.ts` from the same tokens, and goes when core's can. Four things are
load-bearing. **What a range holds is `rangeValue`'s**, in `controlValue`, read
at each read since it moves with `min`, `max` and `step`, and what a read takes
from it stays taken, as a browser's does as the attribute changes: anything new
that sets it goes through `rangeValue`. **Anything new that changes what it
holds with no render calls `ranges.get(el)`**, as a script's `value` does,
since a value is no rect (`RangeLook.key` is what tells a report of a change to
its attributes, and a reset is a render). A range is in `CHECKABLE`, so no
`change` comes of a blur, and it is always `bare`, in its content box, the
document drawing the rest, with a `hitSlop` out to its border box, which is
where Chrome takes a press. And **what a page draws of one was read off
Chromium and not off its sheet** (`rangeLook`, `ownThickness`): a thumb has no
`appearance: inherit` to go by, which the first cut took from the sheet and which
left a range at `appearance: none` with no thumb, and a range at `appearance:
auto` draws no border or background of the page's (`themed` in `paint.ts`). Put
a page beside Chromium's before changing either.

**A date or a time input is a row of segments and a picker, and the form
holds its value** (`date-fields.ts`, `date-picker.ts`). The segments are a
pure model over `Intl`'s parts, asserted with no display; the widget draws
them, and drops the grid `<Calendar>` is (`src/internal/calendar/`) on a
`<popup>`, or a month grid or columns of times. What the page reads is
`FormState`'s, whole or empty: a part of a value is the widget's alone, and
every change of the whole is an `input` and a `change` at once, a year typed
a digit at a time at each digit, as Chrome tells it. Four things are
load-bearing. **It is no text field** (`isTextField`, `isDateField`): no
selection a script reads, and no `change` held for a blur. **Anything new
that sets its value outside the widget calls its redraw** (`ctx.ranges`, a
range's way in), as a script's `value` and a reset do, or the segments show
what they held. **The popup never takes the focus**, so nothing in a sheet
may be focusable: a scroll pane is by default, a press on it took the focus
from the field, and the field's blur took the picker up before the press was
a click — the time columns say `focusable: false`, and so does the calendar.
And **whether its picker is down is the document's** (`pickerChanged`), as a
`<select>`'s is, so `showPicker()` drops it, `:open` and `:closed` read it
(`hasPicker`), and a widget that goes takes it up.

**A `display: contents` element's `::before` and `::after` are items of the
flex or grid box around it**, as its children are. A pseudo-element is styled
from no more than its element's style, whose `display` says `contents`, so the
style says what is around it (`itemsThrough`, `holdsItems`), the shape Blink's
has, and a `-webkit-box` hands nothing on, as it blockifies nothing in a
browser. **Anything that looks for an element's generated box goes through
`generatedIn`**, never down the element's own box, which such an element does
not have: a read, `getAnimations()`, a lift and a frame's comparison each found
none, and a frame that moved one repainted nothing.

**An element whose `content` is one image is a replaced box of that image**
(`replacingImage`, CSS Content 3, 1), an `<img>` as much as a `<div>`, and
what it holds makes no boxes; a control, a frame and a drawing keep what they
are, as Blink's do. Its image is in `CONTENT_IMAGES`, as a generated one's
is, and is asked for and built again as it arrives through `contentImages`.
So **anything that finds what a replaced image box shows asks
`CONTENT_IMAGES` before the element's own source**, or an `<img>` replaced by
its content draws its `src`.

**`margin-trim` trims at the edges the flow already collapses at** (CSS
Box 4, 3.3; `marginTrimOf`, read from the style's passive record). A block
container that trims its start drops the collapsed top margin of each child
in flow until one its margins do not collapse through, and lets no margin
up through its top (`topOpen`); one that trims its end drops the margin left
hanging after its last child, puts the empty blocks after that child where
it ends, and is walked by `absorbChildren` as giving up every child's margin
that reaches its top through its bottom. A multicol container trims a
spanner's margin at either edge (`layoutRows`). **Anything new that collapses
margins at a container's content edge honours it there**, or a trimmed margin
comes back by another route. Flex and grid containers do not trim yet.

**A fieldset's `borderTop` is the room its legend takes** (`placeLegend`,
`layout/fieldset.ts`, HTML 15.3.13): its own block-start border, or the
rendered legend's margin box where that reaches further, so `contentY`, the
flow after the legend and a scroll's extent are right with no other reader
knowing. `resolveEdges` gives it that room back from `LEGEND_PLACE`, since a
layout kept from the one that placed the legend is not laid out again, and
the layout's flow passes over the legend (`layoutChildren`). Two things are
load-bearing. **What draws the fieldset's own border or background takes it
from `LEGEND_PLACE`**, as `paintBackgroundOf` does, which draws it as a box
starting `shift` down with its own border: drawn from `borderTop`, the border
is the legend's height. And **anything new that decides a fieldset has no
rendered legend after a layout placed one goes through `legendToPlace`**,
which takes the room back, or `resolveEdges` keeps giving it.

**A button's content is centred in whatever height the button comes to.**
HTML's button layout (15.5.5) puts it in a box of its own, centred down the
button, and `centreButton` (`layout/block.ts`) moves it there when the
button is laid out. A flex box, a grid and a pair of offsets give a box its
height _after_ its layout, so each asks again where it does: **a new path
that sets a box's height once it is laid out calls it too**, or a button
stretched that way keeps its label at the top. It moves the content and not
the box, as a cell's `vertical-align` does, and both go through
`moveContent`, which takes the static positions kept from the box's corner
down with the content. Anything else that moves what a box holds inside it
goes through it too, or an absolute box with no offsets is left where the
flow used to be.

**A cell's content is laid out again in the height its rows give it,
where that height is definite and something in it takes a percentage of it**
(`cellsAgain`, from `placeRows`; Blink's `ComputeCellBlockSize`): a cell with
a height of its own, or one its rows made taller than its content in a table
with a height of its own. It runs before the cell's content is moved for
`vertical-align`, since `moveContent` adds to where the content stands and is
asked once a layout, and only past `percentHeightsIn`, so a table with no
percentage in it lays nothing out twice. Two things are load-bearing. **A
replaced box keeps the height a cell sets for its percentages in both
layouts** (`percentReplacedIn`), as Blink's `CalculateReplacedChildPercentageSize`
does, so a cell with one is not laid out again. And **a cell of a table with
a height of its own hands a scroll container that takes a percentage of its
height a base of nothing while that height is not known** (`sizedToLeast`,
in `givePercentBase`): it is its least height, and adds nothing to its row,
as Blink's `IsRestrictedBlockSizeTableCellChild` has it. Anything new that
gives a cell's children a percentage base goes through `givePercentBase`,
or that rule is skipped.

**`text-wrap: pretty` is Blink's score line breaker, and asks the engine
for its breaks with a character.** The scoring is `layout/pretty.ts`, pure:
the last four lines of a paragraph, only where they end on a short word
alone, Minikin's penalties, and Blink's gates — a line that overflowed or
was cut, a `::first-line`, an inline box with `box-decoration-break:
clone`. Its tests hold it to Chrome's lines over the same text. Neither
engine takes break positions, so a break is asked for by making the space a
line ends on U+2028, as long as the space, so every offset holds. Three
things are load-bearing:

- **A line separator is no forced break.** `justifiedRuns` and the
  line-at-a-time loop's `forced` read a line feed alone as one, so a line a
  separator ends is justified and aligned as the rest are. Everything that
  asks where a line may break after white space (`SPACE`, `BREAKS_AFTER`,
  `unbreakableAfter`, …) counts U+2028 with it, and `breakBefore(…, true)`
  ends a segment's line at one: without them, a separator straight after
  an inline box's text glued the next word to the box's last, and the line
  broke a word early or not at all.
- **Lines made a piece at a time are made twice.** The loop knows nothing
  of scores. `prettyAgain` lays the paragraph out once as `layoutSpaced`
  would, scores that where its lines start where the loop's did, and
  `layoutLines` makes the lines again with the separators in the items,
  keeping them only where the engine broke at every one.
- **A break with no space to take cannot be asked for.** After a hyphen,
  between two ideographs: a paragraph whose best breaks include one keeps
  its greedy lines. An engine option for break positions would lift this,
  and `balance` could use it too.

**A float's lines go around its `shape-outside`, and nothing else does**
(`layout/float-shape.ts`, CSS Shapes 1, 6–7). The float area is polygons
in the float's own space, from its margin box's corner — a shape, a box
rounded by `border-radius`, an image's opaque runs, an SVG image's fills —
and a line asks it for its extent across over the line's band
(`FloatShape.extent`). Five things are load-bearing. **Only a line asks**:
`bandAt` and `nextEdgeBelow` take the shape where `lines` is true, which
inline layout's `bandAt` alone passes, so placing the next float and a box
with a formatting context of its own keep to the margin box, as the spec
has them; and `nextEdgeBelow` steps down a pixel at a time beside a shape,
since its side moves at any height. **A band is open at both ends**: an
area that starts where a line ends is not beside it. **Its curves are cut
`FINE`**, a five-hundredth of a pixel, where a clip's are a tenth: a
line's box lands on the pixel its extent rounds to, and a chord a tenth
inside a circle moved some lines a pixel. **What is on an open line moves
with the left it is placed against** (`leftTo` in `inline.ts`): each piece
is placed in the room of its own height, and text after an inline-block
that reached into a narrower band set the line's left back without moving
the block, which the line's alignment then moved on by the difference —
latent for margin boxes, whose band rarely changes with a line's height,
and every line beside a curved shape. Its twin was a right-to-left line's
hanging space (`finishLine`): it is at the line's visual left, so the
alignment takes it back off, and the line box starts after it, or the
document's reach past the left shifted everything over by a space. And **an area is kept by its box and
its style** (`KEPT`): anything new it reads joins the key. An image's
pixels come through `setShapeImages`, which `<Html>` hands the tree before
each layout, and an image arriving lays the document out again for each
float it shapes once (`_shapesIn`). An SVG image has no pixels, so it is
drawn on a context that records what it fills (`recordFills`), which reads
ntk's `Path2D` command list structurally, its only way to: ntk has no
public read of a path, and one that has no `_cmds` fills nothing. A
context `SvgView` throws on marks the drawing failed for good, painting
included, so **anything new `SvgView` calls on a context joins
`recordFills`**, as a method that draws nothing where it is no fill
(`DRAWN_AS_NOTHING`): a property it does not know answers undefined, which
`SvgView` reads as a context without it, and a method it does not know
throws. **In a vertical flow the area is laid down on the page and turned
into the frame** (`framedShape`, `intoFrame`): the shape, the corners and
the image are the page's, so they are read from the style the box's was
turned from (`UNFRAMED`) on a stand-in with the page's sides, and a
`vertical-lr` frame's area is the page's mirrored, as its lines are put
back across after.

**A line of a paragraph that may read right to left is laid out from a start
of the rest** (`startOf` in `layout/inline.ts`, `layout/settled.ts`). An
engine prepares all it is handed, and ntk shortens only text no letter of
which can be reversed, so such a paragraph made a line at a time cost its
length at each line: 97 KB of it was a minute. Where the rest is some sixteen
lines or more, the engine is handed some seven. Four things are
load-bearing. **A start is taken only where its first three lines' levels are
settled**, and `settledLevels` says which are, over the paragraph alone:
`test/html/settled.test.ts` holds it to bidi-js, and
`test/html/line-starts.test.ts` holds a start's line to the whole's, letter by
letter (`SETTLED_SEEDS`, `LINE_START_SEEDS`, and a `_FROM` for each). **A word no
line holds is cut by halving all of it**, and Arabic is no wider for every
letter more, so a start holds a place a line is certain to break
(`CERTAIN_BREAK`): without one it moved a cut by two letters, in one
generated document of 4,971. **What a
line is laid out from is `laidRuns`, and what follows it is `segment`'s**:
anything new that asks what is past the line reads the segment, or it finds
the start's end for the paragraph's. And **order is the paragraph's levels'
to say** (`levelPieces`), whatever a start's resolve to, so a start wrongly
taken costs a fragment split and never an order.

**`text-spacing-trim` asks the face for its own half-width punctuation,
and a line start takes it back** (`spacingTrimmed`, `layout/spacing-trim.ts`,
CSS Text 4, 9.3). Fullwidth punctuation beside another is split into a run
of its own that asks for `halt`, or `vhal` where a vertical line sets it
upright, as Chromium's `HanKerning` does, so a face with no alternate trims
nothing. A dot's, a colon's and a quote's class is the one its language's
fonts put its glyph in, which Chromium reads off the glyph's bounds. Three
things are load-bearing. **An upright cell's length is its spacing alone**
(`uprightPieces`): the engine is asked for no `halt` or `vhal` across the
frame, and a `vhal` run's cell is shortened by what `halt` takes off across
a line, its glyph moved to the half it keeps (`setUpright`'s shift).
**Nothing is trimmed for a pair a line breaks between**: an opening
punctuation trimmed for what is before it that a line starts at is set
whole and the lines are made again (`untrimmedAt`), as `text-wrap: pretty`
makes them again. And **anything new that splits a paragraph's text items
before `uprightItems` keeps the features object a value** (`withFeature`),
or two runs alike are two layouts.

**An ideographic space a line may end on is a space to the engine**
(`hangIdeographic`, CSS Text 3, 4.1.3). Other space separators at a line's
end hang as white space does, but for `pre` and `break-spaces`, and an
engine hangs a space and a tab alone, so a line of ideographs broke before
the U+3000 it ends with. Each run of them, with the spaces between them, is
handed over as spaces in a run of its own, letter spaced to come to their
width, and marked (`IdeographicRun`). Three things are load-bearing. **The
whole sequence is one run**: an engine hangs the white space of a line's
last run alone, and spaces of another spacing are a run apart. **What reads
a run's text for U+3000 reads it before `linesOf` swaps it**, as
`spacingTrimmed` and `autospaced` do, and what reads hung spaces after it
asks the mark (`keptAtEnd`), since they hang whatever the white space. And
**the swap is the engine's alone**: the box's text, which a copy and a
selection read, keeps the ideographic spaces. `break-spaces` takes them as
it takes spaces, on the line and a place to break after each, which its
own way of laying out finds of spaces alone (`layoutBreakSpaces`), so they
are swapped there too, each run of them apart from the spaces beside it.

**A `break-spaces` paragraph's lines are found by probes the pass keeps
none of** (`breakSpacesEnd`, `ProbeMemo`): each probe is laid out by the
engine and not through `TextLayoutCache`, which keeps every layout a pass
makes, and a line is taken from the probe before where one of its lines
starts where the next line does; a probe with a space glued lays out only
to just past it. Through the cache, Speedometer's TipTap editor, a book in
ProseMirror's `break-spaces`, kept a 2048-character shaped window for each
line and ran its tab out of heap. **Anything new that lays text out only to
measure it goes to the engine, not the cache**, and `test/html/break-spaces.test.ts`
holds the remembered lines to fresh probes (`breakSpacesMemosOn`).

**A text's narrowest is its widest piece wherever UAX #14 alone says where
it breaks** (`exactWords`, `widestPiece`, `lineRuns`): `pre-wrap` as much
as `normal`, since its spaces hang, through a hyphen or a question mark, and
through an inline box with no room of its own, a line read as one text so a
word that runs through `<b>` stays whole. Probed, a long ProseMirror
document at its least width was a line a word, tens of thousands of
CoreText layouts, and held Speedometer's TipTap task past its time on a Mac.
**Anything new `widestPiece` takes is a character the `linebreak` package
breaks as ntk does**: CJK and a dictionary's letters are `word-break.ts`'s
and another breaker's, and stay with the probe.

**A line breaks between the words a dictionary finds in Thai, Lao, Khmer
and Myanmar, and the engine finds none** (`DICTIONARY_LETTERS`,
`breakOpportunities`, CSS Text 3, 5.1). UAX #14 reads their letters as SA,
then as letters no line breaks between, and ntk cut such a run only where
no line held it whole, a grapheme at a time. `Intl.Segmenter`'s words are
ICU's dictionaries', which a browser breaks at, so a paragraph with such
letters breaks its own way (`breaksOwnWay`, `layoutOwnBreaks`). Two things
are load-bearing. **It is that path or none**: a paragraph the one-layout
paths cannot take — an atomic, an inline box's edges, a float, `justify`,
a line shorter than the strut, as a fallback face's Thai can make it — is
laid out a line at a time by the engine's breaks, and loses the words. And
**`keep-all` and `nowrap` add no word**, as they add no other place. A
paragraph that fits its room whole, with no forced break, takes none of it
(`fitsWhole`): it breaks nowhere, which is the engine's one line, and
TodoMVC's labels, `word-break: break-all`, had their places to break worked
out at every layout of the list. `break-spaces` is not one, whose spaces
take room the engine's width may leave out.

**An overline is the decorating box's, on its face's ascent** (`overlineOn`
in `collect`, `paintOverlines` in `richtext/runs.ts`, CSS Text Decoration 3,
2.1). It is drawn with the underline, under the glyphs, its bottom on that
ascent and a thick one growing up. No paint has a font engine, so the
ascent goes on the run as it is collected (`overlineAscent`), and a smaller
font or a `vertical-align` inside the element moves it no more than
`ruleDrop` lets it move an underline. **Anything new that makes a run of
the document's text with an overline outside `collect` sets
`overlineAscent` too**, or it is overlined on its own face's ascent.

**A justified paragraph is the text engine's to space, where it says it
can.** An engine that takes `justify` (`fonts.justifies`: ntk's, and
react-x11's macOS engine's over @windowkit/appkit) spaces the lines after
it breaks them, from the shaping it keeps, so a paragraph laid out at
another width is not shaped again. Spaced here instead — every space a run
of its own (`spacedApart`), and the layout made again with each spaced by
its line's share (`justifiedRuns`) — the last layout was a new text at
every width, which CoreText shaped again: most of a resize's frame on the
Zen Garden's justified designs. Three things are load-bearing. **The fast
path lays a paragraph out justified at once only where nothing after it
reads the lines unjustified** (`justifiedAtOnce`): kept spaces, a clamp, a
cut and `text-wrap: pretty` go on through `justifiedLayout`, which hands
the engine the runs a second time. **Spacers between inline boxes are no
separators**, so a paragraph that has them (`layoutSpaced`'s `skip`) and a
line beside a float (`justifyLine`, whose share runs across its pieces) are
spaced here on every engine. And **anything that stands in for the engine
answers `justifies` as the engine does** — `withLayout` forwards what an
engine has, and the layout cache and the recorder say it themselves: a
wrapper that dropped it would send every paragraph back to the spacing.

**A line made a piece at a time is cut for `text-overflow` after the
lines are placed** (`ellipsizeLines`, CSS Overflow 3, 5.1). A line with an
image or an inline-block on it is pieces, which no engine sees whole, and
the engine's cut is what ends a line of the other paths in an ellipsis:
Gmail ends a message's preview with an emoji `<img>`, and the line was
clipped mid-word with nothing after it. The text the cut falls in is laid
out again as far as it fits beside the mark (`clipText`), the mark is set
after it in the block's style and on the line's baseline, and what comes
after is gone — a text taken off the line, an atomic hidden whole through
`CLAMPED`, which paint and the ink bounds pass over. Two things are
load-bearing. **What a cut hid is shown again at the next layout of its
lines** (`ellipsizes`), before they are cut again: `CLAMPED` outlives a
layout, and a wider box would draw a hole where the icon was. And **a line
cut so tells an intrinsic width it was** (`CUT_LINES`, beside the engine's
`truncated`), as one the engine cut does: it is wider than it was drawn,
and what a probe measured of it is of what was drawn.

**Only one line that does not wrap, ending in `…`, is the engine's to
cut** (`cutOf`, `linesCut`, `cutApart`). The engines draw no ellipsis but
their own and cut no line they wrap, so a block whose lines wrap and a
`text-overflow: "<string>"` (`textOverflowMark`) are laid out a piece at a
time and cut by `ellipsizeLines`, each line at its own band's end, which a
float moves in. A clamp's lines are cut the same way, the clamp's own
ellipsis (`blockEllipsisMark`) aside: `ellipsized` in the one-layout path,
and `ellipsizeLine`'s `always` on the last line it leaves in the
line-at-a-time path, which drew none before. Three things are load-bearing.
**Paint draws a layout once, whole** (`paintLinePart`), so a line of a
one-layout paragraph cut in place leaves the layout drawing it uncut under
the cut: `detachUncut` lays the paragraph's other lines out on their own
wherever one was cut. **An engine counts no lines it does not wrap**: a
clamp over `white-space: pre` lays them out whole (`wrap: false`), and its
lines past the clamp are cut off its runs by hand. And **a mark is laid out
in the paragraph's direction**, or a string whose first strong letter is
Hebrew turns round in a left-to-right line.

**An anonymous block's lines are cut by its container's `text-overflow`**
(`overflowStyleOf`). Neither `text-overflow` nor `overflow` inherits, so
an anonymous block's own say `clip` and `visible`, and the fix-up makes one
beside a block and beside a float, which it wraps with the text it is in.
Chromium, Firefox and WebKit cut those lines with the container's
ellipsis; Chromium and Firefox cut no grid's or flex container's anonymous
item. **Anything that reads `text-overflow` for a block's lines reads it
from `overflowStyleOf`**, `cutOf` and the probe's `seen.cut` as much as
`ellipsizeLines`, or a webmail list's snippet, behind a floated separator,
is clipped mid-letter with no ellipsis.

**Nothing is fetched, by construction, and nothing is executed unless the
application turns it on.** `onResource` is the only way anything loads —
the same call the desktop calendar makes about credentials: the host
already did the work of knowing its policy, and a component that silently
made requests would turn "render this HTML" into "make these requests". A
declined resource is an ordinary state, not an error. **Do not add a
convenience default that fetches**; the absence is the feature.
`HtmlNetwork` and `useHtmlNetwork` (`network.ts`) are a policy an
application _hands in_ — the example browser's, moved here so that the
common case is one line — and never a default `<Html>` reaches for.

**Nothing is stored by construction either**
(docs/prd-browser-profile.md). A network keeps a cookie only where it is
handed a `CookieJar`, a document has `document.cookie` only where
`scripts.cookies` is one, and `scripts.storage` is the process's memory and
a document's own IndexedDB unless a host hands in a store — `HtmlProfile`'s,
an SQLite database every process of a browser opens, and the only place
anything reaches a disk. The HTTP cache is the same: a network's memory
unless it is handed a store (`httpCache`), and the profile's is a second
file beside the database (`cache.sqlite`), since its bodies would grow the
log every cookie write goes through and its writes would move the
`data_version` every reader of a cookie watches. **A subresource goes
through the cache's rules, RFC 9111's** (`http-cache.ts`, `_http`): a
response is used again only while it is fresh, a stale one is asked about by
its validators, and nothing is kept that may not be — the old memory kept
every response for the process's life, `no-store` and all, and never asked.
So **anything new that hands a page a body it may use again goes through
`load`**, and anything new a response's use depends on — a request header a
`Vary` can name — is in `_headers`, which the cache compares, or a kept
response answers a request it was not chosen for. **A page's own GET goes
through the same rules in `request()`**, with its cache mode (Fetch 4.6),
in the network's store or, with none, a memory of its own (`_pageCache`),
since `load`'s memory keeps a resource's promise and a page's request is
none: so **what decides whether a kept response answers is in
`http-cache.ts`** (`freshFor`, which reads the request's own
`Cache-Control` as well), the same for both, and anything new a request
asks of the cache — a mode, a directive — goes there and not in either
caller. An unsafe method's answer makes its URLs stale in both
(`_invalidate`). A stale response inside its `stale-while-revalidate`
answers in both, and is asked about behind it once a key (`revalidatesBehind`,
`_revalidating`, RFC 5861), what that brings taking the memory's place too:
**anything new that answers from a kept response asks `revalidatesBehind`**
where `freshFor` says no. A page's request for one range of a complete
response kept fresh is answered from it as a 206 of those bytes
(`byteRange`, `rangeOfKept`), as Chrome answers it; any other range goes to
the server, and **nothing a range asks for revalidates or changes what is
kept**, since a 304 to it would write a 206's head over the whole response.
**A network with a jar follows redirects itself**
(`_exchange`, `redirect: 'manual'`), because a login's session is set on
the redirect it answers with and the runtime's `fetch` follows it out of
sight: anything new that sends a request goes through `_exchange` with what
the request is to the jar — its credentials mode, its site for cookies,
whether it navigates — or its cookies are neither sent nor kept. **And so
does a request that says how it was made** (`Sec-Fetch-*`,
`fetch-metadata.ts`), jar or none, since what it says is worked out again
at each hop: `_exchange` takes its `FetchMetadata` and sets the headers per
URL, and a hop that is not potentially trustworthy carries none. So
**anything new that sends a request hands `_exchange` its mode, its
destination and its origin**, the browser's own navigation with no origin
at all (`Sec-Fetch-Site: none`), and anything new that makes a request the
host sends (`FetchRequest`) says its `mode` and `destination`, or it is a
script's `fetch` to a server. Where the host follows the redirects a hop at
a time (`_hops`), each hop carries the URLs before it (`through`), or a
request that came home through another site reads `same-origin`. Only
where nothing of that is there does `_exchange` hand the transport
`redirect: 'follow'`, as before. A navigation's source is the host's to
hand on (`navigate`'s `source`, `HtmlPopup.source`): anything new that
sends a window somewhere passes `navigationSource()`. **A `Referer` is worked out
at each hop too** (`referrer.ts`): `_hops` makes it from what the hop
before came to, under a policy a redirect's `Referrer-Policy` replaces,
and hands it over as `FetchRequest.referrer`, which the network sends as it
is; where the network follows the redirects, `FetchMetadata.referrer` and
`referrerPolicy` have `_exchange` do the same. So **anything new that makes
a request for a document says its referrer and its policy** — the
element's `referrerpolicy`, else `documentReferrerPolicy()` — or it goes
under the default whatever the page said. **An `Origin` is worked out in
`requestOrigin`** (Fetch 3.1), from the request's mode, its method, the URLs
it went by and the same policy: none for a GET outside CORS, and `null` for
a POST its policy would send no referrer of, so a request `_hops` makes
hands the network its `referrerPolicy` with its `referrer`. A request handed to the host's
`fetch` that the network follows the redirects of says both too
(`FetchRequest.referrerPolicy`), as a worker's own script does, from the
address and the policy its owner had as it made the worker
(`WorkerInit.referrer`): asked for without them, every worker's script,
a dedicated one's and a shared one's, went with the page's address as it
was loaded and the default policy, whatever a `<meta>`, a header or
`replaceState` said since.

**A URL's credentials go beside the request, never in its URL**
(`PageRequest.userinfo`, which `XMLHttpRequest` hands over from what
`open()` was given): no `Request` takes a URL that has them, and no network
seam is handed one. `_hops` sends them only where a 401 asks, once, as
Fetch's authentication fetch does, and keeps what got past it as an
authentication entry (`auth-entries.ts`, in memory alone) that a request
under the same directory with no credentials of its own sends from the start.
A document's subresource does the same in `HtmlNetwork._exchange`
(`authenticate`, which `_fetchOnce` asks for): an `<img>` of
`http://user:pass@…` is asked for with the credentials taken out, and with
them once a 401 asks. The entries are one set for both, as a browser keeps
them. **Anything new that sends a page's request with credentials of a URL
hands them on as `userinfo`**, and a service worker hears none of them
(`_forWorker`).

`scripts` is the one switch that executes anything, and it keeps the same
rule: it is off unless an application turns it on, and what a page loads
goes through the application's seams — a script's source through
`onResource` as `kind: 'script'`, a page's own requests through
`scripts.fetch`, which fails every request where it is not given. **Every
new seam the engine needs gets a default that does nothing or reads what
is already there**, never one that fetches, navigates or writes outside the
document. `onScript` still runs nothing, for an application with an engine
of its own.

**A script's body is checked before it runs, and reported by hash after**
(`_scriptFrom`): a `<script integrity>` whose body is not what its metadata
says, or of another origin's with no CORS, is a network error and runs
nothing (SRI, `integrity.ts`), and one that runs is sent as a `csp-hash`
report to each policy whose script directive names `'report-sha256'`,
`'report-sha384'` or `'report-sha512'` and reports to a `report-to` group
(`CspHost.reportHash`), with no hash where it is another origin's with no
CORS. The hash is of the text as UTF-8, which is the body only where the
host decoded UTF-8. **Anything new that fetches a script for an element
holds its `integrity` there too.** WPT's tests of it read their report ids
from the navigation entry's `serverTiming`, which is the document's response's
(`DomHost.serverTiming`, the `serverTiming` op).

**What arrives late is answered by what it changes.** A stylesheet the head
links to, or one it imports, holds the first rendering until it is in
(`_renderBlocked`), as a browser holds a page: built before then, the
document was built, laid out and painted unstyled and built again for
each sheet. An image only a background, a border image or a mask paints
is painted where it lands (`_imagePainted`), the store having been told
so where it was asked for (`request`'s `paintOnly`). An `<img>` built
before its image was in takes the image's size in place (`awaiting`,
`_imageArrived`), and the document is laid out again only where a size
moves; only an element whose box is another kind with its image
(`awaitingKind`), or a marker or generated content sized by it, builds the
boxes. **Anything new that a box takes from an image as it is built joins
one of those lists**, or an arrival leaves the box as the image was not.
And a size taken in place forgets what the boxes around it measured of it
for their lives (`forgetSizes`): a flex item, an inline-block or a float
shrunk to an image still on its way stayed as narrow as no image once it
came, and the image hung out of it.
Over a network, the Zen Garden's designs took eleven builds a page before
these and take one; Wikipedia's X Window System article was built eleven
times as its images came in, at some 180 ms a time on a Mac, and is
painted.
**What lands while a build is owed adds to that build, and never widens
it** (`_imageArrived`, `_arrivedKinds`). A change says what its build
reaches (`_buildSeeds`), and `_invalidate` with `Stale.Boxes` and no seeds
takes that away: the build is the whole document's. An image lands on any
turn of a page still loading, and each that landed between a change and its
frame did that, with no box of any other kind. On a cold load of the
Guardian, in a real window, that was seven to ten builds of the whole
document, and on BBC two to five. So a build of subtrees that is owed stays
one: what it builds reads each size as it makes the box, every other box
takes its size in place as it would with nothing owed, and what comes out
another box with its image joins the seeds with its element, styles kept.
Measure these cold, from a profile with nothing in its cache: a warm one
lands every image in a bunch before the page's scripts have changed
anything, and shows none of it. **Anything new that answers something late
adds to a build owed through `_invalidate`'s `seeds`, or leaves it as it
is**: `'resized'`, which no site here has told, is the last that does neither.
**A list's entry goes with what built it** (`ContentImage.box`): a tail
builds its holder's `::after` again, and an entry kept by the holder stays
beside the new one, and with no size is news at every arrival after it. And
**what will have no image is listed as waiting for none**: an `<object>`
that holds a document is its frame for good. A build of subtrees cuts the
document's text where its boxes say, so **a build's text and its boxes agree
to the character** (`textBoxesAstray` holds them to it): `_endLine` takes a
space back off the last chunk, and one it empties goes, or the next takes
its space from nothing and every place after it is one out, which a
comparison of two builds cannot see, since both are.
`htmlsweep.mjs`'s `LATENCY` is how that is measured: answered at once,
arrivals coalesce into a frame and none of it shows. **A sheet declined
or failed after it was asked for is news too** (`'declined'`, in
`resources.ts`): it changes no style, but nothing else asks the held
rendering again. Zen Garden 215 imports two `http:` sheets its secure page's
host refuses, and the bench's harness measured it a viewport tall until a
query built it; anything new that holds the first rendering has to be told
when what it waits on will never come.

**What nobody can see waits, and a face that arrives is the first to.**
A face changes two things: the family list of the styles it is for, and
the text set in them. Neither needs a cascade or a box. So the lists change
where they are, in every style the tree holds (`_takeFaces`), a walk of a
few milliseconds where a whole build was most of a swap, and each block
with text in such a face owes setting again (`_owe`, `_setAgain`). What can
be seen is set at the next frame, and the rest a slice at a time on
`owedClock`, up to `OWED_SLICE_MS` a slice, once no scroll or key has come
for `OWED_QUIET_MS`, sooner where a scroll comes near it (`_followOwed`).
Nothing is set aside: an owed block keeps its old lines and is moved by the
layouts around it as any kept block is (`reuseLaid`), so a scroll onto it
finds it there, drawn as it was. That is why this is the keep and not the
drag's `setAside`: a drag's boxes are a width out of date and cannot be
drawn, and these can. Faces that come before a frame are taken as one, and
a bold face leaves the regular text alone (`WebFonts.arrivals`). Seven
things are load-bearing.

- **`familyWritten` is what a list comes from, and `fontFamily` what the
  engine is handed.** Two lists can come to one `fontFamily` while no face
  of a family has loaded, `Inter, sans-serif` and `sans-serif`, and only the
  first changes when Inter does. Anything new that sets `fontFamily` sets
  `familyWritten`, or a style keeps the face it had. The host's own family
  is written as `''`, since no list of the sheets' is mapped from it.
- **Every style the tree can hand out takes the list**: those of the
  elements and the boxes, a marker's, and each style `anonymous` made, one
  no box has now among them (`anonymousMade`). Anything new that keeps a
  style past a build joins that walk. A style is changed where it is, so
  what is noted of it by identity stands (`ROOT_READS`, `VIEWPORT_SIDES`).
- **A length read from a face is computed again** (`readsFace`, `_exOf`,
  `_chOf`, `_lineHeightOf`): anything new that reads a face as a style is
  computed sets `_faceRead`, or `max-width: 65ch` stays the old face's. Such
  an element waits with its box, in `_stylesOwed` until then. One is asked
  again where its own face or its parent's took the arrival, and where it read
  the root's (`ROOT_FACE`, `readsRootFace`): an `rex` under a monospace
  parent stayed the fallback's, since neither face it has is the root's.
- **A box built from a face is built again** (`READS_FACE_AS_BUILT`): a
  widget's size and a drawing's text are read as the boxes are built, so a
  kept box would keep them. Anything new the builder reads of a face joins
  it.
- **A block owes setting again for its own font as well as its text**: its
  lines are held open by its strut, whatever is on them, and an inline box's
  by its. Anything new that lays a line out from a style's face is asked in
  `_takeFaces`' walk, or a line stays the old face's height.
- **What a box was laid out by is `FontsLike.engine`, not the cache**: a
  `TextLayoutCache` is new at each arrival, which drops every per-`fonts`
  cache keyed by a list (`FACE_EXTENTS`, `SPACERS`), and a kept box stands.
  Anything new that notes what a box was laid out by notes `ctx.engine`.
- **A tree a face cannot be taken into in place takes the swap whole**, at
  the next frame, as it always did: where a layout keeps no blocks, under
  anchors, `::first-line` or a `<foreignObject>` (`layoutDocument`'s
  `reusing`), and a vertical flow, whose styles are turned copies of the
  cascade's.

**A read of the page's brings all of it up to date** (`_settle`): a rect,
an offset, a client box, a range's rects, a scroll to an element, and a
scroller's extent where something in it waits. So it answers what a whole
build would, and pays what is left, which is the text and no build. A
script's `getComputedStyle` is the one that looks first: a style is right
with its text still to set, so the host answers with what waits left waiting
and says so, and the facade asks again for a property a box decides
(`comesFromBox`), which is the read that settles. Settled at every call, one
read of a sidebar's style in the middle of a scroll paid 258 ms on MDN for 208
blocks nobody could see. **Anything new `cssomAt` reads from a box joins
`FROM_A_BOX`**, and a test in `values.test.ts` finds one that does not. What aims a press, or a hover, is no such read: it asks
what is drawn, and a pointer move must settle nothing, which is why the
handle's `elementAtPoint` settles and the node's does not.
`IntersectionObserver`s and `ResizeObserver`s do not settle either: they are
told as the boxes move (`_geometry`). Nor does the rendering update's step
of last remembered sizes (`rememberSizes`), which lays the document out and
nothing more: it ran at every frame of every page in a process that had once
computed a `content-visibility: auto` (`INTRINSIC_AUTO.seen` is the
process's), and settling there, it left no text owed anywhere. **Anything
the rendering update asks at every frame lays out at most, never
`_settle`s.** **Anything new that answers a page from
the layout calls `_settle`**, and anything that answers core or a pointer does
not. `FontFaceSet` is told as a face settles, as before: what a page reads
after `ready` goes through `_settle`, so it is neither early nor late.

**A read that asks what is styled and built, and nothing of where it is,
leaves the layout owed** (`_prepareBoxes`, `_update`'s `boxesOnly`): whether
an element is being rendered, for a `focus()` (`checkVisibility`), and where a
page's selection is in the document's text (`selectPoints`), as a browser
updates its style and layout tree for those and lays out nothing. jQuery's
TodoMVC fills its list with `.html()` and focuses its field at every render,
and each laid the whole list out: half of what its steps took. The layout is
owed to the end of the turn (`_layOutUnlaid`, a microtask), so **nothing
outside the turn ever finds boxes that have no place**: a press's hit test, a
paint and core's text accessors read the tree without asking. What the build
said of how it was made (`_unlaid`) is the layout's to read, and a compared
build owed to the frame goes on across it (`_buildCompared`'s `across`), so
the frame repaints what changed and not the whole element. **Anything new that
reads boxes and not places, from a page's op, asks `_prepareBoxes`**; anything
that reads a place asks `_prepare` or `_settle`, as before. Not where a
container query answers a style from a layout (`readsContainers`).

**And a `focus()` asks nothing of a build that cannot reach its element**
(`_unaffectedByOwed`): where every change owed said what it restyles and
builds, and neither the element nor anything above it in the flat tree is
among them, whether it is rendered is what the boxes there are say. jQuery's
TodoMVC focuses its field at every render of its list, and each built the
list for a field outside it. **Anything new a change can reach an element by
— a seed, a restyle, a tail — is in one of the sets that answers**, or a
`focus()` finds an element rendered that a change hid.

**A caret is placed after the compared build it waits for**
(`_repaintCaret`, `_caretOwed`): its rect is the layout's, and asked for while
a build was owed to the frame it laid the document out for the caret's sake.
TipTap moves its caret at every edit of a step, each a layout of the book. It
is repainted once the build is claimed (`_prepare`).

**So a host is told nothing from inside a layout that it may read the
document back from** (`_reportViewport`, a microtask later). A read settles,
and a settle in the middle of `_update` lays the document out again at
`abs.width || 1`, which is a pixel on the pass before core has given the
element a box; the measure that asked then answers the narrow layout's
height. A frame's pane reads its root's `scrollbar-width` as it is told the
viewport's overflow, and every frame's document came out as tall as its
words set a line each, under a scroll bar. Anything new a host is handed
from a layout is told after it, as `onViewportOverflow` is.

**Joining it takes three things**, for an image's size or a sheet's rules
as for a face (`_owe`). A change may wait where the document stays whole
without it: the box stays drawn as it was, and nothing that runs before its
turn reads what the change would make. Its work is handed to `_owe` with the
box it is for, the block a layout keeps, and brings that box up to date for
the layout that follows, forgetting what is kept of it (`forgetSizesIn`);
what it owes a style goes in `_stylesOwed`, which a read works out
(`_owedStyle`). And what the work changes is kept off screen by a box's
place: anything that depends on the whole document, a stylesheet's new
`@font-face` say, is no change that can wait. A build makes it all new
(`_owedDone`), so nothing has to be undone, and work on a box a subtree build
replaced runs on nothing. The order is the viewport first, then the nearest
either way while they are near, then down the page, then up it: what is set
above what can be seen moves it, and the pane follows (`_keepAnchor`), which
repaints what it shows. So does telling the pane how tall the document came
to be, so that is held to `OWED_MEASURE_MS`.
`test/html/owed.test.ts` holds a document set again around a page's scrolls,
reads and changes to a whole build, box for box over generated documents;
`OWED_SEEDS` sweeps more of them, and `OWED_FROM` starts at one. **None of
it runs under a drag's layout** (`_partial`): what a flex box measures of
an item is kept for the item's life, and measured with what is set aside
cut out of it, so forgotten during a drag it stays short of what the item
holds. The drag lays out what can be seen in the faces there are, and what
waits runs once it has rested; a read during a drag has what the drag has.

**An image's size is its header's until its pixels are in**
(`image-header.ts`, `ResourceStore._decoding`). A PNG, a JPEG or a WebP of
8 KB or more decodes on a worker thread, and a page of photographs queues
them, so the store reads the size from the head of the file as the bytes
arrive — PNG's IHDR, a JPEG's frame header turned by its EXIF orientation
as ntk's decoder turns the pixels, WebP's first chunk, GIF's logical
screen — and the image is laid out at it while it decodes, as a browser
lays one out. On Apple's MacBook Pro page an `<img>` answered from the
cache was still decoding 2.5 s after the network went quiet, and the boxes
under it sat 284px too high until it landed. Three things are
load-bearing. **"Pending" is two questions, and each reader asks one**:
`ResourceStore.state` is `'pending'` until the pixels are in, which is what
paint (`image`), the document's `load` (`pending`) and the picture a source
swap keeps showing (`ImageSources.shown`) ask; `imageSize` answers from the
header as well, and a box waits on `_sizePending` and
`ImageSources.sizePending` (`awaiting`). Anything new that reads an image's
state says which it means, or an image is drawn before it has pixels or
laid out before it has a size. **The header is believed until the decode
says otherwise**: a decode that comes to another size, or fails, is told as
`'resized'`, and the boxes are built again around kept styles. And **a size
from the header is told as `'sized'`**, which takes sizes in place and
paints nothing; the pixels' arrival is the `'image'` it always was. A test
holds the decode through `imageDecoder`, as it holds a clock.

**An image's natural size is not its pixels' where its EXIF says a
density** (`exifResolution`, `densityCorrected`, `naturalSize`; HTML's
preferred density-corrected natural width and height). A JPEG whose
XResolution and YResolution, in inches, bring its pixels to its
PixelXDimension and PixelYDimension is that size, worked out on the pixels
as stored and turned with them by its orientation, from its header and its
decode alike. The store's size is the only place it is corrected, so
`srcset`'s and `image-set()`'s densities go over it as they go over any.
Two things are load-bearing. **Anything that reads an image's natural size
reads `imageSize`**, never the decoded image's `width`. And **anything that
draws an image at its own pixels checks its pixels**, as the background's
pattern does: a pattern of a 2x photograph drew it twice its size.

**A lazy image is asked for from the boxes, and by nothing else** (HTML
2.5.7, `_waitsLazily`, `_askNear`). An `<img loading="lazy">` in a document
whose scripts run is not asked for as the markup is read or as its source is
chosen. Nothing is kept of which images wait: one waits for as long as the
store has never heard of what it shows, so an image whose URL something else
asked for shows it as it lands, and one with no box, under `display: none` or
in no document, waits until it has one. A paint asks what has come near: from
the boxes as they are laid out, within `LAZY_NEAR_PX` of what can be seen and
of the scrollport of each box around that scrolls, clips and transforms
counted (`_lazyAway`). With scripting off an image never waits, since a server
could read a reader's way down a page from what it was asked for and when.
The browsers were asked before any of this was written, and the docs page
names where they differ. Eight things are load-bearing.

- **Until `load` near is `LAZY_LOADING_PX`, since a document's first boxes are
  a guess.** Its first layout comes before its head's scripts, and Wikipedia's
  menus, open until one runs, stood the first image of an article 3,500
  pixels down. At Chrome's distance what the viewport shows was done a fifth
  to a third later than with every image asked for at once, on Wikipedia, BBC
  and the Guardian, and at this one no later: a cold load in a real window
  decoded 46 images where it had 130 on the Guardian, 29 for 74 on BBC and 20
  for 77 on Wikipedia's article on the United States, and the Guardian's `load`
  went from 2.9 s to 1.6.
- **It is a paint's, and no layout.** `_askNear` reads boxes, and walks them
  only once the pane has moved `LAZY_STEP_PX` or the boxes have (`_geometry`):
  a wheel through a page of waiting images, with an `IntersectionObserver` on
  it, lays out nothing and walks them a few times. The host is asked a
  microtask later, never from inside the paint, as `request`'s `late` says.
- **Asking is not `_owe`'s.** What is owed is brought up to date at a page's
  read (`_settle`), and a read brings in no image: `complete`, `naturalWidth`
  and `decode()` go on saying it has not come. So asking for a lazy image is no
  work for a slice or a forced layout to run.
- **Anything new that asks for an `<img>`'s image asks `_waitsLazily` first**,
  and passes `'lazily'` where it says the image has waited (`_waited`): HTML
  settles "delay load event" before an image waits, so one in view holds no
  `load`, and it stays so if `loading` turns eager. Anything else that asks
  for its URL holds `load` from then on (`request`), and repaints as any
  image does. A background that gets to the URL first has to size the image
  as it lands, which is what `expect` is for.
- **What a page's script changes is asked for at the end of its task**
  (`_askDue`, HTML's "await a stable state"). React sets attributes in the
  order they are written, so a client-rendered `<img src loading>` is `src`
  first, on an element in no document yet: asked for at once, no such image
  would ever have waited. What the store has is still there as it is asked
  for.
- **A lazy image's arrival repaints what shows it** (`_lazyPainted`): it lands
  off screen and in the middle of a scroll, where `_imagePainted` would make a
  frame's blit a repaint of the whole pane and drop every kept surface.
- **Its size waits where it can** (`_oweSize`): off screen, or a pixel from
  what the box has, in view or not (`closeIntrinsic`). Wikipedia's images are
  `height: auto`, half a pixel from their attributes by rounding, and each that
  landed laid a long article out in the frames of a fling. Such a size does not
  come in for being near, and waits for the scroll to end. What it cannot
  escape is a read: a scroll-spy that reads `offsetTop` on a timer settles what
  is owed, as any read does, which is what is left of the cost on the longest
  articles at 4,000 pixels a second.

A `<base>` changed after an image started to wait resolves it against the new
one, where HTML has it resolved as it starts (WPT's
`image-loading-lazy-base-url`).

**A lazy `<iframe>`'s navigation waits in the realm that loads it, and the
view says when it is near** (`DomHost._waitsLazily`, `lazyFramesPainted`,
`HtmlViewNode.lazyNear`). One with `loading="lazy"`, in its realm's own
document, where scripts run, sent to its `srcdoc` or to what its `src` names
but for the `about:blank` it is put in at, keeps its first `about:blank` and
what it would have gone to — the address its `src` resolved to against the
base then, its referrer policy then, the blob a blob URL held then — and
goes there after a paint that finds it near, by the lazy image's distances
(`_lazyAway`), or as its `loading` turns eager. Three things are
load-bearing. **It goes at a paint, never in the change that sent it**, as
HTML's lazy load observer is told at a rendering update, and it holds the
page's `load` until a paint finds it far (`lazyNear` false): one in view loads
before the page does, as in every browser, and one below holds nothing; sent
on while in view, it was loaded at once, and a frame scrolled away in the same
task went where it was sent eagerly. **Anything new that sends a frame
somewhere goes through `_loadFrame`**, which asks first, and what a
`location` sends it to is no attribute's and does not wait. And a frame's
document with no realm of its own has a view of its own, which the page's
cannot speak for, so its frames load as they did.

**A cache kept by an element is dropped by what can make it stale.** A
`refresh()` is an application saying it changed the tree — anything in it,
an attribute or the middle of a drawing — and a stream's chunk is the
parser adding to it. Two clocks in `dom.ts` tell them apart:
`treeGeneration` moves at both, `mutationGeneration` at a `refresh()`
alone. A matcher that keeps answers (`compileSelector`) and the pragma
language go at the first, since a chunk can change what they read; a
shape's attribute `var()`s at the second, since the parser sets no
attribute of an element it made before. `SvgView` is a cache of this kind
too: it reads a root's `viewBox` and the ids its `url()`s name as it is
handed the tree, so a drawing is made again rather than kept. **Anything
new that keeps what it read off an element, by the element, drops it at
one of the two**, or an application's change and `refresh()` leave it as
it was — which `test/html/replaced.test.ts` finds for a drawing only by
changing what `SvgView` reads once, since what it reads at each draw
passes either way.

**A refresh told what changed drops the drawings it reached, and the rest
stand** (`inlineDrawing`, `forgetDrawings`). A drawing sees for itself what
a stream's chunk added to it, so `mutationGeneration` is the most it needs,
and that moved at every `refresh()`: one class on one `<div>` made every
drawing of a document again, and a webmail page read sixty icons again at
three paints in four to find their rasters. So a third clock,
`untoldGeneration`, moves at a refresh with no list, which takes them all,
and a list takes those its records are in or at, by each target's
ancestors, the root itself among them. That makes the list the only thing
between a change and a stale drawing, which it was not for anything else
here, so four things are load-bearing. **What a drawing reads outside its
root is no record's to name**: taking a sprite's `<svg>` out is a change to
`<body>`, so whatever reads outside goes at any refresh (`readsOutside`,
through `askedAt`). **Anything new a drawing reads there says so in
`readsOutside`**, `reach` as much as `_viewFor`: read by `reach` alone, off
screen, it would be kept with what it reached. **What went out and came back
is told as no more than that**: a script's change to a node in no document is
told to nobody (`DomHost._tell`), so every drawing in what a `childList` put
in goes, in its shadow trees too (`forgetUnder`). And **anything new that
changes a document without a record says nothing through `touch()`**, as
taking a document over does (`adopt`: nobody was told while no view drew
it) and a script cut in the middle of an op (`interrupted`). A list that
leaves a change to a drawing out draws it as it was: that is `refresh`'s
contract, which says the list has every change.

**What a box names by a `url(#id)` is drawn for the box, and a change in it
reaches no box** (`inReferencedResource`, in `touchDocument`). A
`<clipPath>`, a `<mask>` or a `<filter>` is in a drawing of its own, often
of no size, and a refresh told of a change in one restyled, built and
repainted that drawing alone: the box that names it kept what it was clipped
or masked to before. So a change in or at one of them repaints what is drawn
of every such reference (`_imagePainted`). **Anything new a box draws for
itself from an element elsewhere in the document joins
`REFERENCED_RESOURCES`**, or a script's change to that element shows only
at the next paint something else asks for.

**What a selector reads that is in no tree moves `treeGeneration` as
well**, or a `:has()` keeps what it answered of it. The states a page's
script or a widget sets — `:modal`, `:popover-open`, `:fullscreen`,
`:defined`, a `<select>`'s `:open`, the media pseudo-classes, a control's
state — are told as a change of an attribute nothing has, and that refresh
moves the clock. A
fragment refreshes nothing, so `Cascade.setTarget` moves it itself, and
`div:has(:target)` had answered what it first did through every fragment
after it. The pointer and the focus are the two that do not: a selector
that tests either keeps no answers (`STATE_PSEUDO`). **Anything new a
pseudo-class reads outside the tree is told as one of those, or keeps no
answers.** What a new fragment restyles is everything, wherever a rule
tests `:target` (`targetSensitive`): **a rule filed outside `RuleIndex.add`
says so itself**, as one at a shadow tree's edge does (`_noteEdge`).
The element a fragment names is looked for again only where a change may
move it (`targetMayMove`): an `id` or a `name`, the target taken out, or
something put in that the fragment names. A page that routes by its fragment
(`#/`) walked its whole document for it at every change, a tenth of a forced
layout. **Anything new that can make an element the indicated one joins
`targetMayMove`.**

**A radio's or a checkbox's `checked` is told as no box's**
(`STYLE_ONLY_ATTRIBUTE`'s company in `_scopeOf`, beside a `tabindex` that
stays a number): a widget reads it as it renders and Tab's order through a
group as the stops are reported again (`scope.stops`), and nothing a build
makes. A deck of radio buttons, each `:checked` showing a slide, built and
laid out the whole deck at every change of slide, 60 to 100 ms before the
transition's first frame. **Anything new that reads `checked` as the boxes
are built takes it back out of the quiet ones.**

**A refresh told what changed restyles what a selector testing it
reaches** (`refresh(changes)`, `HtmlChange`, a `MutationRecord`'s shape).
The cascade reads every selector once for where it tests each class, id,
attribute and what an element holds (`MutationRules`, `scanChanges`): its
subject, before a descendant or a child combinator, before a sibling
combinator, or in a `:has()` (`CHANGES_*`); and the element finds the
elements those reach from each change (`_changeScope`, `spreadChange`).
What only inks is restyled in place, as a hover is — but for a border of a
table whose borders collapse, which the grid chose once for the table
(`collapseTable`) and a build chooses again (`bordersDiffer`): anything new
a table caches of its parts' styles is taken out of the in-place path the
same way. A box out of the flow
that moved goes through a frame's build (`_rebuildFrame`); anything else
is a build keeping every other element's style with `follow`, so what is
under a restyled element is styled again only where its parent's style
came out other than it was. A restyle in place does the same where the
elements a change reaches and all they hold are more than it takes
(`_restyleInPlace`'s `from`): it walks down from the top through what is
above them, a parent before its children, and on below an element only
where its style moved. A `:root:has(…)` puts the root among what a
`<script>` put in the `<head>` reaches, and each was a build of the whole
document on Next.js. Three things are load-bearing. **A
pseudo-class css-select knows is in `PSEUDO_READS` with what it reads**:
one missing there reads nothing, which is right only for one css-select
refuses, since that drops the rule. **An attribute anything but the
cascade reads is out of `STYLE_ONLY_ATTRIBUTE`** — a source, a value, a
label, a hint whose style reaches the element's descendants — and builds
the boxes, restyling the element and what is in it. `role`, `aria-*` but
for `aria-label`, `hidden` and what a player tells of itself are in it,
since only a selector and a widget's render read them, and a `tabindex`
that stays a number says only whether Tab reaches its element, so it
reports the stops again and builds nothing (`tabindexStays`): Apple's
galleries move theirs from card to card. **A key in a
`:has()`'s argument reaches the elements whose answer changed, found by
the `:has()`'s compound** (`HasAnchor`, `spreadAnchors`): the element that
changed and its ancestors, their earlier siblings where the argument
starts at a sibling, and what a holder holds, each asked whether it
matches the compound with nothing in it a change can change the answer to
(`stableCompound`: its type, classes, ids and attribute tests). So
**anything a compound reads besides an element's own name and attributes
stays out of its anchor** — a pseudo-class reads its place, what it holds
or the pointer, and the anchor is asked after the change — and **no walk
goes down**: a key read inside its element too (`PSEUDO_INHERITED`,
`:lang()`, `:dir()`) is the attribute of none that is style-only, so a
change of it restyles the element and everything in it, wherever the
element whose `:has()` it changed is. Make one style-only and that walk is
owed. **What a holder holds and where its children sit are two keys**
(`'h'`, `'s'`): a child coming or going reaches its holder's own later
siblings only through a test of what the holder holds before a sibling
combinator (`:empty + x`), and a sibling combinator alone reaches the
holder's children after where the child came or went and what is in them
(`TreeReach.followers`, `followersOf`) — all of them where the record does
not say where; the Guardian's ad scripts put a `<script>` in its `<head>`
some thirty times a load, and each restyled the whole `<body>`. The first
reaches them only where that test can be of the holder, and of them only
what its rule's subject names (`TreeReach.holderLater`): a webmail page
styles its rows' cells `.cell:not(:empty) ~ .label`, and every `<script>`
it put in its `<head>` and took out, twice a second, restyled, built and
laid out the whole `<body>`, the `<head>`'s later sibling. **A test
of where a child sits, or of what an element holds, reaches from what its
compound names** (`TreeReach.self` and `below`, `MutationRules.tested`):
the holder for a test of what an element holds (`:empty`), its children
for one of where an element sits (`:first-child`, `:nth-child()`), each
where the stable part of the compound it is in matches — a child
where the compounds the combinators lead to it from are around it,
above a rule's subject as in it, `.menu > :first-child` — and below them what its
rule's subject names, an `:nth-child()`'s as a `:first-child`'s. The chain goes
back to a sibling combinator, through compounds that name nothing, and into a
function's argument, whose one compound is the element the function is on:
another webmail page's `.list > :nth-child(2) > :first-child > *` and
`.menu > :not(:first-child)` were tests of any child, and the probe its script
put at the end of its `<body>` and took out at every resize restyled, built
and laid out all 4,800 of its elements, twice. **A new pseudo-class that reads what an element holds
or where it sits joins `HOLDS_TESTS` or `SITS_TESTS`**, or it is taken to
reach every one of them, as `:default` is. A webmail
page hides a split button's separator by where the button sits,
`.btn:not(:last-child) .label`, and every popup it put at the end of its
`<body>` restyled all 13,000 of its elements. So **a record says where
its nodes came or went where it can** (`HtmlChange`'s `previousSibling`
and `nextSibling`, which the script host hands on as a `MutationRecord`
has them), and a sibling it names that the list took out as well is
followed to what that one's record names (`ChangeScope.gone`): a page
that takes its popups out one after another names each the next. A holder nothing draws still
reaches its later siblings, which are not under it. **A child that comes
or goes reaches a `:has()` that asks only of its subject where what came
or went holds one** (`'g'`, `MutationRules.held`, `Cascade._heldReached`):
an argument with no sibling combinator and nothing that reads where an
element sits, what it holds, its text or the elements around it
(`SITS_KEYS`, `READS_AROUND`) answers otherwise for a child put in or
taken out only where that child, or what is in it, matches the stable
part of its subject, since no element that stays gains or loses an
ancestor. Any other notes `'s'` and is reached by every child, as every
`:has()` was. joshwcomeau.com's
`html:has([data-disable-document-scroll=true])` put the root among what
each sparkle its like button put in reached, and the root, a seed no
subtree is built around, built the whole document three times a second. **A pseudo-class read from elements around
its element that no key says joins `READS_AROUND`**, or a `:has()` that
tests it is reached by less than it reads. **An attribute selector is a key of its own** (`v:`), asked of the
value its attribute had and has by css-select itself (`Cascade._flips`),
which made Primer's `[class*=…]` and its `:has(~ …)` no change of every
class on github.com/features. **A key tested above its rule's subject
reaches, below the element it changes, only what the subject names**
(`MutationRules.below`, `AttributeReach.below`, `addSubjects`): the stable
part of the subject compound of each rule that tests it there
(`stableCompound`), matched below the element, as hover's
`PointerCompounds.below` is. bun.com's blog sets `data-scrolled` on
`<html>` at the first notch of the wheel, which one rule reads for its
header, and `reveal-ready` for elements it has none of, and each restyled
all 7,000 of its elements: 213 ms at the first notch. A function's argument
is tested above the subject of the rule it is in, `query-builder:not(:defined)
.QueryBuilder-Input` as much as `.dark .card`, which every custom element
GitHub upgrades took for all it holds. So does one tested
before a sibling combinator, among the later siblings and what they hold
(`MutationRules.later`, `AttributeReach.later`): Apple's local nav turns
dark with `#ac-localnav.ac-localnav-dark ~ #ac-ln-curtain`, and that one
class restyled and built the 5,000 elements after it. And so does a
`:has()` above its rule's subject, from each element its compound matches
(`HasAnchor.subject`): Apple's `:has(>.caption-primary) .caption` names
nothing, so it is asked of the `<body>` at every change to what it holds,
and all 5,800 of the page's elements were styled and built for its
captions. The reach stays whole wherever the selectors do not say all a
change styles: a rule at a tree's edge, a key inside a function's argument,
a `:has()` in one, what an inherited pseudo-class reads
(`PSEUDO_INHERITED`), a subject with nothing stable in it (`*`,
pseudo-classes alone), a class or an id whose old value is not known, and
an attribute anything but the cascade reads. So
**anything new that notes a key below its element notes it with its
subject, or with none for the whole of what is there**, and the walk below
stays in the element's tree, since only a rule at an edge styles across
one and those reach everything. Tailwind's preflight brings `:host, html`,
an edge rule, to every page it styles, which makes every change cross
trees (`changesCrossTrees`): that must not turn the narrowing off. **A sheet's element is a change to the
cascade only where the sheets read otherwise** (`_sheetsKept`, over the
`_sameSheets` that `_restyle` asks to keep the cascade) — a `<link>` put
in before its sheet is in is a change when the sheet comes — and
`changesCascade` lists the attributes `DocumentSource.facts` reads of
them: anything new read there joins it. It is asked of a change before
anything goes by where the change is (`_cascadeChanged`), since a `<style>`
is a sheet wherever it stands: what a script wrote to one a drawing was
exported with, and what a stream's chunk cut inside one, went by way of the
drawing and waited for a refresh that said nothing. **Anything new `_scopeOf`
answers by where a change is goes after it.** A kept cascade is not all a
moved sheet's element leaves as it was: an implicit `@scope`'s root is the
element's parent, so where a rule is in one (`Cascade.implicitScopes`), the
element that one came to or went from is restyled with all it holds. A
`<style>` moved back to where it was kept the sheets reading as they did,
and its old parent kept its rules. Where the sheets do read
otherwise, **the cascade made again takes the parses of the one before**
(`_parseSheet`), each once, since `place` sets its rules' `order`: so
anything new a parse comes to read besides its text, its base, the media
it is under and the layers ranked before it joins `ParsedSheet`, and
nothing after a parse changes a sheet but that `order`. It takes what the
one before read of them too (`_noted`), the reach of a change, a hover and
a focus, which was most of what making a cascade cost: **what `MutationRules`
and `StateRules` keep reads a selector and nothing else**, and is only ever
added to, so what a sheet that has gone left in it reaches more than it
need and never less. **And where the indexes hold nothing that has gone, it
takes them too** (`_stillHolds`, `_takeOver`): every sheet filed in them is
still there, for the tree it is filed under, so only the rules of the
sheets that are new are walked (`_fileRules`), and a sheet that adds rules
costs what it holds. GitHub and YouTube hold some 28,000 rules, and each
sheet their scripts brought walked all of them, 50 to 60 ms, were it two
rules or none: each is about a millisecond, and `_restyle` comes to a
quarter to a third less a load. A sheet taken out, or written over, which
is another parse, makes the indexes from nothing, as a `<style>` a CSS-in-JS
library writes to does: such sheets are small, and BBC's and the Guardian's
cascades come to some 50 ms a load whichever way they are made. Four things
are load-bearing. **Anything new a walk of a sheet's rules leaves on the
cascade is taken over in `_takeOver`**, and what is read from a sheet's
short lists is read by each cascade from each sheet, in their order
(`_addSheet`), since a sheet may land anywhere: GitHub's land before the
sheets in its `<body>`. **A place in the cascade is read from `rule.order`
as a rule is matched**, and never from where a bucket has it, so **a rule
made from a sheet's under another selector goes in `_restated`** — a
pseudo-element's, a view transition's, a `:host()`'s — whose `order` is a
copy `place` does not reach. **A matcher asks what changes through
`_current`, never `this`**, since it outlives the cascade that compiled it,
and **what an `IndexedRule` keeps is kept with what it noted**: a `needs`
with `_askedIds` and `_askedClasses`. And an added rule is looked for among
what the cascade filed (`_latest`), since a walk of the indexes for it costs
what the take-over saved. A refresh of everything keeps a cascade whose
sheets read as they did, so it agrees with itself: the sheet fuzz in
`test/html/refresh.test.ts` holds each step to a cascade made from nothing
as well, and `walkOf` holds all a walk leaves. **Where all the
sheets did is add rules, what those rules can style is styled and nothing
else** (`_sheetsAdded`): a sheet put in, a `<style>` written to at its
end — a CSS-in-JS library's as each component first renders — and a
`<link>`'s sheet that came are a build keeping every other element's
style, the cascade made again before it, and the elements an added rule's
selector matches, whatever its media, styled with what the change reached
(`addedRules`, `Cascade.addedReach`, which finds an added rule by its
declarations). The Guardian's, BBC's and GitHub's scripts each restyled
the whole document a few times a load so. A `@keyframes` reaches what runs
its name, an element or a `::before` of one (`runningAny`): Wikipedia's
chunks of CSS each bring one, and each styled all 18,000 elements of an
article. Anything else a sheet does styles every element again: one taken
out or written over, and one adding what reaches past its selectors — an
`@import`, `@font-face`, `@property`, `@function`, `@position-try`,
`@counter-style` or layer, a rule at a shadow tree's edge or for a highlight.
**Anything new a sheet can declare that reaches past the elements its
selectors name joins `onlyRules`' and `rulesAfter`'s checks**, or a sheet
bringing it restyles too little. The styles kept are the cascade before's,
and the one made for the rules styles the root only if a rule reaches it, so
**what is known of the root goes over with them** (`keepsStylesOf`): its
style, which `KeptStyles.root` is not, that being the root box's, the initial
style under an `<html>` the markup writes; and who reads its font, which only
computing a style notes. Anything new a cascade notes of the root joins it, or
a `rem` in an added rule comes to the initial size, and one a `<body>` of
another size keeps from the root stays where it was when the root moves. A
shadow tree's sheet reaches only what the tree's host holds, so a tree that
comes to read otherwise, or to other rules, styles its host and all it holds
(`_shadowKeys`), where GitHub's first `<tool-tip>` styled the whole document.
A `<meta>` the
cascade reads (`pragmaMeta`: a `color-scheme`, a `content-language`), a
`<base>`, a `:has()` every element could anchor
that reaches past it (`ANYWHERE_ANCHOR`), and one in `:nth-child(… of …)`
are refreshes of everything: the scope says null, and nothing is skipped.
Any other `<meta>` is an element like any, which the Guardian's scripts,
Next.js's and npm's put in for a page's social cards. And the
`stylesheet` prop is compared by the sheets it holds: `<Html scripts>`
merges a page's adopted sheets into it at every render, and github.com
was styled whole some sixty times a load. A shadow tree attached is none:
no selector outside a host can tell it has one, so its record
(`type: 'shadowRoot'`) reaches the host and all it holds, across trees, and
the tree is bound to its rules as the sheets are read (`bindShadows`), as a
host put in with its tree is (`HELD_TREE`). Every custom element with a
shadow tree styled and built the whole document, a second of MDN's load.
Nor is a rule at a tree's edge
— `:host()`, `:host-context()`, `::slotted()`, `::part()` —: every
key it tests is read as reaching the element it is tested of and all below
it (`MutationRules.noteEdge`), and while one is in the cascade a change
spreads across shadow trees and into slots (`addFlatSubtree`). It had made
every change a refresh of everything, and GitHub's `<tool-tip>` brings
such a tree to every page that upgrades it. `test/html/refresh.test.ts` holds a refresh told what
changed to one of everything, computed style by computed style, over
random documents, rules and changes, and fails if none of them went in
place, through a frame or through a build; every way a reach was dropped
on purpose was caught by it or by a test beside it.

**What a `:has()` holds that compiles a selector of its own is compiled
apart from it** (`compileHoisted`). css-select hands the `:has()`'s element
to whatever is in an argument with a combinator, as a context, and reads the
selector in it as relative to that element (fb55/css-select#1930), where
Selectors 4 matches it against the whole document: `.p:has(+ .a:not(.b))`
asked for a `.b` inside the `.p`, which its sibling never is, so it held of
every `.a`, and Apple's sections matched rules a browser's do not;
`:has(+ :is(.a))` and `:has(+ input:checked)` matched nothing, and
`:has(> .a:is(.x .a))` found no `.x` around the element. So each `:is()`,
`:where()`, `:not()`, `:nth-child(… of S)`, alias of css-select's and `:scope`
(fb55/css-select#1931) in an argument is compiled by itself, with
`:-rx-hoisted(n)` left in its place, and only what is compiled changes: what reads a rule for what it
reaches reads it as written. What is left of an argument is held inside the
element (`insideHas`): css-select anchors an entry that starts at no
combinator and has one in it with a descendant combinator that may take the
element itself (fb55/css-select#1928), so `.a:has(.a .b)` held of an `.a` with
a `.b` in it, and `* > X Y` hands that combinator the `*` to take instead. It
is that form because `> X Y, > * X Y` or a `:scope` in the entry gives up what
css-select keeps of a `:has()`'s answers, and `* X Y` walks up from each of
`X`'s ancestors in turn. Four things are load-bearing. **Anything new that
hands css-select a selector goes through `compileHoisted`**, as
`compileSelector` and `_query` do, or what it answers and what the page is
styled by come apart. **`_query` gives each piece the context it was asked
with**, since a `:scope` in an argument is the query's, and the root's in a
rule. **A pseudo-class css-select adds that compiles a selector joins
`compilesSelector`, or `SELECTOR_ALIASES`** where it is one of its `aliases`,
which it does not export. And **a selector in such a function may read what
no walk from a change finds** (`readsApart`): what a combinator in it climbs
to may be above the `:has()`'s element, and what a sibling combinator reaches
may be before it where the argument starts at a sibling.
`scanFunctionChanges` notes such a selector `CHANGES_ANYWHERE` and `testsApart`
makes a state it tests no local one, and a change of either styles every
element, as what `:nth-child(… of S)` counts by does, so the test stays as
narrow as it can: a sibling combinator in an argument that goes down stays
inside the `:has()`'s element, and Tailwind's `peer` in a `has-` is one, which
read as reaching everything would make every change to tailwindcss.com's tree
a refresh of the whole document. A refresh told what changed and a refresh of
everything share what the matcher answers, so the fuzz in
`test/html/refresh.test.ts` sees none of this: `HAS_ARGUMENTS` in
`test/html/harness.ts` holds the answers to Chrome's. When a release of
css-select fixes fb55/css-select#1928 delete `insideHas`, and when releases
have fixed both fb55/css-select#1930 and fb55/css-select#1931 delete
`compileHoisted`, as "Vendored from core" has it for a copy.

**What `:is()` and `:where()` forgive is taken out of them where a selector
does not compile as written** (`forgivenSelector`, `css/forgiving.ts`;
Selectors 4, 4.2): each entry that compiles on its own stays, and one left
with none matches nothing, in the cascade (`compileSelector`) as in a page's
query (`_query`). Only a selector that fails is rewritten, so one that
compiles costs nothing more. A `:has()` inside a `:has()` is no selector
(14.1), refused in `rawSelectors` and `sheetInsert`, and dropped where an
`:is()` or a `:where()` holds it. A page's query is closed where it ends open
(`closedSelector`, CSS Syntax 3, 4.3), and its `&` is `:scope`, before
anything reads it.

**A matcher that outlives a change is told to keep no answers.** css-select
keeps them by default for as long as a matcher lives, and not only for a
`:has()`: a descendant combinator after an `:is()` or a `:not()` with a
combinator in it does too (fb55/css-select#1929), so `:is(.x .a) .y` answered
what it did before the `.x` came, under a whole refresh as well.
`compileSelector` and `_query` pass `cacheResults: false` to all but what is
compiled again after a change. A test of the text cannot say which selectors
arm it, since a tenth of a page's selectors hold such a function and few of
those arm anything. The option stays when a release narrows that cache: it is
what css-select's README asks of a document that changes between queries.
**Anything new that keeps a compiled matcher does the same.**

**A `:has()` that asks only of its element's children or its siblings is
asked only so many levels up, and a sibling combinator reaches what it
leads to from what it follows.** A `:has()` whose argument goes by child
and sibling combinators alone and tests nothing of an element but its name
and attributes (`childLevels`) has its anchor bounded (`HasAnchor.levels`),
a sibling counting as no level: Apple's sections style
`:has(+ .section:not(.background-alt))`, and a dialog moved out of a card
was 14 sections built and laid out again, some 4,300 boxes a read, 26 reads
a task. Only an anchor that starts at a sibling is asked of what is beside a
change (`at`'s `beside`), not every anchor of a set one of which does. So: `spreadAnchors` asks no element
further above what changed than that, and `_heldReached` looks no further
into what came. So a compound that names nothing is no longer an anchor
every element is, `CHANGES_ANYWHERE`: Apple's product pages style
`:has(>.caption-primary) .caption`, which made every change to their tree
a restyle, a build and a layout of all of it, some 400 ms each forced read
of their script's, and ran it into its time. A sibling combinator notes
the stable part of the compound it follows and of the one it leads to,
paired (`MutationRules.tilde`, `plus`), and `siblingsReached` walks a
holder's children once, in order: what came, what went, a child whose
place a test before a combinator reads (`TreeReach.later`) and a child
reached are each a source, a `~` reaches what it leads to after one it
follows, a `+` the next. That is what follows a chain, `A + B ~ C`, and
`:checked ~ .form-label` beside `#menu:checked ~ #main` reaches labels
from a banner put in at the top of a `<body>`, and not `#main`. Three
things are load-bearing. **An argument that can read past the elements it
tests gets no levels** — above them, as a functional pseudo-class other than
an `:is()` or a `:not()` of names and attributes can, or `:lang()`, or
`:disabled`, or what one holds, as `:empty` does — so anything new a compound
in one can read is checked in `childLevels`. **Anything new that walks from a change to the elements
whose answers changed counts its levels**, or a bounded anchor matches
where its `:has()` cannot. And **the tree an element is in is found again
once the tree changes** (`Cascade._treeInfo`, by `treeGeneration`), not
only at a build: a refresh that builds nothing styled an element a script
moved into a shadow tree by the document's rules, which this change's
reach was the first to leave to a refresh of that kind.

**What a change can reach and comes out as it was is not built**
(`_seedsThatMoved`). Before a build of subtrees each seed is styled, from
the top down, from its parent's style as it stands: one that comes out as
it was is no seed, and keeps its style in whatever is built around it, and
what is in one that moved is built with it and not asked. Scrolling
through Apple's page while it loads laid out 146,000 boxes where it laid out
252,000, and built the document 15 times where it built it 28. Four things
are load-bearing. **A seed whose boxes differ whatever its style comes to
is in `ChangeScope.always`**: what holds what came or went, a text's
element, the element of an attribute that is not style-only, and all that
came or moved, which a rule of a pseudo-element's may reach where it is
now. **An element's style says nothing of its `::before`**: where a rule of
a pseudo-element's can answer otherwise (`ChangeScope.pseudo`, `treePseudo`)
a seed is built if it has had one (`GENERATED_ON`, since an anonymous box
hides one from its element's box, and a `display: contents` has no box to
look under) or comes to, and no seed is asked at all for a `::marker`'s, a
`::first-line`'s or a `::first-letter`'s. So **anything new a build reads
of an element that is neither its style nor an attribute's value joins
`always`**, and **anything new that reaches an element joins the
pseudo-elements' levels**, or a change that moves only what a rule of a
pseudo-element's sees is dropped with the seed. And **what holds what came
or went is built from there on where its own style stands**
(`_subtreeRoots`' `restyled`, which a seed that came out as it was is taken
out of), so a `:has()` anchored at the `<body>` leaves a tail at its end,
where it had built the document.
**What animates is a seed of every build of subtrees** (`_animationReach`):
a frame waits for a build that is coming (`_makeFrame`), and a build of
subtrees styles nothing outside them, so an element a script's animation had
sought or sped up since the last frame stayed where that frame drew it until
the next. It showed once a page whose scripts run was a document, its body a
root a change could be built in. **Anything new that leaves a frame to a
build makes the build reach what the frame would have.**
But only what is due (`AnimationTimeline.due`): a page's task holds the
clock, and an element none of whose animations' `next` has come, none
sought and none a script's, comes out as the last sample left it.
Speedometer's NewsSite steps force a layout fifty times in a task, and
every footer link a colour transition ran on was styled again at each.
**Anything new that can move an animation without the clock moving says
so to `due`**, as a seek and a scroll's timeline do.

**A build for such a change builds the subtrees it reached, and the
layout after it keeps the blocks it did not** (`buildSubtrees`,
`reuseLaid`, docs/prd-subtree-build.md). Where every change said which
elements it reached (`_buildSeeds`), the tree keeps every box outside
them, and only the subtree of each **rebuild root** — the nearest
in-flow block around a seed whose content the builder can build apart
(`canRebuild`, `subtreeRoot`) — is built again, into the tree where the
old one was, with the document's text, every box's place in it, the
lists and the styles spliced to say what a whole build says. A seed with
no box, new or `display: none` before, is styled where it is and its
style put in, and where it comes out drawn its parent is built, or the end
of its parent from it where nothing around it can be: a menu or a dialog
shown or hidden built the whole document.
A root whose element comes out as no block in the flow of its own — a
caption a class makes absolute, a block turned inline — is placed by its
parent's flow: the build gives up at every such root before it changes
the tree, and starts again from the elements around them all
(`SubtreeRoots.wider`), a few times over (`SUBTREE_WIDENINGS`). Apple's
script makes each slide's caption of a gallery absolute at every step of a
drag, and each built the whole document.
The layout after it keeps a block an earlier layout laid out where
nothing it was laid out from changed (`Laid`), moving it to where the
flow puts it now, with the offsets the passes after the flow put on what
it holds taken off first (`unoffsetHeld`) — and a flex item (`keptNatural`)
or a grid item (`keptItem`) the same way, by what its last layout in its
container was laid out from (`Natural`, `ItemLaid`), under the rule a
block is kept by (`mayKeepLaid`, `keepLaid`): joshwcomeau.com's article is
a grid of a hundred paragraphs in flex boxes, and each sparkle beside one
of them laid every one out again. A probe keeps a flex item's natural
layout as well, a probe's or a layout's, where all of the item was laid
out and it holds nothing out of the flow (`keepsNatural`), and an item
keeps one a width (`NATURAL_WIDTHS`): a webmail page's hidden strip of
2,496 senders was laid out again in every probe of the page, and its
content pane at its widest and its width by turns. **Anything new that
reads a natural layout's geometry asks that its `serial` is the box's**,
since only the latest is the layout the box has. Four rules hold it up. **State
the builder carries across siblings is a root's to bring to a known
value, or a refusal**: a new one goes in the table in the design record.
**Anything new a `BoxTree` lists in document order is spliced in
`buildSubtrees`**, or a subtree build leaves an entry of the old
subtree, or none of the new. A root is in the document's own tree and in no
slot (`inLightTree`), so a change in a shadow tree is built with the host
around it, and a root may hold a host: **anything in the splice that asks
what a root held, or whether an element is still drawn, asks of the flat
tree** — through a host (`connected`), into its tree, and past what it
holds and no slot takes (`outOfFlat`), which keeps a place in the document
and no boxes. **Anything new a block's layout reads from
outside it joins `Laid`** — a flex item's `Natural`, a grid item's
`ItemLaid` — and anything that changes what a box's layout reads calls
`forgetSizes`, which forgets the records with the sizes. And
**anything new a pass after the flow moves boxes by is taken off in
`unoffsetHeld`**, or a block kept is moved by it twice. A block whose
layout reaches outside it — what holds a box placed against something
outside it, or a relative or sticky inline broken around blocks — is laid
out every time (`reuseBlockers`). A sticky box is kept with its block:
where it sticks turns on where the block is, so it is taken off by how far
it was moved (`STUCK`) and worked out again after the flow, where it had
made every box around it a blocker — joshwcomeau.com's code blocks each
hold a copy button stuck to the viewport, and its article's grid laid
half its items out again at every layout. An absolute box placed by nothing
of what it is placed against is no such box (`movesWithFlow`): no inset,
and a size and edges of its own, so a kept block moves it where its own
layout would — a link's `sr-only` label is one, and with it every
paragraph, list and aside around such a link on joshwcomeau.com was laid
out at every layout. **Anything new that places an absolute box from
its containing block keeps it out of `movesWithFlow`.** A box is kept
under another viewport height where the layout that laid it out read none
of it (`LaidUnder`, `heightHolds`): a pane's height is a frame's to
decide, after the document's first layout, and the next layout laid out
again every block, flex item and grid item the first had. So **anything
new a layout reads of the viewport's height sets `readViewportHeight`**,
as `containingRect` does, or a box kept under a new height is laid out as
it was under the old one. A box is kept at any viewport width: only a box
placed against the initial containing block reads one (`containingRect`),
which is a blocker, as all around it are, and a `vw` is a style's, whose
restyle forgets what it moves. Compared, every step of a window's edge threw
away every kept layout there was, and a mail page laid out 13,000 boxes for
4px, most of them at the widths they had. So **anything new a box's layout
reads of the viewport's width makes it a blocker**. A block laid out earlier
in the same layout is kept too, moved and no more (`reuseLaid`): nothing the
passes after the flow put on is on it yet, and its ink is new, so it is in no
`reused`. A flex box lays out what it holds at each size it asks about, one
inside another, and that list was laid out ten times a layout at one width.
A layout that stops keeps none, which may have cut it short lower down. A
hover's or a focus's build is seeded with its reach, as a frame's is.
`test/html/subtree-build.test.ts` holds a subtree build and the layout
after it to a whole build, box, line, list and style, over generated
documents; `SUBTREE_SEEDS` sweeps more of them, and `SUBTREE_FROM` starts
at the one that failed, and `MOVING_SEEDS` sweeps documents of sticky,
relative, transformed and scrolled boxes in blocks a layout keeps.

**A flex box's min-content width is added up where it can be, and by one
rule whichever way it is found** (`exactMinContent`, `exactItems`,
`exactContribution`, `itemAtNarrowest`): along a line that does not wrap its
items' side by side and the gaps between them, along one that does and down a
column the widest, from each item's words, widths and edges, with no layout of
it. A probe at no width found the same by laying all of it out: a webmail
page's body took 44,000 boxes to find, a strip of 2,499 senders among them,
twice a load. It answers or it turns down, and null is the probe, as a grid, a
table and an edge that is a percentage of the room are. **One refusal costs
everything around it**: a flex box with one item the walk turns down is probed
whole at no width, its other items with it. A box under size containment is
its `contain-intrinsic-size` or none (`exactInner`), as `intrinsicWidth` has
it; turned down, CodeMirror's `contain: size` layers had its scroller probed,
and every wrapping line of the editor laid out a character a line, four times
the suite's time. So a refusal is for what no rule here says, never for what
is merely unusual. Three things are
load-bearing. **A box no layout has reached has no lines**, and reads as nothing
(`layoutSerial` 0): a flex box asks about an item before its first layout. So
is a box a restyle gave other lengths in place (`forgetLayout`) or a block set
again in a face that came (`forgetSizesIn`), whose last layout says the word
and the padding of before.
**What a layout that stops set aside is not in `children`** (`stopping`), and a
size measured without it is kept for the box's life. And **what it answers is
held to Chromium and not to the probe** (`test/html/min-contents.ts`, every width
Chromium's, written by `scripts/conformance/min-contents.ts`). So **anything new
it answers joins that document**, whose cases are sized boxes rather than text,
and regenerated rather than written.

**An automatic minimum asks only whether the content is wider than the
item** (`boundingWords`, `lineHoldsItsWords`): along a row, where nothing
works a minimum out of it, a line laid out within its box, cut by no
`text-overflow` and by no `break-word`, answers for its words with its
width, so its paragraph is not laid out again a word a line. What that
comes to is an upper bound, and nothing keeps it: where it is no wider than
the item the item holds, and where it is wider the box is asked again
without it, since a line held within its box may be what is wider and no
word. Speedometer's TipTap is a book in a flex item whose controls hold
icons, which make what the item drew no answer, and every step laid the
book out a word a line: a third of what its steps took. **Anything new that
keeps a min-content width asks that `wordsBounded` is off**, or a line's
width is kept for a word's.

**What an item gives is Chromium's, and not quite what CSS Flexbox 9.9.1
says** (`itemAt`, by way of `itemAtNarrowest`). Its width, or its content at its narrowest. A basis
that is a length then has a say along a line that does not wrap: an item that
may not grow is no wider than it, and one that may not shrink no narrower. Then
its limits, its automatic minimum among them, which matters only there, since
a basis is what can take it under its content. A basis its content sizes has
no say, so `flex: none` gives what `flex: 1` does and not its widest; nor has a
percentage, of any `calc()`; and along a line that wraps no basis has any, where
9.9.1 has it cap and floor there too. Read each of those off Chromium, in a
small document, before changing one: 1,261 of them agree.

**A walk at the narrowest asks each box for its own narrowest**
(`narrowestOf`), and reads no width a layout gave it. That was the fault in the
probe, which laid a box out at no width and read what came of it: an item that
may not shrink is laid out at its widest, one that grows at its share, and
anything inside a least width at that width, so a nested `flex: none` gave its
widest, and a child `width: 100%` a percentage of a least width that was no width
of its own. A flex box is asked of its items, with no layout of it, and a box
laid out at no width is read as it was, so that a level of nesting does not
lay out again all it holds. A grid is no such box: it has a flex box's
`display`, so ask `flexItems`, and it is as wide as its last layout's tracks.
Only what has lines of its own and was laid out
wider is asked of its words or laid out at no width. **What a walk lays out is forgotten around it**
(`forgetAround`): the layout after the probe keeps what around it has not moved,
by `Box.layoutSerial`, which would leave it at no width.

**A flex box's max-content width goes by the same rule** (`itemAtWidest`, in
`intrinsicWidth`'s `atWidest` walk), with an item's content at its widest for
its size and at its narrowest for its automatic minimum. It is Chromium's, read
off some 180,000 small documents, and again not quite 9.9.1's: there is no flex
fraction in it, so `flex: 2 1 40px` beside `flex: 1 1 40px` is their contents
side by side. A basis has its say along a row that wraps as well as one that
does not, all its items being on one line at its widest, and such a row is no
narrower than its narrowest (`widestInALine`), which only a basis under its
item or a margin that takes room back can reach. A column that wraps is as wide
as each line's widest side by side (`COLUMN_LINES`), which a layout has to say.
The size an item starts its line at is what a basis says, its automatic minimum
in it (`start`), so a basis under what a percentage squeezed away raises an
image to its natural width and a basis of nothing does not. A basis of `auto`
is a width of its own, which shows only there. And an item with a ratio takes
what it makes of its height for a width, its limits through the ratio before
its basis has its say, and is no narrower than its content unless it may be,
where its content is its size and no basis has taken it under that.
Eight things are load-bearing.

- **A layout with no limit on its width says an item's widest only where it
  laid the item out there.** One with a basis of a length it laid out at that.
  So `widestOf` reads what the flex box's own layout measured (`MAX_CONTENT`),
  asks a nested flex box of its items, and lays out only the rest, once in the
  item's life; an item down a column laid out with no limit is read as the
  column measured it, or as it was laid out. An item's automatic minimum is
  asked only where a basis took it under its content, and not where its lines
  say it is no wider than the basis at its narrowest (`narrowerThan`, over
  `wordBound`'s strict form, which refuses a percentage and what is not a
  flow). So no leaf is laid out twice for it, and box layouts come to what they
  did: measure that again before making the walk ask more, on sized boxes as
  well as text, since a line of words answers `exactMinContent` with no layout
  and a line of inline blocks does not. Sent through `widestOf`, every item down
  a column cost half as much again of every layout of a nested page; laid out at
  no width for its minimum, a row of inline blocks in a basis made half as many
  layouts again, which pages of text never showed.
- **A block at its `max-width` may have wrapped**, as one a `calc-size()` of
  `auto` held to a width may, which what it drew does not say, and its width
  says nothing of its content: `max-width: 7px` around nothing
  is no width. A line that wrapped says the content is wider than the limit, with
  no layout of it (`softWrapped`), so a long article in a flex row is not set
  again at no width; only one that drew less and did not wrap is asked
  (`widestOf`). A forced break says nothing of the kind.
- **A float is as wide as it shrank to**, which a walk reads rather than what it
  holds (`widestAsLaid`): that was laid out inside the width, a percentage of it
  and all, so `padding: 0 5%` in one came back a tenth wider each level out.
- **A percentage squeezes what is replaced at its narrowest and nowhere else**
  (`compressed`): its content has no size at all there, which a keyword asks
  for as much as anything, and only a least width of a length holds it. At its
  widest, and for its automatic minimum, a percentage is `auto` and it is its
  natural width.
- **What is replaced has one size of its content**, whatever width it has of its
  own, which `contentSizedWidth` reads from the element: laid out to find it,
  `width: 40px; max-width: min-content` was as wide as its width.
- **An item a flex box shrank with no line to show for it may be wider than it
  was drawn** (`seen.cut`): what is replaced, or a width that is a size of its
  content. Taken for what it drew, a box around one read as fitting the width it
  was given, and gave up its own minimum.
- **A wrapped box's lines are Chromium's only past Yoga's `singleFlexChild`**
  (`NO_GROWTH`). Yoga gives the one item that may both grow and shrink, where no
  other may do either, no flex base size, as it fills the box whatever it was,
  and on lines that is where they break: `flex: 1 1 300px` beside `flex: none`
  in a row of 100 stayed on one line.
- **A table's percentage width is `auto` where its containing block has no width
  at all** (`cyclicWidth` of the parent's), and not only where its own came out
  unlimited: under a `max-width` it filled the limit.

`test/html/max-contents.ts` is to this what `min-contents.ts` is to the
narrowest, written by the same script with `--widest`, in a room wider than any
case can use, and some of its cases are around a float, an `inline-flex`, a
keyword width or a table's cell, each of which asks in its own way. Both hold
keyword sizes, ratios and wrapped columns of a height. A generated document that
reads a box's size some way no case does is worth a run of the fuzz behind them
before it is believed: a float around these cases was 561 of 1,500 wrong when
the fixture had none.

**A grid's tracks go by the same rule** (`trackContributions`), which is one
function in Chromium: what an item gives a column is what it gives a flex box
along a line that wraps, at its narrowest and at its widest, and its least width
of its own is a minimum contribution, no less than its edges, `fit-content`
being no size yet (`ownLeastWidth`). What is the grid's own is its rows. Where a
height can reach an item, its columns are sized again once the rows are, and the
rows after that (CSS Grid 1, 12.1, steps 3 and 4): `auto auto` around
`aspect-ratio: 2` beside something 30 tall is 60 wider for it, which the first
sizing cannot know. Chromium and WebKit do this and Firefox does not. Seven things
are load-bearing.

- **A height an item is given is as good as one of its own** (`heightGiven`), and
  its ratio makes a width of it with nothing transferred from its limits (`transferred`):
  a grid's rows, by `percentHeightBase` once they are sized, or the one line of a
  flex box's row of a height it has or is given, through any number of them. A
  column and a row that wraps give none. This holds outside a grid: `display:
flex; height: 4px` around `aspect-ratio: 2` is 8 wide in a float. **Anything new
  that stretches an item where its width is asked joins `heightGiven`**, and
  anything new that turns a height into a width joins `takesHeight`, or the second
  sizing never asks about it.
- **Whether a height reaches a box is asked first, and kept** (`takesHeight`,
  `handsHeightOn`, `TAKES_HEIGHT`): nothing is measured twice but what has a ratio
  a height can reach, so an image of a height of its own, or one `align-items:
center` leaves alone, costs a boolean. A box's own ratio asks nothing of what it
  holds, which is the difference `handsHeightOn` makes: taken for its content's, a
  page of `aspect-ratio` cards laid each out again in every layout of its grid.
  What is measured at a height is kept by that height (`AT_HEIGHT`). Each level of a
  nesting multiplies what is added here, so **hold anything new to a ratio a dozen
  grids deep**, which a first cut laid out 77,722 times where master lays it out
  208: a stretch that laid out a grid to see what moved was two layouts a level.
- **`normal` stretches a ratio down its row for what it gives a column, and not
  always as it is drawn** (`heightInArea`'s `normalStretches`, `stretchesDownOnly`):
  it cannot stretch a box both ways, so one that fills its column takes its height
  from its ratio and overflows its row, and one that does not is as wide as the row
  makes it, which is why `justify-self: start` is 80 by 40 in a row 40 tall and
  `normal` is 500 by 250. A row's height can only reach it the second time round.
- **Only what moved is laid out again**: a second sizing that comes to the same
  columns, with no item laid out to find it and none whose own width takes the rows
  (`widthTakesRows`), leaves each item as it was, its `percentHeightBase` put back,
  so `keptItem` keeps it at the next layout. And the row of a layout that stopped
  stays out of it (`takingHeight`), since its height is of the width before: taken
  in, a drag laid a screenful more of a card grid out at every step. A stretched
  flex box is made definite the same way (`itemsTakeHeight`): laid out again only
  where arithmetic says an item in it would land elsewhere, and a grid as tall as
  it was not at all, having asked its rows already.
- **A grid stays as tall as its first rows made it**, as in Chromium and WebKit:
  the second rows stretch and place its items, which run past it. So `height` comes
  from the first `placeRows` and never the second, and that is deliberate.
- **At no limit a grid is no narrower than at its narrowest** (`atNarrowest`, in
  `GRID_TRACKS`), which is Chromium's alone, Firefox and WebKit having no such
  floor. Its columns at their narrowest make what wraps there taller, and a ratio
  makes that wider than its columns at their widest do, all on one line: a ratio
  beside two words 98 wide in a float, where its columns at their widest are 86.
  Only a grid a height reaches, with an item that comes to less at its narrowest
  (`wrapsNarrower`), pays for that second layout.
- **A walk can be the end of a layout now**, where it was the middle of a probe: a
  second sizing that moves nothing lays nothing out after it. So what a walk does to
  a box it leaves as it found it, `lentEdges` for the edges a ratio is read with,
  and the item's own edges put back after it. A probe of a grid is of its tracks,
  and a least width of its own does not stretch them (`layoutSubtree`'s
  `measuring`).

Two more came out of it that are plain layout, and were wrong in any row. An item's
automatic minimum has the percentages in its padding in it (`leastAcross`): they
are of nothing as it is measured, and of its flex box as it is held, and a measure
leaves them of nothing for `autoMinimums` to read. The minimum applies to an item
of a keyword width as to any, and to a fraction of a pixel, where it was half a
pixel short. And a replaced item stretched across a column narrower than it lets go
of the height it was held at (`keepRatios`), its ratio having made another.

The fixtures hold grids at both ends, around each case and among them, with
`line-height` set: a line's height is a platform's fonts' where nothing sets it,
and a ratio makes a width of a row. What is left came to 4 of 19,200 generated
documents, each a ratio or an image in a row inside a row that wraps, or inside a
column, whose heights the second sizing does not follow all the way down. And
Yoga's, which is no grid's: a column that wraps breaks into lines by its items'
bases, and at no limit on its width an item's automatic minimum comes too late
for that, so a wrapped column with a percentage of nothing for a width and a basis
under its content can have a line too few.

**A probe takes a block it laid out before in the same room for what it
came to then** (`Stand`, `STOOD`): how far down it reached, the margin it
left hanging, and what a walk of it read (`intrinsicWidth`), noted as it
is laid out (`standAfter`) and dropped with its sizes (`forgetSizes`). The
block is not laid out, and is where the last layout put it, so the layout
after the probe keeps it (`reuseLaid`). A webmail page's content pane is
held to its least width, and a spinner coming into its footer had every
message in the list laid out again at no width, at none at all and at the
widths between, and the layout after could keep none of them: 12,672
boxes in the harness where it is some 600. Four things are load-bearing.
**Anything new a walk reads of a block in a flow joins `Stand`**, or a
block that stood answers with less than one laid out. **A layout a block
stood in is partial**, since that block is where another layout put it,
and only a probe keeps one (`LAID_OWN`'s and a flex item's `Natural`'s
`partial`), and a probe that keeps one counts it (`keptPartial`), which
makes the layout around it partial too: **anything new that keeps a box's
layout within a pass refuses a partial one outside a probe**, or a block
is drawn where a probe found it. **A walk at the narrowest reads nothing
of what a block stood for** (`narrowestOf`), which is what a layout said.
A table stands for nothing, which the pass keeps at a width it laid it out
at already (`kept`): standing, it left the layout around it partial, and a
table in a table's cell was laid out again at every level. And **the
shrink-to-fit probe takes none** (`standsOff`): its caller reads the
words of what it laid out (`wordBound`). `PROBE_SEEDS` sweeps more
documents of what a probe measures in `test/html/subtree-build.test.ts`.

**A change a refresh is told of that is lengths alone keeps the boxes,
and its layout repaints what it moved** (`_restyleInPlace`'s `lengths`,
`_layoutOwed`, `_claimLaidOut`). A box's lengths and a flex item's grow
and shrink factors (`LENGTH_FIELDS`, `BOX_LENGTHS`) are taken in place,
and not a text's size, whose `rem`s a build follows; a box laid out
apart from all around it is taken the same way, and goes to a frame's
build (`_rebuildFrame`) only where a restyle in place refuses it. Apple's
hero is an absolute box its script sizes at every step of a scroll, and a
frame's build was six times a layout's cost for it. The
document is laid out at once, and each box's place, size, lines and
marker before it (`_laidShapes`) say which it moved or reshaped
(`reshaped`): their ink before and after, cut to what the pane shows, is
claimed, and the whole element where the document is another size, a box
around a change is drawn through a matrix, or more changed than a few
rects hold. Core's measure of the element, which a layout owed to the
frame asks for, claims all the element shows before and after — so a
layout that knows what it moved does not wait for it. A playground's
divider sets its panes' `flex` at every step of a drag, and each step
built the panes and repainted the whole article in view. **Anything new
a layout can change in how a box is drawn, besides its rect, its lines
and its marker, joins `reshaped`**, or a refresh leaves it drawn as it
was.

**A box is laid out where it stands, and what its layout keeps stays there**
(`layoutSubtree`). A flex or grid item, a table's cell and what a probe
measures were laid out at the origin and moved to their place, and a move
walks all a box holds (`translate`): what a layout kept was moved to the
origin of each box around it and out again, level by level. A webmail page's
strip of senders, some 12,900 boxes in some twenty flex boxes, was walked some
60 times a step of a window's edge to land where it was, and that halved the
widths a drag painted a second. Standing, a box that stays moves nothing, and one that goes
elsewhere moves once. Three things are load-bearing. **Nothing a subtree's
layout reads may be a position**: what it holds is read from its corner, as
`contentBottom` reads it and a baseline less the box's `y`, and anything new
that reads back what a layout decided does the same. Holding every subtree at
a far origin through the suite is how to look for one that does not. **What
stops a layout (`until`) is said from the box being laid out**, and not from
where it stands, which a probe of what is around it may have left anywhere:
read from there, a drag's layout set aside all of what could be seen. And
sums come out in other last bits at another origin, so **places are compared
to a millionth of a pixel**, as `SAME_PLACE` compares them, never with `===`.

**The passes after a layout that keeps blocks walk what they move, and
the walk of the ink keeps the rest's** (`Blockers.moved`, `KEPT_INK` in
`paint.ts`). A box the passes after a flow move, or move what it holds —
a relative box with an inset, a sticky one, a transformed one, a scroll
container (`movesAfterFlow`) — is in `moved` with every box around it,
and `unoffsetHeld`, `applyRelativeOffsets`, `applyScrollOffsets` and
`restickAll` go down it alone. The walk of the ink records, for a block
outside it that it reached from a box inside it, where its border box was
and how far it reached, and a later walk keeps that block's ink where a
layout kept the block or one around it, its border box is where it was,
and no sticky box is around it (`frontierBounds`). With the sticky boxes
kept, a bare layout of joshwcomeau.com's article went from 4 ms to 0.8.
A block it cannot keep it walks with the records still held, down to the
blocks the layout kept in it: a menu shown in a page's header lays the
header's parent out again, and walked with nothing held, every toggle
walked every box of the page.
Three things are load-bearing. **Anything new that makes a box one the
passes move joins `movesAfterFlow`, and anything that makes one so in
place calls `noteMoving`**, as a restyle in place does, or a layout that
lays the box out again leaves it where the flow put it. **Anything new
that moves boxes or changes their ink outside a layout walks the tree's
ink whole** (`computePaintBounds` with no `KeptInk`), which makes every
record stale, **or walks what moved, where what moved is in `moved`**
(`boundsAfterMove`), or a later walk keeps ink of where the boxes were. A
sticky box the pane's scroll places is one such walk, and why no ink under one
is kept, and a box a transform moved in place is the other (`inkAfterMove`).
No walk reads a record of what is in `moved`, which is every box around what
moved. A record inside it says where the block stood, so it goes by itself
where the block stands elsewhere, and is right where it stands there again:
ink is in a block's own coordinates. Every other record is of ink nothing
moved, so a walk of what moved leaves them: stale at each frame of a mail
page's spinner, all of them sent the layout after down its 12,000 boxes. A
restyle in place that only moved boxes walks those and the boxes
around them as far as they have to grow, and gathers no layers, since
`movable` lets through no change of a stacking context: that spinner, turning
at the foot of a list, walked all 13,000 of the page's elements at every
frame. What is around it stays as large as it grew, which a culled paint takes
as more to draw, never less; a box on a line goes from its block, whose lines
say how far it reaches past them (`LINE_INK`). And **a text or a
break carries its element's style and is no box of its own**: no pass
moves it, and no scroll places it (`stickyBlock`). Taken for a sticky
box, a sticky element's text was held where its rect had drifted to, and
the ink around it grown to reach it.

**A page that writes a few styles at every frame costs what they reach.**
YouTube's watch page writes a `transform` on three bars of its progress bar
and its scrubber at every frame it plays, and a length on one, in a list it
scales by `scaleY(.6)`, over 10,000 elements: each frame scanned the
document for its sheets and scripts, walked the ink of all of it, laid each
block of `#primary` out twice, compared every box before and after the
layout, and repainted the window. 110–130% of a core in a `<Frame>` pane,
which starved its `<video>` of frames. Five things keep it to the bars, and
`a player that writes its bars at every frame` in
`test/html/refresh.test.ts` holds each, a case apiece in its assertions.

- **A refresh keeps the scan where no change is to what it reads**
  (`HtmlSource.touch`'s `changes`, `changesFacts`): an attribute of an
  element the scan reads none of, an `<input>`'s but its `type` and its
  `src`, a text in no `<style>` or `<title>`, and a child put in or taken
  out that holds nothing the scan reads (`holdsFacts`) — a list a script
  fills a row at a time, and a checkbox ticked, scanned the whole document
  at each, a sixth of what Speedometer's TodoMVC steps took.
  **Anything new `scanElements` reads joins `FACT_TAGS`**, or what reads it
  in `changesFacts` and `holdsFacts`.
- **`boundsAfterMove` works out whole a box around what moved whose bounds
  are not what it holds** (`boundsNotHeld`: a matrix, a filter, a clip
  path), and goes on up from it, where it gave up and the tree was walked.
  A set of boxes that all moved first shares `done`, so what one worked out
  whole ends the walks of the rest.
- **What an owed layout moved is claimed through the matrices around it**
  (`_claimLaidOut`, as `inkOf` places ink): nothing around a box claimed
  was laid out other than it was, and a matrix of the plane is its box's
  style and rect. Only a box out of the plane around it still repaints the
  element.
- **A block handed another percentage base is kept where it reads none**
  (`reuseLaid`, `readsPercentBase`, as `keptNatural` has it): a stretched
  flex item is laid out before its height is definite and after, and the
  base it hands its blocks differs between the two.
- **An owed layout of lengths taken by boxes out of the flow lays out those
  boxes alone** (`apartRoots`, `layoutApart`), since such a box moves
  nothing else (CSS 2.1, 9.6): each against its containing block where the
  passes after the last layout left it, with those passes done for what it
  holds — its translation, the relative offsets and scroll offsets in it —
  its ink carried up (`boundsAfterMove`), and only what it holds compared.
  The document's layout kept every block beside the bars' path and moved
  it, 1.7 ms a frame at 8,753 elements and 2.7 at 24,593; alone it is the
  bar, 0.15 ms either way. Not where the tree has anchors, or a container
  around one is scrolled from its start, whose offset a layout keeps within
  what it holds and so moves all of it; and `layoutApart` answers null, for
  the document's layout, wherever a box's layout reads more than its
  containing block or an offset moves something between the two. **Anything
  new a layout does after the flow is done in `layoutApart` too, for what a
  root holds**, or a length a page writes on a box out of the flow leaves it
  undone.

**A build of subtrees that took out and put in only boxes out of the flow
is laid out the same way** (`_apartBuilt`, `layoutApart`'s `made`). A box
positioned absolutely or fixed is a rebuild root of its own where its parent
lays out no lines and holds no anonymous box (`placedApart`), so the build
stops at it rather than at the in-flow block around it; and where every box
the build replaced and every box it made is such a box, nothing around them
is forgotten (`_forgetOwed`) and the layout lays out the new ones alone,
each placed where the flow put the box it replaced (its `staticPosition`,
in a block) or by an inset on each axis. NewsSite's navigation opens a
`position: absolute` list and turns the bars of an arrow beside it fifty
times a step, and each built the label around the bars and laid out every
flex row of the bar. Three things are load-bearing. **What is left to be
forgotten is forgotten before any layout of the whole document**
(`_forgetMade`), or that layout keeps the block around a new box and never
lays it out, since a kept block's boxes out of the flow are counted and not
laid out (`keptPositionedIn`). **The ink is worked out whole after it**
(`computePaintBounds`), not carried up as a length's is (`boundsAfterMove`):
a box taken out, or made smaller, leaves the boxes around it inked as far as
it reached, and paint's lists of their children (`buildChildIndexes`) still
holding it. And **a new box with nothing to place it by is refused**: in a
flex box or a grid, where its own size places it, it needs the insets.

**The order of the layers is worked out once for a tree, and a build brings
it up to date** (`LAYERS_HELD`, `stackAfterLayout`, `carryLayers`).
`hoistNegative` and `stackLayers` read styles and the tree's shape, which no
width moves, so neither walks a tree a layout laid out before: at each of a
drag's layouts, `hoistNegative` walked all of a mail page's 14,800 boxes and
`stackLayers` 4,100, some 3 ms of layouts that laid out 500. A build of subtrees carries them to its tree: nothing to do where
nothing it took out or put in is in a list, and otherwise the stacking contexts
around the splice, and each new one in it, gather what they hold at the next
layout, once it has said which boxes hold layers (`Box.holdsLayers`), each
leaving the contexts in it as they are. That page's spinner is built again in
its button at most steps of a drag, and the button is a context of a few boxes.
Five things are load-bearing. **What a layout decides that either reads is
in `layerMarks`**: a box past a clamp point (`clampBox`, `unclampBox`), which
no list holds, and a cell's clip (`clipCell`), which a layer is under; a layout
that moves it walks the tree, and `ellipsizeLines` says only what its cut hid or
showed that it had not. **So is a box set aside**: `stackAfterLayout` is told
`cut`, walks what the layout left, and what it finds is held by no later layout.
**What a restyle in place changes that either reads is `HoverChange.order`**,
which walks the tree there (`reorders`); every other field they read falls to
the end of `hoverChange` and builds the boxes, so anything new taken in place
that makes a box a layer, a context or a clip sets `order`. **What no context's
lists say is walked for** (`carryLayers`' `reached`): a box in the top layer and
an inline box that is a layer, whose lists are the tree's, and a context under
what a clamp hides, which no walk reaches. And **`LINES_APART` is by a block's
lines**, which a layout makes new, so it is the one part noted after every
layout, from the inline boxes the last walk found (`noteApartLines`).
`treeLines` holds the lists to a whole build in every fuzz that calls it, and
`LAYERED_SEEDS` and `LAYERED_FROM` sweep documents of nothing else.

**A stream's chunk is a change the parser tells of, and builds the ends of
what it touched** (`HtmlSource.takeAppended`, `_parsedChanges`,
`ChangeScope.tails`, `tailRoot`, `runTail`, docs/prd-subtree-build.md). The
parser records what a chunk does — the nodes it put in, each at the end of
what holds it, the texts it wrote on to, the attributes a second `<body>`
set — and those are the change records a `refresh` is told, scoped as an
append reaches: the new nodes, `:last-child` and its kin of the children
that were last, every child where a rule counts from the end, `:empty` only
of a holder that held nothing. A holder's boxes then differ from the first
child the chunk touched on, so a **tail** of it is built: its box stays, and
its children after the last block-level box of its own before that child are
built after a stand-in block, as the fix-up has them after it (`ranBefore`,
from the first blocks `RAN_FROM` keeps by the holder), from where that box's
line ended in the text (`textAfterBox`: the text ranges, and past them what
the fix-up dropped from the box). A build apart makes no counter it did not
make (`CounterScopes.detach`), and counts otherwise than it did only where
nothing kept after it reads a name it changed (`countedNames`): a quote, or
a counter made before it or around it (`countsAcross`, by the nearest reset
of its name) — at the document's end, nothing does, and an `<ol>` after it
makes its own `list-item`: Apple's footnotes, after a section with a `<ul>`
in it, made every change to a section a build of the whole page. And a root
that does what it did to the counters and the quotes around it (`countedBy`)
leaves what comes after it as it was, whatever it holds: Wikipedia's
references are numbered, and a change to any section with a list in it built
the whole article. **Anything new a box reads of a counter joins
`countersOf`, and anything that changes one joins `countedBy` and
`countedNames`.** Where every root and tail ends the document, what the build
lists, its text and its styles are spliced at their ends (`atEnd`), the
element keeps its index of first boxes and its reuse blockers
(`carryBlockers`), and the layout after it walks no kept block to take its
offsets off where nothing in the tree is offset (`LayoutContext.offsets`).
Seven rules hold it up. **Anything new the parser does to the tree is
recorded, or marks the record unknown**, as a body taking in what went
before it and a shadow root attached do — a chunk the record cannot say
restyles everything. **State the builder carries across siblings is at a
known value after a block-level box in the flow, or a tail refuses**, as it
does for a root. **Anything new a `BoxTree` lists in document order is
spliced at the end as well as in the middle** (`atEnd`'s branch). **Anything
new a layout keeps on a box that names a place in the document's text moves
with the text** (`shiftLines`, which moves a kept block's lines and their
span maps): a build that lengthens the text before a block a layout keeps
had left its lines pointing at the old text, and an inline box's fragments
were found on no line. A line with no text on it says 0, which is no place
(`firstPlaced`), and stays 0; `treeLines` holds every line's place and what
its span map answers to a whole build's. A float or a box out of the flow
holds the space before it from its line's end only where it pushed text
(`after`'s `held`), so **a root or a tail in one whose text comes to some, or to none, is
refused where a line may have begun before the box** (`mayFollowSpace`):
the space outside it is another. **A drawing kept from before is
drawn again where a chunk brings an id or writes into a drawing**
(`namesAnew`), since what one names may be what came. And **nothing a tail
needs is noted on every box a build makes**: two fields more on `Box` were a
fiftieth of a document's first paint, and a map with an entry for every
block a fiftieth of every whole build, so what a tail reads is worked out
where it needs it, or kept by the few boxes it is about.
`test/html/subtree-build.test.ts` feeds generated documents and fragments a
chunk at a time, cut inside words, tags and attributes, and holds every step
to the same chunks styled, built and scanned whole; `STREAM_SEEDS` sweeps
more of them, and `STREAM_FROM` starts at one.

**A subtree that counts as the run it replaces did reads what that run
read** (`COUNTER_READS`, `CounterScopes.detach`). A build apart knows nothing
around it, so a list item's number, a `counter()` of a name made outside, a
`counters()`'s outer instances and a quote's depth each refused it, and the
build widened to what was around them, which read the same, and gave up: a
sheet arriving on Wikipedia's X Window System article built 138 roots, then
58, 58 and 57, and then the whole document, and a change to a reference's
text built the whole document every time. Every read is kept by the box it
was for, and a build apart reads them back in their order where it cannot
work one out, so that change builds its item: 79–146 ms there and 24–38 ms
here on that article, and 182–283 ms and 53–72 ms on an article of 7,100
elements, whose worst went from 626–2,911 ms to 133–258. Four things are
load-bearing. **What it read so stands only where it counts as that run
did** (`SubtreeBuild.outside`, `countedBy`): the same changes in the same
order, nested alike, start and end with what is outside where that run's did.
Where they differ the build is thrown away. **So `countedBy` says everything
a run does to a counter**: its nesting, since a reset reaches what its box
holds or what is beside it, and what it read, since a caption the fix-up moves
was read in another order than its boxes have, and which of its boxes have style
containment, which keeps what they hold from counting on what is around them.
**Anything new that reads a counter or a
quote's depth goes through `CounterScopes._answer`, on a path that ends in
`_noteReads`**: a read a box does not keep is out of step with every read
after it in its run. And **a read is answered by its kind, and never of a
name something before it in the same build counted otherwise** (`touched`). What cannot be answered is built from what makes the counter
(`makerAround`), the nearest box around that resets it, in one try: the end
of what holds it and its parent read the same. Where nothing around does —
the document's counter, a sibling's, whose reach no build apart can say, a
quote's depth, a `counters()` (`EVERYWHERE`) — the whole document is built at
once, and that goes for a kept box after it that reads another number too.
The tries over a load came to 556–1,337 ms on that article and come to
15–76. `test/html/subtree-build.test.ts` holds each case to a whole build and
to how many tries it took (`COUNTED`), and the fuzz has numbered lists,
reads and quotes in its documents. **What a counter's reach depends on is
what is around it, so nothing may turn on the reach but where it is read
from** (`_answers`): style containment asked whether a reset reached its
element's siblings, which a build apart sees no outer counter to decide, so
a `<ol start="7">` with `contain: style` in a list numbered from 1 built apart
and from 7 whole. What such an element resets is outside it for what counts
inside it, as all three engines have it, whatever its reach (`_counted`), and
a `list-item` it resets is its own and in it, as Chromium and WebKit have it
and Firefox does not (`reachesSiblings`). Where the engines differ on what is
read there, a reset read before anything counts and one read beside it, this
is Chromium's.

**A script's child put in or taken out builds the end of what holds it
too** (`ChangeScope.ends`, `changedFrom`): from the first child it put in,
or what its record says was after what it took out, or past the last,
where the record says where — a tail holds a child, so one past the last
is built from the last (`_subtreeRoots`). A webmail page puts its popups at
the end of its `<body>` and takes them out, and each built the whole
document: 1.1 seconds in the harness where it is 0.1. Three things are
load-bearing. **The end of a flex or grid box is built as a block's is**
(`tailRoot`'s `items`): each of its children is an item of its own, and
nothing of one before a tail is carried to it. **A block's is built from
what every build notes of its wraps** (`RAN_FROM`, `ranBefore`): what ran
before a block, inline-level content and white space a wrap dropped, is
what a tail is fixed up after, and a wrap says it of no box. Noted for a
stream's builds alone, a document handed over whole built the whole page
for every child put in a `<body>` with a wrap in it, which is Apple's. And
**a tail's
styles go before what follows its holder** (`placed`): a script's tail may
hold what it moved there from before, styled where it was, where a
stream's held only what came. The subtree fuzz hands on where its
children came and went half the time, and builds such tails. The root
element's end is built as a block's is, and the fuzz puts children after
the `<body>` and takes them out: Apple's scripts put a probe of the
viewport there at every step of a drag, and `TAILS_REFUSED` had named
`html`, so each built the whole document.

**An image's source is chosen where the viewport is known, and stays
chosen.** An `<img srcset>`, or an `<img>` in a `<picture>`, is chosen in
`_update`, for the width the boxes are about to be built at
(`srcset.ts`), and not as the markup is read: `facts().pictures` keeps
them out of `_sweep`. Two things there are load-bearing. A choice is made
again only when what it turns on moves — the width, the height, the
scale, the scheme — or its attributes change, and never because an image
arrived: `pick` prefers a denser candidate already asked for, as Chrome
prefers one it has cached, so a choice made again on an arrival would
trade one element's image for one another element asked for. And a choice
that changes what an image shows is taken into its box in place
(`_showInPlace`) — the size the source gives at its density, what the
boxes around it measured of it forgotten (`forgetSizes`) — and laid out by
the layout the width's move asks for anyway, which stops where what can be
seen ends: a stale layout would lay out whole. BBC's images are `w`
candidates with a `sizes` in `vw`, so each showed the candidate it showed
at another density at every step of a drag, and the boxes were built for
it. Only a choice that sizes an image by another `<source>` now builds,
keeping every style but that image's. Either way it **leaves `_sizes`
alone**, as a `vw` does: core asks a document
its height at a resize's old width as well as its new one, and a cleared
cache laid it out three times a frame. That is sound because the size a
width comes to is the same whichever candidate it holds — a `w` one is as
wide as `sizes` says, an `x` one its pixels over its density — and an
arrival, which can change it, clears the cache as it always has.

Two more things a choice decides, and each has a rule. **The `<source>` it
took sizes the `<img>`** where it has a `width` or a `height` (HTML's
dimension attribute source), so the cascade asks for it
(`Cascade.dimensionSource`), and an `<img>`'s presentational hints are no
longer a function of its own attributes. That is why the style-sharing key
carries the source's two attributes, and why a choice that takes another
source hands its `<img>` to the build to restyle (`SourceChanges.restyle`)
rather than keeping its style: two images written alike in two pictures
shared one style, and a resize across a `media` kept the old one. Anything
else that makes a hint read past its element joins the key the same way.
**An image whose `sizes` is `auto` is picked after layout**, from its
content width (`chooseLaidOut`), and where that changes what it draws, the
boxes are built and laid out once more, in the same `_update`. That
terminates only because HTML's UA sheet gives such an image `contain: size
!important`, so its width is no candidate's to change. That is also why the
cascade has a UA `!important` origin over the author's
(`Origin.UserAgentImportant`): a page's `img { contain: none }` would let
the second layout move the width the pick was made for. And it is why
layout reads a replaced box's own size through `ownIntrinsic` alone, which
answers the contained one: the flex item's basis and cross size read
`box.intrinsic`, and an auto image in a flex row took its height from the
candidate's ratio.

**An `image-set()` is chosen as the style is computed, and a choice at
another density is not a string.** A cascade is made for one scale, and
its lengths are device pixels already, so `imageSetOf` (`css/style.ts`)
picks an option with `pick` there, and a style computed for another
display is computed again with the choice. A url chosen at 1x is the url,
as `url()` writes it; at any other density it is `{ url, density }`
(`UrlImage`), and the density is its size (`atDensity`). So **anything
that reads a layer's image — a background's, a border image's, a mask's,
a marker's — asks `urlOf`, `densityOf` and `gradientOf`**, and never
`typeof image === 'string'`: that test passes a 2x image over silently,
and its negation took one for a gradient. `decodesImageType` is in
`image-types.ts`, a module that imports nothing, because the cascade asks
it and `resources.ts` reaches the cascade through `svg.ts`. What
`getComputedStyle` answers for `background-image` is none of these: the
choice drops the options, and a gradient its direction as written, so it
is serialized from the layers as they were written
(`backgroundImageText`, `computed.ts`). **Anything new that sets a
background's layers sets that field too**, or a page reads the image the
declaration before it set.
A gradient reads back as CSSOM writes one through one writer,
`gradientText` (`css/image-text.ts`), for `el.style` and
`getComputedStyle` alike: the parts before the stops in the grammar's
order, defaults left out, and the colour interpolation method left out
where the stops would have it. Only the computed value holds its lengths
in pixels, and only the cascade knows an `em`, so the field keeps the text
with its relative lengths resolved (`absoluteImageText`) and the rest is
worked out as it is read. **Anything new that writes a gradient back goes
through `gradientText`**, or `el.style` and `getComputedStyle` disagree on
what one is.

**`zoom` is in every length a style holds, as Blink keeps it.** The
cascade sees the parent at the element's own zoom (`zoomedBy`) and resolves
its units at the display scale times the effective zoom
(`ComputedStyle.effectiveZoom`), so layout and paint read zoomed values and
never ask. Two things are load-bearing. **Anything that turns a CSS pixel
into a device one outside a style's lengths multiplies by the box's
`effectiveZoom` as well as the scale** — an image's natural size, an SVG's
user unit, a frame's mount, a container query's lengths — and anything that
answers a page in CSS pixels from a style divides by both, as
`cssomStyle` does. And **a length a child inherits is rescaled by its own
zoom**: one added to `INHERITED` that holds a length joins `zoomedBy`, or a
zoomed child inherits it at its parent's size. That holds for what only an `inherit` takes as
much — a corner, a scroll margin, a shape, a rule's width, which `zoomedBy`
scales too — and for an initial value that is a length: a `medium` width a
zoomed element leaves as it is, or names with `initial`, is 3px at its zoom
(`initialAtZoom`), where the initial style is at the display's scale alone.
**Anything new that keeps a length in a field that does not inherit joins
`zoomedBy`, and one whose initial value is a length joins
`ZOOMED_INITIALS`**, or `zoom` reaches it only where it is written.

**What `getComputedStyle` reads of a box is what layout used** (`_usedBox`,
`usedMargins`), for a `::before` and an `::after` as for an element. A
margin is read from the box, which layout resolved against what it laid the
box out in: worked out again from `box.parent`, a box in an inline box read
none, a grid item a share of the grid and an absolute box a share of the
wrong block. Four things are load-bearing. **What a box does not keep is
noted beside it**: `placeBlock` shares room out to a block's `auto` margins
and leaves `marginLeft` and `marginRight` as they were (`AUTO_ROOM`), and
`marginBottom` carries what hangs from the box for the next sibling to
collapse with (`bottomStrut`), so anything new that gives a margin room
tells `usedMargins`. Yoga shares room out to a flex item's `auto` margins and
tells no one, so they are worked out from the item's line once the items are
placed (`noteAutoMargins`, `FLEX_ROOM`), and only in a box with one: along it
a share of what the line leaves free, and across it what the item leaves of
the line. A line is found from where Yoga put its items (`itemLines`), and a
row that wraps has the height of each worked out (`rowLineSizes`), so anything
new told to Yoga that moves an item along a line or sizes one is read from the
node there, as a baseline's margin is. An inline box keeps no rectangle, and an
offset moves what is placed in it and not the lines it could be worked out from
again, so `positionedIn` notes where a box stands in one (`PLACED_IN_INLINE`).
**An inline box reads as it computes** (`UsedBox.inline`,
`resolvedInsets`), a percentage as a percentage, as Chrome answers for a box
with no rectangle of its own. **What takes the computed value asks a box for
its edges at most**: the frame `getKeyframes()` makes up reads margins and
padding as Chrome does in either read of them, a length as the style under the
animation has it and anything else off the box as the animation has moved it
(`_edgesOf`, `UsedBox.edgesOnly`), and takes the rest as computed. A `::before`
a drag set aside (`heldBack`), which is a width ago where its rules are now,
and one of `display: contents`, whose box only sets its content and is none of
its own (`contentsStyle`), ask no box at all. `_pseudoBoxOf` finds a box for
all of them, so anything new it answers asks the same. And **no box of ours is
not nothing rendered** (`_unrendered`, `cssomStyle`'s `unrendered`): what an
`<svg>` draws, what `content-visibility: hidden` holds and a canvas's fallback
have none here and one in Chrome, and a `box` of null says only that none was
handed in. So `transform` reads `none` where a `display` says nothing renders
the element, or a `::before` has no box, and anything new that reads a browser's
answer for no box asks the same. That is asked only of an element with a
transform: a page reads the styles of a closed dialog's contents by the
thousand, and each read would walk the ancestors.

**A `::marker` reads as its own style, not its item's** (`_markerComputed`,
`Cascade.markerComputedStyle`): its rules', or with none the style it would
be made with, under the HTML sheet's `::marker` rule, a user agent's
candidate (`MARKER_SHEET`) that a `revert` goes back to and an animation goes
over. Its `display` is `inline` inside and `block` outside, as
Chrome answers, and an outside one's size is its box's, `auto` where it has
none. **A pseudo-element a page may name to `getComputedStyle` joins
`computedPseudo`**, or the host hands the element's own style back for it.
**What a marker's rules and animations set is what applies to a marker**
(`markerTakes`, Chromium's `valid_for_marker`): anything new a marker is drawn
by joins `MARKER_TAKES`, or its rule is dropped. And **a marker's animations
run on the `'marker'` target, and a frame builds its item again**
(`_animationReach`'s `markers`): a marker is no box, so no restyle in place
reaches it.

**An alignment is two things, what layout reads and what a page reads.**
`alignItems` and its five kin hold one keyword of each kind, which
`settleAlign`, `settleClamp` and a position option write over; the words a
page reads are `alignItemsText` and its kin, read and refused in one place
(`alignmentText`, whose every answer is Chromium's, `last baseline` on
`align-content` refused among them). So **anything new that writes one of
the six fields for a page to read writes its text too**, as `flipAxis`
does, and **anything that decides whether a value is taken asks
`alignmentText`**, and not `alignKeyword`, which only says what lays a value
out and has none for `safe`. `flexRead` is the same for what `settleClamp`
writes over a `-webkit-box`. `test/html/computed-reads.ts` holds all of it to
Chromium, and is written by `scripts/conformance/computed-reads.ts`:
regenerate it, do not write it by hand. A composed shorthand reads these
longhands from the record and not the fields, or it reads what layout reads.
One sent with them joins `COMPUTED_SHORTHANDS` in the facade, or a page that
copies a style item by item sets it over them. **And what `cssomAt` answers stays a fast
object**, copied at its end into an object a constructor made for its keys
(`fastRecord`), or every `getComputedStyle` of a page takes three times as
long with nothing failing but the one test that asks V8. A literal and the
names added after it come to a dictionary past some 255 keys, whatever the
literal holds, and three PRs a key each crossed that in one batch. The facade reads a property of the parsed
record, and makes its lists only where a page asks for them: built at every
read, they were most of what a read cost a page.

**A box's baseline as a flex or grid item is one answer, its first or its
last** (`itemBaselineOf`, `alignmentLast`, `flexBaseline`, `baselineKind`
in `layout/inline.ts`). A flex box's are its first line's and its last
line's, a grid's its first row's and its last row's (`firstItem`,
`lastItem`), a table's its first row's and its last row's, and a block's
its first line's and its last line's — not an inline block's last, which
`lastBaselineIn` takes Blink's way. Three things are load-bearing. **The
layout keyword for `last baseline` is `flex-end`**, its fallback, so
anything that aligns by a last baseline asks `baselineKind`, which reads
the text, and never `alignSelf` alone. **A flex box's first and last lines,
and its startmost and endmost items, are where they stand**: the top line
and the bottom one wherever `wrap-reverse` stacks them, the leftmost item in
a reversed row, as Chromium takes them, and not the first in `order`. And
**an item aligned by its last baseline is in the group of the row it ends
in**, which a grid's first baseline does not read and its last does. In a
vertical box a `last baseline` lines its items' last lines up by their
central baselines, as a first one does (`dominantBaselineOf`); a grid put
back across after it is laid out (`vertical-lr`) still keeps its fallback,
the end.

**An inline-level box's `baseline-source` picks which of those it sits on**
(`ownBaseline`, CSS Inline 3, 4.1): `first` is `firstBaselineIn`, `last` is
`alignmentLast`, and `auto` is the box's own default, an inline block's last
line's and an inline flex box's first. The legacy rule that stands a block
container that clips on its bottom margin edge is `auto`'s alone, and
`vertical-align` sets the property back to `auto` (`applyDeclaration`), since
it is its shorthand.

**An inline box's `text-box-trim` trims its content area and nothing else**
(`trimmedExtent`, CSS Inline 3, 5.1): the ascent and descent its fragments'
backgrounds and borders are drawn over (`InlineDecoration`), each side to the
edge `text-box-edge` names in its own font (`edgeMetric`, which a block's
trim of its first and last lines reads too), on every line it is on. Its
line keeps the height it had. A line's over side is the frame's top in both
vertical flows, since `reflectFrame` moves lines whole, so in `vertical-lr`
the start trims the under side.

**A multicol container's `text-box-trim` is the columns', and is decided as
they are filled** (`trimmedColumns`, CSS Inline 3, 5.1). `trimTextBox` leaves
a multicol container alone, since the strip is laid out before it is cut:
`fill` takes the trim off the line each column starts with (`trimStart`,
which lifts the column's top) and off the one it ends with (`trimEnd`, which
a line is measured less when the fit is asked), so a line that fits only
trimmed stays. The first column's top is the container's first formatted
line alone (`firstFormattedLine`). Two things are load-bearing. **The
innermost box that trims a side decides it at a break**: the container
trims, a box inside that clones its edges trims, and one that trims the
side and does not clone keeps the line whole, as Blink and Gecko have it
(WPT's text-box-trim-multicol-004 and -005). And **a line a box in it
trimmed already is trimmed no more** (`columnLineTrim` asks
`START_TRIMMED` and `END_TRIMMED`). A row about a spanner trims nothing
yet.

**A block's `justify-self` and a block container's `align-content` are
read from their texts, and the content they move goes the way a button's
does** (`blockJustify`, `contentAlignment`, `centreButton`). A block that
`justify-self` aligns is sized `fit-content` (`fitsContent`) and set in the
slack `placeBlock` has, which an `auto` margin takes first. A container that
`align-content` aligns is a formatting context of its own
(`establishesBFC`), and its content is moved down by `centreButton`, which
is asked wherever a height is decided after a box's layout — so **anything
new that sets a block's height once it is laid out calls `centreButton`**,
as the rule for buttons already says, or an aligned container keeps its
content where its old height put it. `establishesBFC` asks every block, so
`contentAlignment` tests the text for `normal` before anything else.

**A passive property that has a computed form keeps that form in its
record** (`PassiveProperty.computed`, `passive-properties.ts`). `take` is
what `el.style` keeps, the specified value, and the cascade hands what it
took to `computed` with the element's unit context, after `font-size`, so
`getComputedStyle` reads `offset-position: right 3em` as `100% 120px` and
`offset-rotate: reverse` as `auto 180deg`. What the record keeps is what
inherits and what anything reading the record later parses, so **anything
that reads a passive record reads the computed form**: a keyword is a
percentage and an `em` is pixels there. A `<position>` is one value, two,
or four, and its parts are split at the top level (`topLevel`), since a
`calc()` holds spaces.

**The offset properties that run, run in the passive record, an entry at a
time** (`passive-mix.ts`). `offset-distance`, `offset-rotate`,
`offset-anchor` and `offset-position` are animated through the field
`passive` (`animatedFields`), which `interpolateField` mixes entry by entry
in the computed form the record keeps, and which goes over as a whole where
an entry that differs does not run. `addField` adds only the entry of the
property being composited, which the cascade hands it (`prop`): the record
holds every entry the element has, and adding all of them adds what the
animation never set. So **anything new in `MIXED_PASSIVE` parses and writes
its computed form in `passive-mix.ts`**, and anything that sets the record
from an animation re-reads the motion path (`motionAgain`).
`offset-path` runs there too, by the kind of path both ends are: rays by
their angles and where they start, `path()`s command by command made
absolute, and basic shapes as `shape-outside` runs them, which
`interpolate.ts` hands `mixPassive` (`ShapeMix`), since reading a shape takes
the cascade's parser and `passive-mix.ts` imports nothing above it. The
record is drawn from what the element wrote where it can be
(`offsetPathText`, which a browser's rounding would move a hair), so **an
animation that changes the record's path lets that text go**, in the
cascade's `_apply`, or the box is drawn on the path its own declaration
named.

**A computed colour is sRGB, and keeps what it was written as beside
it.** Every drawing context reads a colour field as `#rrggbb` or `rgba()`,
and the field holds that, whatever it was written in. Where its computed
value is no legacy sRGB colour — an `oklch()`, a mix, a relative colour, a
`none` — the style keeps the colour as written in the field's source
(`colorSource`, `backgroundColorSource`, the borders' and
`outlineColorSource`: `COLOR_SOURCES`), and `getComputedStyle` reads it in
the space CSS Color 4 and 5 keep (`colorFormText`): `color(srgb …)` for a
mix in sRGB, `oklch()` as itself. Tailwind 4's whole palette is `oklch()`
and its opacities `color-mix()`, so a page's theme script reads these.
Three things are load-bearing. **Anything new that writes one of those
fields from a declaration writes its source too** (`keptColorText`, null
for a legacy colour), or the field reads as the colour an earlier rule
gave it. **A source counts only while it reads to its field**
(`liveSource`): an animation or a transition writes the field alone, and
its frames read as `rgb()` rather than as the colour it set out from. And
**nothing that draws reads a source**: the common hex and named colour
keep nothing, and cost two string tests.
What `el.style` keeps of a relative colour is what was written, whichever
function names it (`colorSpecified`): read as the legacy colour an `rgb()`
or an `hsl()` came to, a background's `rgb(from contrast-color(blue) r g
b)` was `rgb(255, 255, 255)` in the style, and so computed as one, and one
from `currentcolor` was refused.
Every other colour a colour property is set to is kept in its canonical form
(`colorPropertySpecified`, CSS Color 4, 15.2), as Chromium and WebKit keep
it: a hex, an `hsl()` and an `hwb()` as the `rgb()` they are, a keyword in
lower case, an absolute function's plain components as the numbers they come
to and its calculations simplified, a legacy colour with a `none` in it in
its own form, `rgb()`'s being `color(srgb …)`'s. **A function it reads no
canonical form of stays as written** (undefined from `colorLonghand`): a
mix, a relative colour, `light-dark()`, a calculation only the cascade works
out (`sign(1em - 10px)`).

**A file input holds what a host gave it, and its bytes stay the host's
until a page asks** (`files.ts`, `CHOSEN` in `form.ts`, `hostFile` in
`dom.ts`). What was chosen is by element at `form.ts`'s module scope, for the
reason `TYPED` is, and a form's entries, validity and reset read it there. A
page's `File` is made from what `fileList` answers and has an accessor for
`_bytes` that pulls them a piece at a time (`fileChunk`), since a string has a
limit and a file has none. So **anything new that reads a `Blob`'s bytes reads
`_bytes` and never holds a copy of what the constructor set, and anything that
asks a blob's size asks `size`**, which answers without pulling. A picker is the
host's to show (`onPickFiles`), and a pane on a Mac cannot, so the example
browser shows it and the pane reads the paths: a thing a pane cannot do goes
through a callback and an answering prop, since a `<Frame>`'s functions are
one-way. **A press on any of the control is the button**, since a page lays a
transparent one over what it draws: the box beside the button has the same
`onClick`.

**What leaves a document as a file goes through a seam that does nothing by
default** (`download.ts`, `onDownload`). A link's `download` is the realm's to
read where scripts run (`downloadLink`), and `<Html>`'s where they do not
(`followed`), with the same rule: another origin's says nothing. A `blob:`'s
bytes cross with the request, since no host can read one. **`safeFilename` is
what stands between a server's name and a path**: anything new that takes a name
for a file goes through `downloadName` or `safeFilename`, never around them, and
a host joins nothing else to a directory. `HtmlNetwork.document` hands over a
second body with no limit on it (`whole`), lazily: **read `body` or `whole`,
never both**, since both drain the one response. The clock on a stalled response
runs from the request whether or not anyone reads it, so **anything new that
keeps a response waiting calls `hold()`**, which the save dialog does, or
it is given up as stalled while the user is choosing.

**An encoding is one name, and its tables load only where one is used.**
What a label names and which encoding a document is in is `encoding.ts`,
which `<Html>` imports whatever it shows, so it holds no table. The decoders
and encoders are `encoding-codecs.ts`, reached by a dynamic `import()`
(`loadEncodings`), and statically from the script runtime's chunk, since an op
is synchronous. `test/treeshake.test.ts` fails if `<Html>` reaches them. They
are written from the standard and read off its indexes rather than being the
runtime's, for reasons that are facts and not tastes: nothing encodes anything
but UTF-8, and ICU's `euc-kr` and `big5` are not the standard's, so an inverse of
them would have been wrong the same way. Four things are load-bearing. **The
tables are written by `scripts/encoding-tables.mjs` from the standard's own
JSON, and never by hand.** **Anything sync that decodes a legacy encoding
awaits `readyFor` first**, in an async path before it, since `decodeInEncoding`
falls to the runtime's decoder without them. **A UTF-8 path stays as it was**:
a query, a form and a document in UTF-8 touch none of this, and a page's UTF-8
`TextDecoder` is the realm's own, which nearly every decoder a page makes is.
And **an op's answer that a page's bytes can start is marked** (`textDecode`,
`=`): an answer starting with U+0001 is a host error, so a byte 1 decoded came
out as a `DOMException` with no message.

**A document that names no encoding is detected, and as UTF-8 only late**
(`encoding-detect.ts`, HTML's sniffing step 8). Each candidate decodes the
bytes and the text is scored against the languages that encoding is written
in, chardetng's shape over the decoders already here, so it loads with them
and only for a page that has a byte past ASCII and declared nothing. Three
things are load-bearing. **windows-1252 wins every tie**, and fewer than two
kinds of letter is no evidence (`seen`): a © is ISO-8859-2's Š and a run of
no-break spaces IBM866's а, and WPT's negative cases are pages of English
with one of each. **A candidate's languages are scored apart** (`SINGLE`):
pooled, ISO-8859-2's Czech š took windows-1250's Polish ą. And **the
detection runs only where the codecs are loaded**, since `sniffEncoding` is
synchronous: anything new that sniffs a document's bytes from an async path
calls `sniffDocumentEncoding`, or a page in GBK reads as windows-1252 until
something else happened to load them. UTF-8 is what browsers make of it
and no more (`LATE`): valid UTF-8 whose first byte past ASCII is past the
first kilobyte is UTF-8, which WPT's text-box-trim tests draw a █ with, and
UTF-8 from the start is not, which `encoding-detection/utf-8.html` holds; and
a best score of nothing or less is no detection, or that █ is windows-1251.
**But a local file that is valid UTF-8 is UTF-8 from its first byte**
(`localUtf8`), as Chrome and Firefox read a `file:` page: so **anything new
that sniffs a document's bytes hands on its URL**, or a page written by hand
with no `<meta charset>` has its every arrow read as `â†'`.

**A `<meta>` names a document's encoding as the browsers find it, by
tokens** (`metaEncoding`, `html/syntax/charset/`, which Blink, Gecko and
WebKit pass and HTML's byte prescan does not, whatwg/html#6962). Nothing a
tokenizer reads as text holds one — a `<script>`, a `<style>`, a `<title>` —
a character reference in its value is read, a tag that starts in the first
kilobyte is read whole, and the scan goes on past the kilobyte for as long
as nothing but head content has come. An XML declaration at the very start
names one under it, and `<?x` in UTF-16 names UTF-16 over it
(`xmlDeclarationInHtml`, `utf16Declared`, `html/syntax/xmldecl/`), and no
frame takes a parent's UTF-16 (`inherited`). **Anything new that reads a
document's `<meta>` for its encoding goes through `metaEncoding`**, an
`XMLHttpRequest`'s document included, which is in the encoding it was
decoded in (`decodeResponse` answers it).

**A form is a link it writes itself, and it sends nothing either.**
`onSubmit` is `onLink` for a form: `src/html/form.ts` works out HTML's
entry list, encodes it and resolves the action, and the host decides
whether the request goes anywhere — `examples/browser/` sends it. The pure
half (which controls a form owns, what Enter submits, what a reset puts
back, why a form is invalid) is `form.ts` and is tested with no display;
the widgets, the presses on a `<button>`, a `<label>` or an image button,
the validation message and `autofocus` are `widgets.ts`. Two things there
are load-bearing: typed text lives in `FormState` beside the DOM — the
`value` attribute is the field's default, and a `<textarea>` has none — and
**a widget is keyed by its element, not by where it is.** Keyed by
position, every relayout that moved a field (a stylesheet landing while
someone typed) mounted a new widget, and the focus and the caret went with
the old one. Nor by a count of resets: a reset sets a field's text through
core's `value` setter, since a counter in every key mounted each control in
the document again, and the focus went with the button pressed. **A control whose
state a selector reads tells what it did as a change** (`touch`'s records):
`checked`, `selected`, a `<details>`'s `open`, restyled as any attribute is,
where a tick styled, built and laid out the whole document. **A submission
where scripts run is a planned navigation** (HTML 4.10.21.3, "plan to
navigate"): a timer by the navigable it goes to (`plannedNavigations`), which
the next submission planned for that navigable, from any form, cancels, and
so does that navigable's navigation to another document by anything else, a
`location` set among them. A form's plan for another navigable stands, as in
every engine: one form aimed at three frames in turn navigates all three.
And a click on a form's control, or its `requestSubmit()`, holds what the
form submits until it is over (`holdSubmissions`, by the form's id, since
what submits holds its wrapper or the proxy over it), the last held going as
it ends: so a `submit()` in a click handler gives way to the button's own
whatever frame each is aimed at. **Anything new that submits a form goes
through `submitForm`'s `go`**, or a listener's submission is not held.
A `javascript:` action is planned as any is, its URL as written, GET or
POST, and goes through `navigateTo` as a link's does, so its script runs in
the form's document under its Trusted Types and CSP checks: handed to the
host, it ran nowhere. A link or a form whose target is its own window's
name is aimed at `_self` (`namesOwnNavigable`, HTML 7.3.1.7): taken for
another window, its `javascript:` URL went past those checks.

**What happens to a document is told before what it does**
(`onDomEvent`, `dom-events.ts`), and a host's `false` stops it — the seam a
script engine over the DOM stands on, which runs nothing here. Three things
are load-bearing. **Anything new that does something on a user's action
asks first**: a click before a link is followed or a button pressed, a key
before a field types it, a `submit` before the entry list is built — built
before, a handler that filled in a hidden field sent it empty. **A default
that changes state before it is asked about puts it back when it is
cancelled**, as a checkbox's tick and a radio's group do (HTML's
legacy-pre-activation), and only one that went on is an `input` and a
`change`. And **an event is told once, by whoever knows it happened**: the
root's capture phase tells presses, releases and keys before any widget
hears them, the root tells the click on what the document draws, and a
checkbox's, a radio's and a button's widget tell their own as they tick or
press, which the root then leaves alone. The handle's `interactive` reaches
the hooks' state through one object made once and a ref every render sets
(`documentInteraction`), so a host calling it between renders is answered
from the last one.

**A press's focus is `mousedown`'s default action, and that is core's**
(react-x11#1028). Core moved it before dispatching the press, so a page
heard `mousedown` with the focus already gone and `preventDefault()` could
keep nothing: Monaco cancels a press and asks for the focus only where it
believes it has none, so a press on the editor took the focus for good.
Nothing here could have put that right. The root's capture phase is inside
core's dispatch, and an undo after it would have told the page `focusin`
ahead of `mousedown`, and scrolled and rung as a `'script'` focus does.
**So nothing of `<Html>`'s own cancels a press**: a `preventDefault()` here
is a page's, and keeps the focus. What the document turns down of a press
goes in `defaultMouseDown`, as `startsSelectionAt` does, since a press on
`user-select: none` starts no selection and moves the focus in all three
engines.

**The top layer has one owner: the markup where nothing runs the
document, and the engine's DOM where something does** (`top-layer.ts`,
gated on `scripting`). A browser with JavaScript off opens a popover by
`popovertarget`, a dialog by `commandfor` and `command`, closes one by a
`<form method="dialog">`, a press outside and Escape, and Alloy CSS's
example is a page of nothing else; before this a document with no script
opened nothing, and neither side knew `commandfor`. Both halves place an
element in the top layer through `dom.ts`'s `setModal` and
`setPopoverOpen`, so **anything new HTML lets markup do to the top layer
goes in `top-layer.ts` and in `scripts/dom.ts` both**, and the two are held
to the same page (`test/html/top-layer.test.ts`, and its scripted twin in
`scripts.test.ts`). Four things are load-bearing. **A release's target is
taken before its light dismiss** (`noteRelease`): the dismiss hides a
popover as the button goes up, before the click, and a menu leaving under
an `overlay` exit transition is drawn over what is around it, the button
beside it among them, which a hit test after the dismiss found instead.
Anything new that a release does after a default may change the document
hit-tests from there. **An owed focus shows as it was asked for**: the
dialog focusing steps focus a control that has no widget or stop until the
next render, and the second `focused` as it mounts recomputed
`:focus-visible` without the script's ask, so a dialog a press opened lit a
ring. **What leaves the top layer under an `overlay` transition is placed
as it was to the end**, as Chrome has it: a popover keeps its implicit
anchor until it shows again (`setPopoverOpen`), and a dialog that left as a
modal one is placed by HTML's `dialog:modal` rule, which the UA sheet
writes `dialog:-rx-modal-placed`, while the style it was drawn in holds its
`overlay` (`_modalPlaced`, said once as it closes) — let go of, an Alloy
menu faded out in the corner, narrower, and its dialog at the page's top.
A dialog nothing holds is placed as what it is from its `close()`, which a
script reads straight after it. So **anything new that places a box by the
top layer asks of what drew it, not of `:modal` or `:popover-open`**. And
**what an element out of the top layer has no more is let go of where its
style says so**: its `::backdrop`'s transitions and animations are dropped
as its own style comes to an `overlay` of `none` (`leftTopLayer`), since
nothing styles a backdrop that has no box, and one run out kept a frame
asked for at every turn for as long as the document stood.

**What Escape closes is one stack, the window's close watchers**
(HTML 6.10, `establishCloseWatcher` in `scripts/dom.ts`). A page's
`CloseWatcher`, an open dialog and a showing auto or hint popover each take a
place on it as they open, by their attribute as much as by a method
(`syncOpenDialogs`), and lose it as they close; a close request processes the
last group, from its last back. A watcher made with no user activation since
the last joins the last group, so one Escape closes all a page opened without
the user, and only one whose group the user's activation made, with that
activation unspent, may cancel the request. Where scripts run, the old
"close the last dialog or popover opened" is gone, and that is the point: two
answers to one Escape fight. Four things are load-bearing. **Anything new a
close request closes goes on the stack**, with a `held` where the host can
close it unseen, as it closes a popover or a dialog taken out of the
document, and is destroyed where it closes, never asked from the key.
**A manager is a document's**, and a frame's window in the page's realm has
a `CloseWatcher` of its own (`closeWatcherInterface`), refused once its
document is not fully active. **The activation that grows the groups is the
host's to tell** (`_notifyActivation`, before `__event`): the window of the
document pressed in, those of the documents around it and those of its
origin's frames under it, each in the realm that runs it (`__activated`),
since a same-origin frame has a realm of its own; and a cancel spends the
history-action activation in every realm of the page (`historyConsumed`).
And **Esc is a close request only after a trusted `keydown` the page let
be**: a `keypress` or a `keyup`, and a script's `dispatchEvent`, change
nothing.

**The mouse is a pointer to a page, and one object says what it is over**
(`scripts/pointers.ts`, over the interfaces in `scripts/ui-events.ts`). A
press, a release and a move go through the steps Chromium's
`PointerEventManager` has, in its order, which is what WPT holds a browser to:
the capture changes hands, the pointer's boundary events and then the mouse's
go to what is under it now, then its event and the mouse's. Five things are
load-bearing. **A move nothing listens for is not told** (`noteHeard`,
`movesHeard`, `MOVE_EVENTS`): `elementAtPoint` settles what a layout owes, so
told, every move of a page with scripts laid it out. The first listener is
answered what the pointer is over, so it hears no `enter` it missed. Anything
new that needs moves told (a capture does) calls `noteHeard`, and anything new
that listens by a route other than `addEventListener` or `activateHandler`
tells it too. **What took an element out is the host's to see**
(`_pointerLost`, `pointerChain`): a removal and a return in one op leave
`isConnected` true, and Chromium has moved what the pointer is over to the
parent by then, so `follow()` asks by `treeEpoch`, and `pointerOver` stays in
`KEEPS_LISTS`, or a pointer event moves the count that says to ask. **A chain
is the flat tree's, and a removal goes by the DOM's**: a slot taken out leaves
what it held in the chain. **An attribute of a user's event is a `_` field the
trusted path writes**, in `ui-events.ts`, and the constructor is a page's:
what a page reads of a mouse (`pointerId`, `pointerType`, `isPrimary`,
`persistentDeviceId`) comes from `fields()` and never from a default. A
`PointerEvent` from `new` has no pointer, and `el.click()`'s `pointerId` is -1.
And **a mouse's coordinates are floored and a pointer's are not**, and both
carry the page point they were told at (`_pageX`), since a scroll between the
event and a read does not move it. `MouseEvent.offsetX` is worked out as it is
asked (`pointIn`), since nearly no event is.

**A user's wheel is cancelable only where a listener on its way may cancel
it** (`cancelableOnWay`), and **the listeners it counts are those `invoke`
would run**: a target with no listener of the type is heard by its legacy
name's (`LEGACY_EVENT_TYPES`), so a `mousewheel` listener that says it is not
passive makes a `wheel` cancelable. Anything new that `invoke` hears under
another name is counted there too, or a page's listener reads an event it
cannot cancel.

**A finger is a pointer and a touch** (`touchEvent` in `pointers.ts`). What a
backend says is a finger's (`pointerType: 'touch'`, which react-x11's Wayland
seat sets and the conformance runner's `touch` source copies) is told as
Pointer Events and as Touch Events, each touch event after the pointer's it
goes with, as Chromium orders them, and at what the finger first pressed
wherever it is now. Four things are load-bearing. **A user's `touchstart`
and `touchmove` are cancelable only where `cancelableOnWay` says a listener
may cancel them**, as its `wheel` is: a page's passive listener reads
`cancelable` false, which is what lets a browser scroll without waiting for
it. **Anything new that lands the user's touch somewhere goes through
`touchEvent`**, which keeps that. **The move that would pan is the page's
first**: the host tells it as a `touchmove` (`touchMoved`) before
`touchPan`, which answers true where nothing can scroll, and a page that
cancels it keeps the finger a press; the `pointermove` of that move tells no
second `touchmove` (`touchMoveTold`). And **a pan
ends the touch with a `touchcancel`**: the host tells the page no more of a
finger that panned, not even its release, so without it a page is left with
a touch that never ends. Chromium goes on telling such a touch's moves,
uncancelable, and its `touchend`. The window has no `ontouchstart`, as
Chrome has none on a desktop with no touch screen: pages read that property
as a touch device.

**An event's path is worked out where the tree is** (`scripts/event-path.ts`,
DOM 2.9): one op answers the whole of it, every step's shadow-adjusted target
and retargeted `relatedTarget`, where an op a level was `parentNode` per node
and no slot, no retargeting and no closed tree. `invoke` takes a step and which
of the two passes it is in, since a target runs its capturing listeners first.
**Anything new that dispatches goes through `dispatch`, or `runPath` with steps
of its own**, as IndexedDB's `fireAt` does: nothing else keeps `target`,
`composedPath()` and `window.event` true. A step's `seen` is what its listeners
hear it as, the window for `windowTarget`. A touch event's touches are
retargeted at each step as well (`touchesSeenAt`, a path's touch target list),
and against the document once it is over, so a kept `Touch` names no node of a
closed tree. A `ToggleEvent`'s and a
`CommandEvent`'s source is handed to the path as well, and ends it where it
retargets to the node the path would go on to, as a `relatedTarget` does, with
no part in anything else: a button in a shadow tree commands its own host and
is heard outside it. Its getter reads it retargeted against the current target,
so **anything new that shows or hides a popover or a dialog for an invoker
passes the invoker on as the source** (`showPopoverOf`, `hidePopoverOf`,
`showModalDialog`, `closeDialog`, `requestClose`), and a page outside the tree
reads the host.

**A key is told to a page before the widget types it, and the widget's `input`
says what it did** (`fieldKey`, `fieldTyping`). The realm works out what a key
would do to a field, as `beforeinput`'s `inputType` and `data`, and leaves the
edit to core; the `input` the widget's change raises takes them. A composition
is core's own three events, told through the root's capture phase, which is a
key's route.
An arrow up or down in a number field is the realm's alone (`numberStepKey`),
since core's field steps nothing: the value `stepUp()` or `stepDown()` comes to,
told as a `beforeinput`, then set, then an `input` and a `change`.
A field a key's `keydown`, `keypress` or `beforeinput` listener hid or took
out is typed nothing in, and a command in a field a style hid edits nothing
(`fieldShown`), as in every engine: the focus stays until the rendering
update's fixup, and the widget would still take the key. The host is asked
only where the page ran an op since (`opEpoch`), so a keystroke no listener
answered costs nothing more.
A text field's keys are its own, a `contenteditable` on it or around it
whatever (`editForKey`): taken for an editing host's, they were put in the
field as children, where every engine's widget edits its value.

**`execCommand` is the editing specification's reference implementation,
ported, and it asks the page nothing the page could see** (`scripts/editing.ts`,
source text `installDom` makes the first time a page asks about a command).
WPT's `editing/data` was generated from that implementation, which is why a
port, and not a reading of the specification, is what passes `editing/run`.
What the reference asked of the page is a question to the host: a computed
style is `editingStyle`, a dozen properties an element, kept until an op
changes the tree (`opEdits`, since every read of the tree moves `opEpoch`); a
colour is `colorText`; a legacy font size is worked out of the document's
`medium`, which is the palette's and no 16px (`fontMedium`); and whether a
`<br>` holds a line is read off the tree (`lineHoldsMore`). The reference set
styles and read `offsetHeight`, put a zero-width space in, and put elements in
the body, each a layout and each a change a page's observer hears, which ran
`editing/run` thirty times slower and into the page's time. Four things are
load-bearing. **Anything new the algorithms need of the page goes through
`EditingDeps`**, never through a node they put in the document. **The active
range is the selection's** (`holdRange`): the reference was run on a range it
was handed, and a step that makes the selection a new one, as collapsing it
does, left the selection behind the range it went on moving. **A key's edit in
a rich host is the command's** (`editedByCommand`), which is what carries a
bold the caret holds to what is typed and keeps typed white space visible; a
`plaintext-only` host's typed inserts stay `edit`'s, since the specification
knows nothing of one, and its deletes, and the paragraph and the line break a
page's `execCommand` inserts, are the commands', as Chromium and Gecko make
them. And **anything new that
edits a host goes through `recorded`**, which is what undo is: the records of
an observer of the facade's own, through the ops, put back newest first, so the
nodes a page holds stay the nodes it held. Where the engines differ the
specification is kept, which is Firefox's, and `docs/components/html.md` says
where. Where WPT's tests have moved past the reference — a host that cannot
hold a paragraph, a line feed where white space keeps one, a `<select>`'s
contents, a `contenteditable=false` island, a document in design mode, whose
root no climb goes past, a letter typed at a link's edge — the port is the
browsers', and each place says it departs. Where the browsers differ for a
user and not for a script, as at a link's edge, the command is told it was
typed (`execCommand`'s third argument), and `editing/run`, which is a
script's, keeps the specification's answer. One step of the reference threw (an end block taken for its own
parent) and is put right where it stands.
A run of white space made canonical is the browsers' sequence, not the
reference's (`canonicalSpaceSequence`): a no-break space first, alternating,
and one last where a line ends or the count is odd. `editing/data` takes
either, but under `white-space: nowrap`, which keeps the reference's, as
Chromium does. The reference's sequence held at a split and the browsers'
does not, so `insertParagraph` makes the end of the block it split canonical
again: **anything new that splits a canonical run where a line ends does
the same**, or the block ends in a space that collapses.

**A selection is its document's, and a range in a shadow tree of that
document is one of its ranges** (`Selection._doc`, `_holds`, `selectionOf`,
`rangeHere`). The engines add a range an editing host in a shadow root is
selected by, which WPT's editing tests ask, so `addRange` and `collapse` ask
whether the document is the node's shadow-including root, where they asked
for its root. A frame's
document that has no realm of its own has a selection of its own, which its
window and its document answer, and no host draws: the frame's window had
the page's, which took no range of the frame's document. And a `Range` a
same-origin frame's realm made is of no class here, its nodes that realm's,
so `addRange` takes it at its points into one of this realm's. Three things
are load-bearing. **Anything new that hands out a document's selection goes
through `selectionOf`**. **Anything that asks whether a selection can hold a
node asks `_holds`**, never `getRootNode() === document`. And **a range
copied from another realm is not the object handed in**, so `getRangeAt(0)`
answers this realm's copy, where a browser, whose nodes are one object
whatever realm reads them, answers the same range.

**`Selection.modify` by a line walks the lines the boxes hold, and a point is
told which line it is on** (`lineAt`, `lineStep`, in `node.ts`). Two blocks'
texts meet at one unit of the document's text, with nothing between them,
so the end of one paragraph and the start of the next are one number:
`movedPoint` works out from the DOM point whether it is a text's drawn end
(`atEnd`), and `lineAt` prefers the line it ends or starts accordingly.
**Anything new that finds a line from a unit says which side of a boundary
it means**, or a caret at a paragraph's start moves from the paragraph
before. A line is only compared with lines laid out in the same
coordinates, those of the nearest box drawn through a matrix: a vertical
frame's lines are across the page from where their numbers say, and a
`vertical-lr` frame's run up its numbers (`reflectFrame`).

**A selection keeps a composed range beside its range** (`_composedLive`,
`LiveRange.composed` in `ranges.ts`): `setBaseAndExtent` across trees — a
shadow tree and the document, or two shadow trees — collapses the range at
the later point and keeps both points there, which `getComposedRanges`,
`direction` and the drawn selection read. It is a live range of the host's
that a removal of a shadow-including ancestor of a point moves, which a
range in a shadow tree never hears of, and it follows what the page's
`Range` methods do to the selection's range (`leader`, `follower`). So
**anything new that sets a selection goes through `_set`**, which keeps it.
And **a DOM point is placed in the document's text by a walk of the flat
tree** (`following` in `dom-text.ts`): the text is drawn in that order, and a
walk of the light tree went past a host's shadow tree.

**A `<link>`'s `load` and `error` are told after the fact, by the element**
(`_tellSheets`, through `onSheet`): `load` once the restyle that reads the
sheet, and everything it imports, has run (`_sheetsInForce`), not when the
sheet arrives, so a theme switcher that takes the old `<link>` out on the
new one's `load` never shows the page under neither. It cannot be the
host's, from `onResource`: the store asks for a URL once, so a `<link>` put
in for a sheet already in — a switcher going back to a theme it showed —
asks for nothing, and was never told. Each is told once an `href`.

**What blocks a page's rendering is a set the host keeps, not a scan**
(`scripts/render-blocking.ts`, HTML's render-blocking element set). An
element goes in only while the document has no `<body>`, and once out it
stays out: worked out again at every frame from what was in the tree, an
expect link in the body blocked, and one renamed after it was found blocked
again. The parser's elements are decided by where they stand, everything
before the body being what the parser made before there was one; a
script's are decided as they go in. Three things are load-bearing.
**Anything new that puts elements into the document goes through
`_connected`**, or the set never sees it. **Anything new that settles what
a render-blocking element waits for tells the host** (`renderUnblock`), as
a `load`, an `error` and an inline module's run do, or the page waits out
the timeout. And **the timeout is counted from the page's first frame**:
`now()` reads the process's clock, whose origin is no document's, and
counted from that origin, every page a long-lived process ran after its
first ten seconds blocked nothing.

**A resource timing entry is made on the host, of a clock the fetch was
stamped on** (`../resource-timing.ts`, `ResourceClock`). The page's own
requests are timed a hop at a time in `_fetchFor` and `_fetchNow`, and what
the document's host fetches is timed by the clock `<Html scripts>` puts on
the request (`timedResource`, `ResourceRequest.timing`), which
`HtmlNetwork` stamps in `_send`, for every hop `_exchange` makes. Three
things are load-bearing. **Every time is the page's `performance.now()`**,
which is the host thread's own: `timeOrigin` is the process's, so a stamp
needs no conversion, and a stamp from any other clock is an entry out of
order. **What another origin lets a page see is decided in
`resourceEntry`, and only there**: the timing allow check of every hop, and
the tainting of the last, are two rules with two outcomes, and the realm
believes the record it is handed. And **an entry is told before the
response it is of** (`__resourceTiming` ahead of `__fetched`, and of
`__fetchEnd` for a body that streams): a page that reads
`getEntriesByName` once its `fetch` settled reads it there. Anything new
that sends a page's request goes through `_stamped`, or it makes no entry.

**What a worker fetches outside `_fetchFor` is timed where it is asked
for**: a dedicated worker's own script is an entry of the document that made
it, a classic one's `other` and a module's `script` (`_workerFetch`, on the
page's clock), and a shared worker's is no document's; what `importScripts`
fetches is an entry of the worker's own, of the `other` initiator, made on
the worker's clock from the status and headers the page's answer carries
(`importScript` in `worker-thread.ts`). A synchronous request's entry is
made before `send()` returns (`_syncRequest`), which a full buffer is told
of a task later, as `setResourceTimingBufferSize` leaves what waits in the
secondary buffer to the full event's end (`fireFull`).

**A navigation entry's fetch is the host's to time**
(`HtmlScripts.navigationTiming`, `navigationFields`): the clock
`HtmlNetwork.document` stamps a hop at a time, read by the host's
`navigationTiming` op as a resource timing entry of the final response,
with the redirects before it counted and timed only where every one was of
the document's origin. Asked again as the parse and the load get where they
go (`fetchTimed`), since a body may still be arriving as the realm starts.
**A frame's realm is handed none of the page's** (`frames.ts`), as it is
handed none of the page's `headers`, or its entry tells of the page's fetch.

**A preload the host fetches is the document's preloaded resource, taken
once** (`_preloads`, `_takePreload`, HTML 4.6.7.12): an `as=fetch` or
`as=track` preload is a potential-CORS request by its `crossorigin`, timed
with the link for its initiator, and its response waits by its preload key
— URL, destination, mode and credentials mode — for the first page request
of the same key, which takes it with no request and no entry of its own
(`ResourceClock.preloaded`): one download, one entry. **Anything new the
host preloads goes in `_preloads` the same way**, or a page that fetches
what it preloaded is two downloads and two entries.

**A preload `<Html>` asks for itself is the document's preloaded resource
too** (`preloaded`, `preloadKeyOf` in `scripts/scripted.ts`): a script's
and a font's, kept by its preload key for the first script or face of the
key, which takes it, through the engine's `load` seam and `onResource`
alike. Four things are load-bearing. **A preload's mode is its link's
`crossorigin`, never the request's `cors`**: `<Html>` asks for every font of
another origin by CORS (`fontAllowed`), so read from the request a
`no-cors` font preload took the face's place. **A request that names other
integrity than the preload's makes its own**, and a preload whose body
fails its own `integrity` comes to nothing, which what takes it is handed:
an `integrity` the link names is checked in `preloaded` where scripts run
and in `_askPreload` where they do not. **What came to nothing is handed
on, but for the speculative parse's**, which is refused until the realm is
up and under a policy: kept, the element and what takes it found a refusal,
and on a runner's cold first page its font never loaded. And **the map is
made ahead of the document**, since the speculative parse asks before the
handle has one, and is the first document's it meets. **Anything new
`<Html>` preloads by the engine's seams goes through `preloaded`**, or a page
that uses what it preloaded is two downloads and two entries.

**What a frame's container sends it to is an entry of the container's
document** (`_loadFrame`'s clock, stamped a hop at a time by
`_navigationFetch` through its `nextHop`), its initiator the element's local
name, in `navigate` mode, told once the body is in. A navigation the frame's
own document makes — a `location` it sets, a refresh — makes none
(`_frameSent`). A hop the network follows is known by where it went and no
headers, so a redirect of another origin passes no timing allow check.

**What the document's response preloads in its `Link` header is a
`<link>` that is in no document** (`_headerLinks`, `link-header.ts`, HTML
4.6.4 "process link headers"): a stand-in for each `rel=preload` link, its
parameters its attributes and its target resolved against the document's
URL, which no `<base>` moves, asked for by `_sweep` before anything the
markup names, so what the markup names takes it as it takes a `<link>`'s.
Three things are load-bearing. **It is held to the policies the same
response brings** and no `<meta>`'s, which is not read yet: a nonce it does
not carry refuses it there, since a runner, which holds every request to
the document's policies, may not be up at the first sweep. **A frame's view
is handed its own response's headers** (`headers` in `frames.ts`), or a
frame's document reads none of this. And **an `imagesrcset` preload, of the
markup's or the header's, is chosen for the viewport the document is laid
out in** (`_preloadSets`, from `_update`), never for a width before there is
one, which chose the narrowest candidate and then the right one as well.

**A paint timing entry is marked by what the host says the document
painted** (`paint-timing.ts`, `HtmlViewNode.paintTiming`, Paint Timing 1,
4.1). The realm asks at each rendering opportunity until its first
contentful paint is marked, and the host asks again after each paint and
wakes a frame where the answer moved (`DomHost.renderingMoved`), since a
page that only polls asks for no frame. Contentful is text with a glyph, an
image whose pixels are in, a canvas the host has a picture of, a drawing
that fills something, a background image that loaded at a size, a field's
text and a video whose first frame is in; each only where it is visible,
under no ancestor of no opacity, with an area where it is drawn, in the
document's scrolling area. A gradient, a colour or a border is a first
paint and no more. Three things are load-bearing. **What only the realm
knows is told to the host**: a video's frame is its ready state, so
`mediaReady` tells `mediaState`'s `framed` (`FRAMED_VIDEOS`), and anything
new that is contentful by a state the realm keeps is told the same way. **A
frame's document is no box of this tree**, so a frame's paint never counts
for the page around it, and a frame with a realm of its own marks its own.
And **the walk stops at the first contentful box**, and is asked no more
once one is marked: what it costs is a document's until it has painted
something, which is a frame or two for nearly every page.

**A largest contentful paint is the host's walk, and the realm only
reports it** (`contentCandidatesOf` in `paint-timing.ts`,
`HtmlViewNode.contentCandidates`, `DomHost._lcpTake`). The walk finds each
element's images that are in, its background images and the text it
aggregates — the lines of the nearest box up that is an element's, their
fragments unioned — each with its area in the viewport in CSS pixels, an
image's scaled down where it is drawn larger than it is. The host keeps
what was considered: each element's content once, whatever it later
becomes, and the largest; the realm's frame asks it (`lcp`) and is handed
the largest that frame painted first, where it beats every one before, so
there is one entry a frame at most. A paint that brings a larger candidate
wakes a frame (`renderingMoved`), and nothing else does: no paint is made
for an entry. Four things are load-bearing. **The walk runs only where
`contentKey` moved** — the layout, a restyle in place, a scroll, an image
told of (`ResourceStore.arrivals`) — so a still page costs a string
compare a frame, and anything new that changes what is drawn without
moving one of those has to move it. **Nothing a paint asks lays the
document out**: where a layout is pending (`layoutPending`) the walk waits
for the paint that layout makes, which asks again, and `contentKey` reads
`_staleness`, not `_stale`, whose getter makes a compared build. Asked from
the timer after a paint, while the page was still changing it, the walk
laid out Speedometer's documents a toggle at a time. **The user's first press, key or wheel
ends it** (`LCP_ENDS`, in `DomHost.dispatch`), and a script's scroll does
not. And **its entries are no timeline's** (`lcpEntries`): an observer's
`buffered` reads them, and `getEntries()` does not.

**A user's event is timed where it is dispatched, and ended by the next
rendering update** (`timedDispatch`, `finishEventTimings` in `dom.ts`,
Event Timing 1). `dispatch` hands a trusted event of a kind it times
(`TIMED_EVENTS`) to `timedDispatch`, which counts it
(`performance.eventCounts`), notes when its listeners started and ended,
works out its interaction and asks for a frame; the frame's start is its
end. Three things are load-bearing. **Every user's event goes through
`dispatch`**: one dispatched another way is neither counted nor timed, and
anything new that dispatches a user's event of one of those kinds calls it.
**A pointerdown is held until its pointerup**, which says its interaction
(`releasePointer`), so its entry, and the first input it may be, is told
then, with the duration its own update gave it. And **`event` entries are
no timeline's** (`eventBuffer`, for `buffered`, from 104 ms, 150 at most),
where `first-input` is.

**A script the parser met waits for the sheets before it, and `<Html>`
knows which those are** (`scriptsUnblocked`, `_blocksScripts`): HTML's
"style sheet that is blocking scripts". The host's runner waits on the
handle's promise before each such script, and asks with no script for a
deferred one or a module, which waits for every sheet. It does not ask for
an `async` one. A sheet holds a script while it is the parser's
(`madeByParser` while the parse goes on, `_parserSheets` — those of them
there when it ended — after), is before the script, and has a `media`
that holds: one a script put in with the DOM, while the parse waited for
it, holds nothing. A `<link>` holds it until
`_sheetOutcome` answers, the answer its `load` is told from, and a
`<style>` until its imports are in. Run at `onParsed`, a script after a
head's `<link>` read the document while its first rendering was held for
the sheet, and `getComputedStyle` answered nothing. Three things are
load-bearing:

- **`_tellSheets` runs before `_wakeScripts`** in `_lifecycle`, so the
  page hears a sheet's `load` before the script it held runs, as in HTML.
- **It is not `onParsed`'s timing.** Held for the sheets, a head's theme
  script ahead of them would run after the first paint, which it is
  written to precede.
- **A waiter is woken only from `_lifecycle`**, which every layout and
  every settled request reaches — while the parse waits at a script as
  well as once it has ended. Anything new that can let a script go
  without one has to call `_wakeScripts`, or the page's scripts stop where
  they were.

A script ahead of the sheets still runs while the first rendering is held,
and `computedStyle` and `elementRect` answer null there, where a browser
answers from the sheets it has. A forced style while a rendering is held
would close that, and it has to keep the paint held as well.

**The parse yields to the scripts that block it** (`HtmlSource.yields`,
HTML 13.2.6.4.8): a classic script, inline or with a `src` that is neither
`async` nor `defer`, runs where the parser met it, and what it writes with
`document.write` goes into the input stream after it and is parsed there
(`HtmlSource.write`, through `parserWrite` and the host's `write` op). The
runner runs it from `onParserBlocked` and lets the parse go on with
`parserResume` (`ScriptRunner.blocked`); deferred scripts and modules run
once the parse has ended, and an `async` one as soon as its source is here
(`_soon`). It yields only where `useScripts` hands `<Html>` its
`_onParserBlocked`, so a document with scripts off, or a host with an
engine of its own, is parsed whole as it always was, and so is one with no
script that blocks it. What the parse reads on to after a script, and what
a script writes, is recorded as a stream's chunk is (`HtmlSource._recorded`)
and restyles and builds what it reaches (`_parsedOnTo`): Apple's product
pages wait at six scripts in their `<body>`, and the parse going on after
each styled all of the page again. Six things are load-bearing:

- **The parser is handed a piece at a time, each ending with the `>` of a
  `</script`** (`pieceEnd`), and stops after a piece whose end tag closed a
  script `blocksParser` says waits: that is what keeps everything after the
  script out of the tree, since htmlparser2 has no way to stop in the
  middle of a chunk. No `</script` is read across two pieces — a tail that
  may start one waits for more input. **Anything new that writes into the
  parser of a document that yields goes through `_feed`**, or the parse
  reads past the script it should have waited at.
- **The parse waits only at a script the scan hands over.** `blocksParser`
  leaves out a `<template>`'s and, where scripts run, a `<noscript>`'s, as
  `facts()` does, and the runner's `blocked` lets the parse go on for a
  script it runs none of: a script the parse waits at that nothing runs is
  a document whose rest is never drawn. A change to which scripts the scan
  hands over changes `blocksParser` with it.
- **Only a script the parser ended runs** (`unendedScript`): one it popped
  with no end tag of its own — the input ended in it, or, in a drawing, a
  breakout or its `<svg>`'s end closed it — is already started, as HTML has
  it, and the runner's `add` passes it over. The parser says which pop an
  end tag is for (`Handler.endingScript`, set around a `</script>` and a
  drawing's `<script/>`), so **anything new that acts on a script's end tag
  in the parser sets it**, or the script it ends never runs.
- **The input stream is what was written ahead of the source, then the
  source** (`_ahead`, `_input`), with the insertion point in the first
  (`_insertion`), so a write copies only what was written. A script the
  written markup closes is `_pending`: the rest of the write, and any later
  one, waits behind it, and it is held next, its writes going in front of
  them.
  The insertion point is the parser's and not the script's: a script that
  took itself out of the document still writes there (the host's `write`
  asks `parserWrite` before it asks where the script is). A text is written
  on only while it is just before the insertion point (`TreeHandler.ontext`).
  domhandler grows its last text whatever a script did to it, and so wrote
  into a text the script had taken out.
- **`onParserBlocked` is told as `onParsed` is**: a microtask later, and
  held for the element's first layout (`useParsedOnceLaidOut`), so a head
  script measures a document laid out at its width.
- **What the parser makes once a script has run is the page's to hear,
  and not `<Html>`'s** (`takeMade`, `parserInserted`): a mutation record
  a node, and its custom elements connected, from the handler's `addNode`.
  `<Html>` parsed it and restyles for it itself, so none of it goes
  through `_tell`.
- **A frame's document is parsed whole**, by the page's realm, before its
  scripts run (`adopt`), so a frame's classic scripts still run after its
  parse, in order, and its `document.write` is the fragment the host puts
  after the script. An `async` script queued behind one of them waits for
  that pass, as it always did. **What preparing a script does goes in that
  pass too, in its place** (`_preparedLater`): an import map registered and
  an inline module's graph fetched at once took the base before a
  `<base>` an earlier script put in. Anything new the runner does as it
  prepares a parser's script goes through it.
- **A frame's document a script opened is read as it is written, by a
  parser of its own** (`DomHost._frameWrite`, HTML 8.4.2 and 8.4.3): a
  yielding `HtmlSource` per document, whose inline scripts run inside the
  `write` that closed them and whose scripts with a source hold the parse
  until the runner has fetched them (`frameScriptSource`), each in the
  page's realm with the frame's window for its names (`__frameScript`,
  `scoped`). The parser builds in a tree of its own, so **anything new it
  makes reaches the frame's document through `_frameParsed`**, which moves
  what it made at the top in and tells each node as `_put` does: a node it
  put in without that is in no record, no index and no `_connected`. The
  scripts it made are its own to run (`_frameParserMade`), and one a script
  puts into such a document runs from `_prepareFrameScript`. Where the host
  has no parser for it, `close` still fills the document whole
  (`fillDocument`), through `_writtenLive`. **A document that takes a realm
  as its writing ends is never this parser's** (`_takesRealmWritten`): run
  here, in the page's realm with the frame's window for their names, a
  `var` one script declares is the function's and gone for the next, and a
  cross-origin message to the document reaches no listener. So the parser
  has the documents no realm is made for, and WPT's execution-timing 070 to
  075 and 101, which write into a frame that does take one and look at what
  ran before `write` returned, wait for that realm to be made as the writing
  starts. Only one whose first write has a script is such a document: held
  for a realm, markup with none was in no tree until `close`, and a page
  that read back what it had just written, as custom-elements'
  `test_with_window` does, found nothing.
- **A write with no insertion point opens the realm's own document**
  (HTML 8.4.3, "document write steps"): once its parse is over, a
  `document.write` from a timer, a promise or a module's code after its
  `await` empties the document, and what it writes is read there and then
  by a parser of its own (`_frameWrite`), as a frame's document's is, whose
  scripts run as the realm's own (`runOwnScript`), a written external one
  holding the parse until it is here; `fillOwn` takes the markup whole only
  where that parser is not had. A `javascript:` URL whose script comes to a
  string is such a document too (`replaceWith`), the window kept. What
  holds it off is HTML's
  ignore-destructive-writes counter, which the host keeps (`ignoreWrites`):
  raised by the runner around a script from a file and by the engine around
  a module graph's synchronous evaluation (`EngineOptions.evaluating`), so an
  `async` script's write, and a module's own, still write nothing. **Anything
  new that runs a script element's code from a file raises it too**, or the
  page that script was written for is replaced by what it writes.

**The parser constructs a custom element its page defined as it meets the
start tag** (`ParserCustom`, HTML 13.2.6.1, "create an element for the
token", where "will execute script"): the handler asks the runner, which
tells the page what the parser made before the tag (its observers, and the
microtask checkpoint the step asks for, since the entry ends), has the
page's definition run the constructor (`__construct`), then checks what it
made and gives it the token's attributes (`__constructed`), and once the
parser has put it in the tree tells it as made in an element queue of its
own (`__parserInserted`), so its `connectedCallback` runs before anything
is put in it. Four things are load-bearing. **It constructs only as the
parse reads on past a script or reads what one writes**
(`HtmlSource._constructing`): a stream's chunk is read in `<Html>`'s
render, where no page code may run, and its custom elements are upgraded
after, as are those of a frame's document, which is parsed whole. **The
constructor and the check are two entries**, so the microtasks the
constructor queued run between them, as they do in a browser where the
stack is empty, and one that gave it an attribute fails the check: so
**anything that calls `__construct` calls `__constructed`**, which pops the
element queue the first pushed. **The document's throw-on-dynamic-markup-
insertion counter is up through both** (`markupInsertionHeld`), so
neither the constructor nor a reaction writes into the input the parser
is reading. And **what the constructor put somewhere is taken from there
before the parser inserts it**, as an insert takes a node (DOM 4.2.3),
and where it took its intended parent into itself the parser opens it
and puts it nowhere (`onopentag`): inserted, it would hold a node that
holds it, and every walk of the tree would go round for good.

**While the parse waits, what it has yet to read is read ahead of it**
(`speculate.ts`, `HtmlViewNode._speculate`, HTML 13.2.7): a browser's
preload scanner. From each script the parse waits at, and on into what a
stream adds while it waits, htmlparser2's tokenizer reads the input
(`HtmlSource.unread`), builds no tree, and finds stand-ins for the
elements the parse will make — an `<img>` (in a stand-in `<picture>` with
the sources before it), a `<video poster>`, an image `<input>`, a `<link>`,
a `<script>` and a `<style>`'s `@import`s (`Speculated.imported`, read with
the cascade's `importHead` as the `<style>` closes) — each with the `<base href>`, the `<meta name=referrer>`
and the `<meta http-equiv=Content-Security-Policy>` it met before it. WPT
writes its cases after a script it holds and a `document.write('<plaintext>')`,
so only the scan ever sees them. Five things are load-bearing.

- **A stand-in is asked for by the rules the real element is**
  (`_speculatedAsk`): `_sweep`'s for an image and a sheet — `imageUrlOf`,
  `linkApplies`, `preloadKind`, `ImageSources.speculate`, which chooses
  as `choose` does and keeps nothing — and the runner's for a script, its
  type, its `nomodule` and its CORS mode. So **anything new the parse asks
  for, or stops asking for, changes `_speculatedAsk` with it**, or the scan
  fetches what the document never will, in words it never would. What would
  wait for the viewport (`loading=lazy`), what a template holds as inert
  content, and what a drawing or a formula holds but a drawing's
  `<script>` and `<image>`, which go by their `href` (`scriptUrlOf`,
  `imageUrlOf`), are asked for by nobody here.
- **What the scan keeps of what is open is the tree builder's, in short**:
  the language each element holds (`frameOf`, `BREAKS_OUT` and a `<font>`
  with a `color`, a `face` or a `size`, which `isInForeignContext` tells
  the tokenizer), templates, inert and declarative, a `<noscript>`'s text
  where scripts run, a `<picture>`, and whether it is still the `<head>`'s.
  It starts inside what the parse has open around the script (`contextOf`).
  Anything new that changes how the parser reads a tag's text, or what a
  tag means where it stands, changes the scan the same way.
- **A request says it is `speculative`**, and the store's entry for it is
  `quiet` until an element asks for it too: its arrival restyles and
  repaints nothing, since nothing reads it, and the element finds it there.
  A script is the runner's to keep, so it is asked for through `onResource`
  and asked again by the runner's `load`, which a host's cache answers —
  `HtmlNetwork`'s memory while it is on its way, and after where it may be
  kept — and an uncacheable one done by then is fetched twice. So the
  speculative fetch of a script is untimed (`scripted.ts`), since the
  engine's is the one a page's resource timing tells of, and is not made
  where a service worker controls the document (`ScriptProps.controlled`),
  which would hear of it twice.
- **Nothing is read ahead where the document is under a policy of its
  own**, its response's or a `<meta>` the parse has met (`documentPolicies`
  in the node, `speculationRefused` in the scripts layer, which knows the
  realm's and refuses all of it until the realm is up). What a policy
  refuses is told of, at the request and at each hop a redirect makes, and
  the element a speculative request stood in for finds its answer in the
  store and makes no request of its own: a speculative one would have to
  report for the element once it is claimed, and quietly until then, and
  this does neither. The policies of the `<meta>`s the scan meets itself,
  which are nobody's yet, hold what follows them (`speculationAllowed`),
  as refusing where one only reports, and stop it under
  `upgrade-insecure-requests`, `block-all-mixed-content`, or past a
  `<base>` under `base-uri`. **An entry that comes to nothing is
  forgotten** (`ResourceStore._fail`), so the element asks again. Nor is
  anything read ahead where the response says `Document-Policy:
expect-no-linked-resources`.
- **The referrer policy a stand-in goes by is its own, else the scan's**
  (`ResourceRequest.referrerPolicy`, which `index.ts` takes for a
  speculative request before the document's): a stand-in stands in no
  document, whose head `documentReferrerPolicy` would read.

**What the document draws takes the focus through a box mounted over it.**
A link, a `<button>`, a summary or a `tabindex` element is a drawing, and
a drawing takes no focus, so `stops.ts` mounts a **stop** over it — a
`<box>` with no paint and `pointerEvents: 'none'` — which core focuses as
any node, scrolls into view and names to an assistive technology; its
`onFocus` makes the element the document's `:focus` (`setFocus`), as a
text field's widget does. The pure half — what markup is focusable, where
Tab goes from a stop, a widget or a pressed point — is `focus.ts`. Four
things are load-bearing:

- **Only a few stops are mounted** — the first, the last, the one focused
  and its neighbours — because a box per link is a node core walks on every
  hit test and paint. So Tab inside the document is the root's `onKeyDown`,
  in the markup's order, and only running off the end is left to core.
- **Widgets and stops are mounted in Tab's order** (`tabOrder`), since
  core's own cycle, which takes Tab into the document and out of it, goes by
  tree order: so it comes in at the document's first, a positive `tabindex`
  first, and leaves after its last. The merge is in `index.ts`; the first
  test in `test/html/focus.test.ts` fails without it, and the tabindex test
  in `test/html/forms.test.ts` without the order.
- **Nothing it changes may repaint the document.** An unfocused stop is a
  point (a box of no size damages nothing as it mounts), `watchStops` is in
  `selfDamagedProps`, and the root's `tabIndex` is guessed from the source
  so it does not flip after the first render — each of the three was a
  whole repaint of the document, at load or on every Tab. The stop report
  runs after every restyle in place, a hover's included, so it compares
  without allocating. Core claimed a scroll pane's whole viewport whenever
  it scrolled a focused node into view, scrolled or not, until 2.28.0
  (react-x11#813): a Tab between two links in view repaints their rows
  now, and a test holds it there.
- **A focused stop is not the selection's surface.** Core runs Ctrl+A and
  Ctrl+C on the focused node only, so a stop forwards them to the root's
  `selectAll()` and `selectedText()`.

**What an assistive technology is told of an element is one answer**
(`accessibility.ts`): its computed role and its accessible name, which a
stop hands core as `role` and `aria-label`, a form widget as its
`aria-label`, and the handle's `accessibility()` answers — and that is what
WPT's `test_driver.get_computed_role` and `get_computed_label` read, the
runner naming the element by its path from the document. Three things are
load-bearing. **Anything new mounted for an element that core's tree sees
takes its role and its name from `accessibleNow`**, or a screen reader hears
one thing and the tests read another. **A role that needs a name asks
`authorName`, never `accessibleName`**: a `region`, a named `<section>` or
`<aside>`, a drawing's `<g>` — the whole computation asks the element's role,
which would ask its name again. And **a name reads the text as it is drawn**
(`drawnTextOf`, `BoxTree.textNodes`), white space collapsed and
`text-transform` applied, and only what is not drawn from the markup: what a
reference names hidden, and what something around it draws, a `<select>`'s
options and a drawing's elements, which have no boxes of their own. **An ARIA
attribute is read through `aria()`**, which falls back to what a custom
element's `ElementInternals` were given (`ARIA_DEFAULTS`, set by the
`ariaDefault` op), never through `attr` alone, or the element's default
semantics are none.

Two things it changed elsewhere, both extractions rather than copies:

- **`src/richtext/runs.ts`** is new: the per-run decoration painter and the
  bidi-correct selection bands, lifted out of `node.ts` so `<Html>` can draw
  the same decorations against its own line placement. `<richtext>`'s `paint`
  is now a loop over its lines calling them, so the two cannot drift.
  `useLinkClicks` lost its `instanceof RichTextNode` at the same time — it
  asks for `hrefAtPoint` structurally, which also stops the hook importing
  the element.
- **`src/internal/text.ts`** is `src/richtext/internal.ts` promoted, now that
  two directories need the code-point/code-unit conversions. Exactly the
  promotion path "Layout" describes for `src/internal/`.

**A text's shadow is its glyphs and its decorations together, one shadow
at a time** (`castShadows`, `ruleCasters`, CSS Text Decoration 3, 4). Each
shadow draws the layout and then its underlines and lines through
clear of the window, so the grey shadow's line is under the green shadow's
glyphs, as every engine stacks them; drawn as a pass of their own, every
decoration's shadow was under every glyph's. **Anything new a text draws
that is no glyph — a mark, a rule — is drawn in each shadow there**, through
the same `rules` callback, or a shadowed text casts none of it.

**An underline leaves out the glyphs it crosses, glyph by glyph**
(`text-decoration-skip-ink`, `inkGapsOf` in `paint.ts`, the `InkGaps`
`paintRunRules` takes). `auto` is the initial value, so every underlined
link on a page goes this way. Four things are load-bearing. **A glyph's ink
across the rule's band is worked out once** (`glyphInk`): from its outline,
for each contour the extent across of its edges inside the band, kept by
face, size, glyph and the band's place on the glyph to a quarter of a
pixel. A line's gaps are those, placed where the engine draws each glyph
(`lineGaps`: the run's place, its pen moved by each advance and the glyph by
its offsets, as ntk's `draw` and `coverage` place them), widened by the
rule's thickness. So a new layout of text the page has drawn before, a step
of a window drag among them, costs lookups: reading the layout's coverage
whole was some 0.75 ms a paragraph of links, at every width. **A layout whose runs carry no glyphs draws its rule
unbroken**, as before, and reads nothing: ntk's runs carry them and their
faces outline them, and CoreText's and DirectWrite's hand a run's geometry
back and no glyphs. Reading such a layout's coverage whole instead was some
0.75 ms a paragraph of links at every new width, every step of a window
drag among them, which tripled a new layout's first paint on a Mac. They
leave gaps once core hands their glyphs over. **What a line leaves out
is kept by the line and band** (`INK_GAPS`), so a repaint asks nothing.
**The value is the text's own**, read from the text box under the stretch's
runs (`textBoxIn`) — the decorated element's or a `::marker`'s — and not
the block's: a `<u>` with `text-decoration-skip-ink: none` keeps its rule
whole. And a rule's pieces go to the context as one list where it takes one
(`fillRects`): a word with descenders is several pieces, and a page of links
thousands.

**Resolving a URL is the component's; fetching one is not.** A host cannot
resolve a `url()` in a linked stylesheet: by the time a background is asked
for it is a computed value, and nothing says which sheet it was written in.
So given `baseUrl` (or an absolute `<base href>`) the component resolves
everything itself — markup against the document's base, a sheet's `url()`s,
`@import`s and `@font-face` sources against the sheet's own URL as it is
parsed (`absoluteUrls`, `css/parse.ts`) — and `onResource` and `onLink` see
absolute URLs. Without a base nothing is resolved, which is what every host
before it saw. `examples/browser/` is the host that does fetch, and the
place a fetching policy belongs: an HTTP cache every tab shares through the
profile, per-host pacing,
`file:` only for `file:` pages, no mixed content (a secure page's
stylesheets and fonts over an insecure connection are blocked and its images
upgraded, as a browser has it), no cookies.

**A URL HTML encoding-parses has its query in the document's encoding**
(HTML 2.4.2, "encoding-parse a URL"; `inEncoding` in `url.ts`). Only a query
an encoding cannot leave as UTF-8 differs, so a URL all ASCII is the
runtime's parse, and only one with something past it asks the codecs.
**Anything new that resolves a URL for markup or a page's API goes through
`resolveUrl` with the document's encoding, the host's `_resolve`, or the
facade's `encodingParse`**, never `new URL` alone, or `pushState` in a
windows-1252 document writes `%C3%A5` where every browser writes `%E5`. A
page's own `URL` and `fetch` are UTF-8's whatever the document is in, and so
is the Navigation API (`navigate()`, a precommit handler's `redirect()`),
which "parses a URL" where `pushState` encoding-parses: a URL HTML resolves
is encoding-parsed only where the spec's step says so.

**A page's `URL` and `URLSearchParams` keep their state in slots, and the
facade reads them there** (`URL_RECORDS`, `PARAMS`, URL Standard 6): a
URL's query object is made once and kept in step by its `href` and
`search` setters (`requery`), and its own changes write the URL's query
(`paramsUpdate`). The urlencoded parser and serializer work on bytes
(`formParse`, `formSerialize`): a body, a form's query and a page's
`toString()` all go through them, so **anything new that writes or reads
`application/x-www-form-urlencoded` calls them**, never a
`URLSearchParams`'s methods, which a page can replace, and never
`decodeURIComponent`, which gives up on a malformed escape.

**A reporting endpoint is a URL against its response** (Reporting 3.2,
`endpointUrl`): a `Reporting-Endpoints` or `Report-To` group written
relative, as WPT writes every one, is resolved against the URL of the
response that named it, the document's or a frame's, before a report is
sent to it. Sent as written, every `report-to` report went nowhere. **Anything
new that reads an endpoint out of a header goes through `endpointUrl`.**

**Mixed Content holds at every hop, and by who asks** (`mixedContent`, its
`element`). `load` holds each redirect to it as it holds the first request
(`nextHop`), and so does a frame's navigation (`_loadFrame`, through
`prohibitsMixedContent`), where an `<iframe>`, and an `<object>` that may
hold a document, were sent to an insecure URL at either hop. An image is
upgradeable only as an `<img>`'s: an `<object>`'s or an `<embed>`'s is
blockable, since its destination is no image's. **Anything new that sends a
secure document's request holds each hop to Mixed Content, and says which
element asked.**
A worker is held to it by its owner, whatever its own address
(`WorkerInit.mixed`, `ownerProhibitsMixed`): one a secure page makes of a
`data:` or a blob URL asked for `http:` at a redirect and was let through.
**Anything new a worker inherits of its owner's settings travels in
`WorkerInit`.**

**What a fetched stylesheet names is referred by the sheet** (CSS Values 4,
"fetch a style resource"; `_sheetNamed`, `_noteSheet`): an image, a font or
an import a `<link>`'s or an `@import`'s sheet names is asked for with the
sheet's URL as its `referrer`, under the policy the sheet's own response
said in `Referrer-Policy` (`sheetReferrerPolicy`), else the default policy,
never its document's. A `<style>`'s, and a `style` attribute's, are the
document's. So **a host that answers a stylesheet hands back its `headers`**,
or every sheet is of the default policy, and **anything new that asks for
what a sheet names goes through the node's `ask`**, which is the one place
that looks the URL up.

**The browser runs each tab's page in a `<Frame>`, and two things about a
pane are worth knowing before the next example makes one.** A pane is a
real child window on X11, so the pointer decides who gets a key: X hands it
to the deepest window under the pointer, and while that is the page the
browser's handlers never run (core's `<foreign>` documents the gap). The
page watches for the browser's chords and passes them back through a
callback (`examples/browser/keys.ts`) — only where the pane is its own
window, since on Cocoa the host forwards every key and would see a chord
twice. And a pane that is not showing is kept beside the window rather than
under `display: 'none'`: a `<foreign>` in a hidden subtree stays mapped and
is squeezed to one pixel, so the page inside would lay itself out again at
that width on every switch of tab. Both are core's to fix — an embeddable
window that selected no keys, a `<foreign>` that unmapped when hidden — and
the example's workarounds say so where they are. A pane kept aside is held
at the size the window last held still at, not the size it is now: one that
followed the window laid its page out again at every step of a drag, as
often as the tab showing, for pixels nobody sees.

**The browser's tabs share their profile through the file, not through the
browser** (`examples/browser/profile.ts`, docs/prd-browser-profile.md). A
pane's props are fire-and-forget, so nothing could ask the browser's process
for a request's `Cookie` header and wait; every tab's process opens the
profile's SQLite database itself, and a reader reads a table again only
where `PRAGMA data_version` says another connection committed. Two rules
follow. **The browser opens the profile and ends the last session before
any pane starts** (`endSession`), since a pane reads what is there as it
makes its first request; and **a jar reads its store at its first use, not
as it is made**, since an inline page's jar is made as `page.tsx` is
imported, before the browser has tidied anything. The directory reaches a
tab's process as `BROWSER_PROFILE_DIR`; the tab's key, which its
`sessionStorage` is kept by across a restart, is a prop (`PageProps.tabKey`),
told to the profile with `forTab` before any document runs.

**A new tab takes a process started before it** (`spare-pane.ts`). Some
0.7 to 1.2 s of a new tab's wait on a Mac, and up to 3 s, was its process
loading code before it drew anything, none of it the tab's own, so the
browser keeps one pane forked and loading `page.tsx` (`pane-preload.ts`,
and the scripts runtime where pages run scripts by default), and hands it to
the next `<Frame>` that asks for the same flags and environment: click to
first frame went from 1.3–3.5 s to 0.5–0.6 s. Two things are load-bearing.
**Nothing in a pane's environment may name its tab**, or no spare fits: a
per-tab value goes in the props. And **the preload neither awaits nor
listens for a message**: an `--import` still running holds back core's pane
entry, and a listener starts reading the IPC channel and takes the hello
the entry waits for. `BROWSER_SPARE_PANE=0` turns it off.

**A restored session starts the tab shown first** (`tab-start.ts`). Every
tab mounted its pane in one render, so six restored tabs forked six
processes at once and the tab shown asked for its page behind the five
nobody could see, two seconds later than alone. A restored tab that is not
shown is held, its pane not mounted, and the held tabs start one at a time,
nearest the shown one first, each once the tabs starting before it have
had their first `finish` or `stop` and a second more, or ten seconds
whatever they have done. Two things are load-bearing. **The tab shown is
never held**: the reducer starts it after every action (`shown`), so
anything new that changes which tab shows goes through the reducer. And
**a held tab has no page to tell it its title**, so the session keeps each
tab's (`SavedTab.title`) and the strip shows it until the page says one.

**`<Html scripts>` runs a page's scripts in a context of their own, and
what keeps them there is a few rules** (`src/html/scripts/`,
docs/prd-html-scripts.md). The engine is a `node:vm` context a document —
the example browser's, which runs it behind the toolbar's JS switch, and
which moved here so that a document's scripts are one prop. Each rule
closes a way out a DOM binding opens by accident:

- **An element is SVG's by what the parser's rule says of where it stands**
  (`inDrawing`, over `namespaceIn`), not by a list of names. The facade's
  list held some of SVG's names in lower case, where the parser keeps the
  capitals, and HTML's classes were asked first, so `<style>`, `<clipPath>`
  and `<foreignObject>` read as HTML's in a drawing, and DOMPurify removed
  them as out of place: every mermaid diagram lost its colours and its
  labels. A `<script>` stays HTML's, where scripts are run from, and what a
  script made with `createElement` stays what it was made, since a wrapper
  is made once.
- **The facade is source text.** `installDom` (`dom.ts`) is handed to the
  context by `toString()` and closes over nothing, so every object a page
  touches is the context's. Anything new it needs comes over the bridge as
  an op; an import there is unreachable at run time, and a host object
  handed in has the host's `Function` for its `constructor.constructor`.
- **Only primitives cross.** The bridge answers primitives and a host
  error as a coded string the facade throws as its own `DOMException`; the
  host hands an entry its input as a JSON string through `__in`, a
  non-configurable data property, so no page puts a setter where the host
  writes; and no entry lets a page's exception out, so the host never reads
  a page's object. An op that answered an object would be a way out.
- **An op is an entry of `DomHost._ops`**, a function of its own that `_opIn`
  finds by name. It was one `switch` of 514 cases: past the size V8's
  optimizing compiler takes, it ran in Maglev and compared an op's name with
  every case before it, some 100 ns a call where the table's lookup is 35.
  **Anything new adds an entry, never a branch in `_opIn`**, but for a
  family of ops a module of its own answers, which `_opIn` hands on by
  prefix before the table, as WebTransport's and WebSocket's are.
- **The tree changes are `<Html>`'s once a task.** An op marks the host
  dirty; the outermost entry's end refreshes (`settled`), and an op that
  asks the layout anything flushes first, since it has to answer from the
  change.
- **But an inline script a page's script puts in runs inside the op that
  puts it in** (`_prepareScript`, from `_connected`), as a script of its
  own (`exec`), `inert` from then on, with `currentScript` the outer
  script's again once it ends (`outerScripts`). Google's sign-in page puts
  its BotGuard program in a `<script>`, takes it out at once and reads the
  global it made, as jQuery's `globalEval` does: met at `<Html>`'s next
  read of the tree, it never ran. So **anything new that puts nodes into a
  document goes through `_put` or `_replaceAll`**, and **anything new that
  copies a script carries `inert` over** (`_copiedScripts`, HTML's cloning
  steps), or a copy of what `innerHTML` made runs. On Node the context
  runs the microtasks queued so far as the inner script ends, as it does
  for a worker's `importScripts`. An entry the host makes from inside an
  op runs none: it is called as a function (`_entryFunction`), never run
  as a script, since every `runInContext` checkpoints, and a `focusin` a
  `focus()` told ran a custom element's `connectedCallback` inside its own
  constructor. **Anything new that enters the page from inside one of its
  ops goes through `call`**. One with a `src`, and a module, is handed
  to the runner in the same op (`scriptConnected`), since a script made by
  a script and set `async` false runs in the order it went in
  (`forceAsync`, `inOrder`, `_runInOrder`), and the document's order is
  not that one: Google's module loader puts each module at the top of the
  `<head>`. Met at `<Html>`'s read of the tree, they ran backwards and a
  module ran before the one defining what it needs. **Anything new that
  makes a `<script>` element sets its `forceAsync`**, as `create` and a
  copy do. A frame goes the same way, whichever of the two it went in by
  (`_connected`): one `innerHTML` put in after the parse loaded only if a
  page read its `contentWindow`, so a player written in by a press on its
  poster, an `<iframe>` of YouTube's embed, was an empty box.
- **An insert's steps run in DOM's order, and what runs inside it waits
  for it** (DOM 4.2.3, "insert", steps 7 to 12). `_connected` runs a
  script parent's children changed steps first, a parser's empty script
  among them (whatwg/html#10188), then each thing put in in shadow-including
  tree order, a shadow tree's scripts with its host's. A frame holds no
  navigable until its own turn comes (`_framesPending`, which
  `holdsNavigable` and a window's `length` ask), and a referrer `<meta>`
  sets the document's policy at its turn, so a script put in before either
  does not see it. A `<source>` starts its media
  element's resource selection before the op (`bringsSource`). A tree op
  is a `[CEReactions]` method: what the host notes of custom elements while
  it runs goes in its element queue, run as it returns (`opReactions`), so
  a script put in with a custom element runs before the element hears it
  was connected. And the runtime drains the context's microtasks as each
  entry ends, `__exec` among them, so the observers are told only once a
  script run inside another's op ends (`notifyAfterScript`), or that
  script would find the record its own insertion made already handed on.
  **Anything new that runs at an insertion runs in `_connected`'s loop, at
  its place in tree order.**
- **The page's time is its own code's, counted at the bridge.** The
  runtime's watchdog counts all of an entry and nothing pauses it, so it is
  only the ceiling, five times the page's time; the engine counts the
  page's own with each op's time left out (`ScriptEngine._bridge`), and an
  op asked once it is spent throws a `TimeoutError`. Counted by the
  watchdog, a webmail page's 2.4 s forced layout was cut half way at every
  `getComputedStyle`. So **anything new that calls the host from the page
  goes through the bridge, and anything new that runs the page's code from
  the host goes through `_enter` and `_leave`**, or the clock counts one's
  time as the other's. A cut inside an op still runs no `finally` under it,
  and the host has `<Html>` make the document again
  (`interruptedSince`, `HtmlViewNode.interrupted`): **a flag of `<Html>`'s
  that a `finally` puts back is put back in `interrupted()` too.**
- **Every script compiled into the context has an `import()` callback**,
  rejecting with the context's own `TypeError` (`refuseImport`), the
  facade's installation included: a page's `eval`, `new Function`, string
  timers and `on…` attributes run from inside it, and an `import()` in
  them is found from it. Without one, the runtime refuses an `import()`
  with an error of the host's, and its `constructor.constructor` is the
  host's `Function` — which shipped in phase 1, because the escape test
  checked that `import('fs')` did not resolve and never read what it was
  refused with. Node calls the callback only under
  `--experimental-vm-modules`, so the engine runs nothing without it
  (`SCRIPTS_CONTAINED`), and Node 21 to 23 make the promise `import()`
  hands the page in the host's realm whatever the callback does, so it
  runs nothing there either (`importStaysInPage`). **An escape test reads
  what a refusal hands the page**, and what `import()` hands it, not only
  that it was refused.
- **A form and a select are proxies too, by index alone** (`indexedProxy`,
  HTML 4.10.3 and 4.10.7): `form[i]` is its `elements[i]` and `select[i]` its
  `options[i]`, which takes an option set at an index. `wrap` hands out the
  proxy, as it does a document's (`DOC_PROXY`), so every wrapper of one is the
  proxy and `INDEXED_SELF` maps the target back to it for the traps. Nothing
  runs for a key that is no array index, and own keys are the indices and a
  page's expandos, never the facade's fields: **anything new the facade keeps
  on a wrapper begins with `_`**, or `Object.getOwnPropertyNames(form)` lists
  it. A form's named properties (`formNamedItem`, HTML 4.10.3) are found only
  for a name nothing on its prototype chain has, and never for one that
  begins with `_`: HTML has them override its members, and the facade reads
  those members itself through the proxy, so `<input name=submit>` would take
  `submit()` from the facade's own code. **Anything new the facade reads off a
  form reads a member or a `_` field**, never a name a control could have.
- **A `DOMException` is made by `Error` for `new.target`, and holds nothing
  of its own** (`EXCEPTIONS`, Web IDL 3.14.1): so it is an error to
  `Error.isError` and has a stack, while its `name`, `message` and `code`
  are its prototype's branded getters and its interface object inherits
  only `Function.prototype`. A subclass's state is a slot of its own too
  (`QUOTAS`). **Anything that reads an exception's name or message reads
  the getter**, never an own property, which a page's `defineProperty` is
  all that makes.
- **A list is a proxy, and is live by a count kept in the realm** (`itemsOf`,
  `LIST_PROXY`). `NodeList`, `HTMLCollection` and the lists like them are
  legacy platform objects, whose indices are own properties nobody can set,
  which only a proxy gives: an `Array` subclass was the shape before, so
  `Array.isArray` said yes, `slice.call` made another list and held lists were
  snapshots, and `while (kids.length) parent.removeChild(kids[0])` never ended.
  A read is some 100 ns, less than the op a page does with what it read. A live
  list reads the host only where `treeEpoch` or `attrEpoch` moved since it last
  did, and a read of the host at each index would be a trip per element. Three
  things are load-bearing. **`KEEPS_LISTS` names reads alone**: an op it does
  not name moves the counts, which costs a read and is never wrong, so an op
  added to it has to change nothing a list holds. **A list that an attribute
  decides passes `readsAttributes`, and the attribute joins `LIST_ATTRIBUTES`**,
  or `setAttribute` leaves it as it was. **Anything new that runs the page's
  code from the host goes through an `entry`**, which moves both counts, as
  `__task` does for a module: the parser and the host change the tree only
  between two tasks, and nothing else tells a list so. A frame's realm counts
  its own ops, so a list of one realm is told of another realm's change to the
  same tree at the next task. And a held list that a page changes in a loop
  reads the tree at each step, which is what makes it live: 200 steps of
  `appendChild` over a held `getElementsByTagName` in a document of 6,000
  elements take 57 ms, where a snapshot took 1 and went on answering what the
  tree no longer held.
- **The global's own members check what they are called on, and its prototypes
  are immutable** (`globalThisOf`, `brandGlobal`, Web IDL 3.7.6, 3.7.7 and
  3.7.1). An attribute or an operation of the window's, read through an object
  made of it, a proxy of it or `document.all`, is a TypeError, and on null or
  undefined it is the window's. The pass makes each again around the function
  it was, once the install is over and again as a worker's global gives up the
  window's, so **anything defined on the global later is not checked**, and
  anything not configurable is made checked as it is defined (`branded`, as
  `unforgeable` and `location` are). It runs before `realmGlobals` and
  `realmGetters` are taken, so a frame's window in the page's realm shares the
  checked functions, and is a window to them (`windowMethods`), as
  Contentsquare and Sentry, which take the page's `fetch` from a frame, need.
  A window proxy hands a getter what it was read for, not its window
  (`windowProxy`'s `receiver`), or `Object.create(frame.contentWindow)` reads
  through to the frame's global. `Object.setPrototypeOf`,
  `Reflect.setPrototypeOf` and the `__proto__` setter refuse to move any
  object of the global's chain, walked as it is: **the facade moves it with
  `setPrototypeOwn`**, as `__becomeWorker` does.
- **A page's stacks are its own frames** (`stacks.ts`). Every task is
  entered from the host, and the runtime wrote every frame into an error's
  `stack`: any page read the user's home directory and the install's
  layout off an error it made, and an error logger sent them home. What
  the runtime reads as `Error.prepareStackTrace` is always a function of
  `lockStacks`'s, behind an accessor nothing can redefine: where the page
  set none, a formatter that keeps the page's frames, drops the facade's
  and stops at the host's — a `node:` module, an entry (`engine:__timer`),
  a file by its path — and where it set one, that formatter's wrapper,
  which hands it call sites of the page's realm for those frames
  (`CallSite`), answering primitives, `getThis()` and `getFunction()`
  `undefined`. vscode's extension host defines its formatter with
  `Object.defineProperty`, so the page's property is kept beside the real
  one (`own`), and `Object.defineProperty` and its kin answer for that one
  property from it. Three things are load-bearing. **No reader of the
  formatter is told from another**: Bun reads it outside the guard that
  keeps it from formatting a stack inside a formatter, so nothing in the
  getter can say who asked, and it answers the page what it answers the
  runtime, the wrapper, which a write turns back into the formatter, so a
  formatter read and put back is the formatter. **A call from the runtime
  is told by its list**: one holding a call site of the runtime's, which no
  page has, or a list of another realm's, as Bun's are, and anything else
  is handed on as it came. And **nothing written once page code can have
  run goes through `[[Set]]`**, which a setter on `Array.prototype` would
  hear. Node asks the error's global for its `Error`, and a page that
  replaced `window.Error` was handed the call sites, so that binding is
  locked too; Bun's `captureStackTrace` asks no formatter, so it is wrapped
  there, and hands the page's formatter the call sites of an error it has
  the runtime format. **Page code that runs while the runtime formats a
  stack is the way through left**: a page's formatter, or a getter on an
  error's `message`, that reads another error's stack for the first time is
  handed the runtime's own format, every frame in it, and nothing can stand
  between. A page sees a native `Error.prepareStackTrace` where it set
  none, its formatter's wrapper where it set one, and a `window.Error` it
  cannot replace, where Chrome has none of the three. **Code the engine compiles
  into the context is named**: the facade's as `FACADE`, which a stack
  passes over, and an entry as `engine:…`, where the page's stack ends. A
  script with no name is `file:///` on Bun, which reads as the page's.
- **The process's `unhandledRejection` is the engine's** (`watchRejections`).
  Every listener hears every rejection, and core's pane registers one that
  ends the process before the page's module loads, so a page's uncaught
  promise closed its tab though the engine listened too. The engine takes
  the listeners already there off and hands them every rejection that is
  not a page's. A test needs no setting node:test's listener aside: that
  it fails no test is the check. Its `rejectionHandled` is told of a promise
  the page handled in its own `unhandledrejection` as much as of one handled
  later, so **what is outstanding is what the page left unhandled through the
  event** (`rejected`, over the runtime's promise hooks, which see the handler
  as a promise made from it), or the page hears `rejectionhandled` of it.
- **XML is the host's and XPath is the host's** (`xml.ts`, `xpath.ts`). An
  expression walks every node it can reach, and through the facade that would
  be an op for each, so only the expression and the prefixes it names cross, a
  page's resolver is asked as the expression is compiled, and an attribute,
  which is no node of the tree, stands for itself as an `XAttr` and comes back
  as its element and its name. `_xmlTree` is the one way XML reaches the tree:
  htmlparser2 reads it leniently, so `readProlog` holds it to XML first, and a
  CDATA section is a `Text` in `CDATA_SECTIONS`, a text to everything but a
  serializer. A processing instruction and a doctype are both directives, so
  **anything that asks whether a node is a doctype asks `isDoctype`**, never
  `instanceof ProcessingInstruction`. **An attribute's name goes through
  `_attrName`**: `toLowerCase()` on one made draw.io's `vertexLabel` unreadable.
- **A window with an opener is a realm in its opener's process**
  (`scripts/popups.ts` on the host, `scripts/windows.ts` in the page,
  `src/html/popups.ts` for the seam, docs/prd-popups.md). `window.open` answers
  at once with a document, which no process boundary could, so a window is a
  `WindowSlot`: a number in a group that outlives every document it shows, each
  of which comes into it as its runner is made (`adopt`), and in each realm a
  proxy over that number. Eight things are load-bearing. **A window's first document
  is made inside the op** (`Popup.seams`), before any `<Html>`, with its opener's
  seams until a view lends its own, so anything new a realm asks of its seams as
  it starts has an answer with no view there. **What reads as a window through a
  proxy goes through `seen`**: `popup.opener === window` needs this realm's name
  for it, since a proxy is a realm's own. **A slot is found by what a window's
  documents share** (`windowKey`): a host's `session`, a frame's element, so an
  opener's next document reaches its popups; `SLOTS` is by that key, and anything
  new that makes a top-level document goes through `ScriptRunner`'s constructor.
  **What a page holds of a same-origin window it may hand another realm's op**, so
  a node's id is its realm's and `idOf` asks the host to hand it across
  (`__handOver`, `takeNode`): anything new that takes a node as an op's argument
  goes through `idOf`, never `node._id`, or it takes another node with no error.
  **A page's top is its host's** (`DomHost.top`): a popup
  shares its opener's tree and is a top of its own, so anything that reads the
  site for cookies asks its host. **A context runs its microtasks only as the
  host enters it**, so a promise of one realm that another's task resolves waits
  for that realm's next task: `await new Promise((go) => (popup.onload = go))`
  has nothing else to wake it. So windows join `_drainRealms`, as same-origin
  frames do, but only as a proxy is first read through (`windowReached`), and
  never for being in one group: linked in pairs, a page of ninety windows ran all
  of them after every task and timed out. **A window's `about:blank` is of what
  made it** (`DomHost.creator`), set before its realm is made, since a realm asks
  what context it is as it installs: anything new that goes by a document's origin
  or its security asks the host, never its address, which says `null` and not
  secure, and a service worker's client answers `origin` for the same reason. So
  is a frame's `about:blank` that takes a realm of its own, of the document its
  frame is in: **anything new that makes a runner for an `about:blank` sets its
  `creator`**, or the document's origin is `null` and it may start no worker of
  its own origin. A window's `about:blank` a navigation made is of the document
  that asked for it, which need not be its opener: the session's plan carries
  that document's base, origin, origin root and policies (`SessionInitiator`,
  from the realm whose code is running as the plan is made), kept by the
  document's number for a step back to it or a reload, and the runner takes them
  over the opener's. And
  **a group is
  kept out of the back-forward cache** (`salvageable`): a window another reaches
  stays where it can be reached. A host answers `popups.open`, and shows a window
  by mounting `<Html>`
  with `scripts.popup` for each of its documents, the first `source=""` at
  `about:blank`, which `useScriptedHtml` turns into the document `window.open`
  made. **Nothing but the seam says a window may open**: no `popups`, and
  `window.open` is null, as "Nothing is fetched, by construction" has it.

- **A frame's window holds the page's realm.** `contentWindow` is a
  WindowProxy over the window of the frame's current document, with the
  page's globals as they were before page code ran (`realmGlobals`), since
  scripts take a clean `RegExp` or `fetch` from a hidden frame. What it
  hands out is the page's own, so a script that changes what it took from
  a frame changes the page: a frame's script that is written into it never
  runs (core-js's would empty `Object.prototype`).
  Its `navigator` is its own all the same (`frameNavigatorOf`), the page's
  members over the same prototype, since a beacon is its document's: sent
  to that document's base, against that document's keepalive quota
  (`keepaliveGroupOf`). **What is on `Navigator.prototype` asks
  `NAVIGATOR_DOCS` whose navigator it is called on**, never
  `this === navigator`, or a frame's navigator throws `Illegal invocation`.
- **A custom element's state is the facade's; what happens to it in the
  tree is the host's.** The registry, and each element's state, definition
  and reaction queue by its wrapper (`customOf`), are in the page's realm,
  where its class and its callbacks are. Once a name is defined the host
  notes each element that may be one as it is connected, disconnected,
  adopted, given another attribute value or copied, in any document
  (`_custom…`), and the facade takes the notes after the op that made them
  and runs the reactions (`takeReactions`), before the method returns.
  Once a node has a scoped registry the host also notes every node
  connected, with its document (`_scoped`): a scoped registry's `define()`
  upgrades only in the documents its nodes were connected in, in the order
  each first was (its scoped document set), and that order cannot be
  worked out again later. **Anything new that puts a node into the tree,
  takes one out or changes an attribute goes through `_childList`, `_adopt`
  or `_changed`**, or its custom elements hear nothing of it, and a scoped
  registry's `define()` misses the document; **and the op that does it is in
  `MUTATES`**, or what the host noted waits in its log for the next op that
  takes notes, which may be one a constructor makes after a `define()` has
  come to the element: `frameWrite` was not, and an element written into a
  frame was upgraded in the middle of another element's constructor. `:defined` is the cascade's
  (`isDefinedElement`), told of an upgrade as a change of `-rx-defined`, an
  attribute no element has. A constructor gives its element NewTarget's
  prototype, which may be no node's, and a node's id is an accessor on
  `Node.prototype`: **what the facade tells the host of an element once its
  constructor has run uses the id it read before** (`upgrade`,
  `constructCustom`).
- **A form-associated custom element is told its form owner and its being
  disabled by what they come to, not by what moved them** (`faceWatched`,
  HTML 4.10.17.3 and 4.13.7). HTML resets a control's form owner in the
  steps of an insert, a removal, a `form` attribute and an id anywhere in
  its tree, and no note says which of those a form's id was. So after each
  op that may move either (`facesMoveWith`) and at each entry, the facade
  asks the host for every watched element's owner and state in one op
  (`faceStates`), and queues `formAssociatedCallback` or
  `formDisabledCallback` for what moved, after what the op's notes queued,
  so a control put into a form hears it was connected first. An upgrade
  asks the same of its element (`watchFace`). Two things are load-bearing.
  **What the host answers is what `internals.form` answers**
  (`customFormOwner` beside the facade's `formOf`): where the two differ, a
  callback is told an owner the element does not have. And **the parser's
  form pointer is none of a form-associated custom element's** (HTML
  13.2.6.1), in either.
- **`moveBefore` is the host's `move` op, which runs no removing or
  insertion steps** (DOM 4.2.3, "move"; `DomHost._moving`): an open popover,
  a modal dialog and a fullscreen element stay in the top layer, a script is
  not prepared, a nonce is not hidden, what blocked rendering still does, and
  a custom element is told `connectedMoveCallback`, or a disconnection and a
  connection where its definition has none. It is the same `_put` as an
  insert, so the records are an insert's, each marked as a move's
  (`markMove`), and what `<Html>` does for a record of nodes taken out asks
  `isMove` first: a moved element keeps its transitions and its animations,
  where `_takenOut` cancels a removed one's. **Anything new that `_childList`
  or `_connected` does for a node that goes or comes asks `_moving` first**,
  and anything new a view does for one asks `isMove`, and does it only where
  a move is meant to: a hover is, and a focus is not.
- **What an `<img>` came to is `<Html>`'s to tell, in the document and out
  of it** (`askImage`, `_watchImage`, `imageState`). `new Image()` is how a
  page preloads and how it tests for a format: Apple's product pages hold
  their whole setup on a `data:image/avif` probe, and with no `load` and no
  `error` they waited out a five-second timer. So an image in no document
  goes through the same `ResourceStore` as one in it, whose `settled` says
  which URL it was (`_imageSettled`, an index by URL, since `_lifecycle`
  runs at every layout and a page of images would walk them all). Three
  things are load-bearing. **Anything new that changes which image an
  `<img>` shows tells `_changed`, or `_imagesMade` for what no attribute
  write sets**, or a page waits for a `load` that never comes; a connected
  `<img>` that chooses its source is chosen in `_update`, so `askImage`
  leaves it owed and `complete` is false until then (`_imagesOwed`). **What
  is told goes through one microtask** (`_tellImage`), which is never inside
  the page's task, keeps the last of two sources set in one task, and runs
  before the one `_lifecycle` tells the window's `load` in. And **`image`
  moves no `opEpoch`**: it is a read, and a page reads `complete` in loops
  between its reads of a computed style. What an image answers before the
  engine is here is kept (`Early.images`), since an `onload` in the markup
  is still to hear it. An `<input type=image>` is such an image too
  (`isImage`): its `src` is asked for and told as an `<img>`'s, and its
  `type` coming to `image` asks for it, so **anything that tells an image's
  outcome asks `isImage`**, never `name === 'img'`.
- **`currentSrc` is what "update the image data" selected, a microtask
  after the change that ran it** (HTML 4.8.4.3.4; `__imageUpdate`,
  `imageSelected`). The host tells the page's realm of each relevant
  mutation (4.8.4.3.8) as it happens (`_imageUpdateOwed`), and the realm
  holds what `currentSrc` last read until a microtask of its own, queued
  then, reads it again: so a page's microtask queued after the change finds
  the new URL, and one queued before it the old. A `src` the store has, and
  no `src` at all, are told at once, as the update sets them before it
  awaits a stable state. **Anything new that is a relevant mutation of an
  `<img>` calls `_imageUpdateOwed` beside its `askImage`**, and a child put
  into or taken out of a `<picture>` is one for the `<img>`s it changes
  (`_pictureMutated`): an `<img>` that comes or goes, and every `<img>`
  after a `<source>` that does. What is selected is HTML's, the URL while
  it is on its way as Firefox has it, but for a lazy image that waits for
  the viewport, which reads `''` as in Chrome, since its request is not
  made.
- **A `<link rel=preload>` a script puts in is asked for, to hear `load` or
  `error`** (`_preloadLink`), and for no more: what it fetched goes through the
  network's cache to whatever asks next. `as=style`, `image`, `script` and
  `font` are `<Html>`'s own (`preloadKind`), the parse's and a script's alike:
  an image and a sheet through the store, which the element finds it in, and a
  script and a font through the host (`_askPreload`), whose cache the engine
  and the fonts find it in, each told as it settles (`_tellSheets`). **Anything
  new `preloadKind` answers for leaves `_preloadLink`**, or it is fetched twice. Squoosh's loader waits on it before it adds the script,
  and with neither told, its editor never loaded. **What a page draws of its
  own `blob:` URL is answered in `useScriptedHtml`** (`onResource`,
  `__blobBytes`), since no host could fetch one, a turn later, as it is asked
  from inside the page's ops. And **what crosses a thread keeps its kind**: an
  `ImageData` clones and a `File` stays one, with `fn` and `fm` on the wire,
  since `n` is a number's and `D` a `Date`'s: **a new clone tag or key is checked
  against `make`'s reserved ones**, which take it silently for something else.
- **What a page asks of a media element is the player's, kept by
  element.** `play()`, `pause()`, `muted`, `volume`, `playbackRate` and a
  seek are the facade's state (`mediaAsks`) and one `mediaState` op each;
  `<Html>` keeps them for the element (`setMediaState`), lays them over
  the markup's in each `MediaRect`, and `videos.ts` hands them to core's
  `<video>` as props that tell the player it has — never in the key, which
  would make a new player. Kept by element, so a hidden video a page paused
  is mounted paused, and `paused` is left out until something says, so
  `autoplay` still plays. **Anything new that tells a player what to do
  goes through `setMediaState`**, a press on `controls` included, or the
  next prop a script sets is no change and the player is not told. An
  `<audio>` is the same through `sounds.ts` and core's `<audio>`, mounted
  from the first time it is told it plays until its end (`_sounding`),
  out of the document as much as in it. **What an audio's player says
  comes back** (`soundEvent`, the `__player` entry, `mediaPlayed`): its
  length, its time, its end and its failure are the page's, and the
  model's clock runs at most `PLAYER_AHEAD` past what the player last
  said, so it waits while the player does. A video's player says nothing
  back yet. **Anything new that makes a media element play or stop goes
  through `mediaSync`**, which keeps `playingMedia`: what a document going
  into the back-forward cache pauses besides what is in its tree. **Where the page's
  requests reach a network (`network`, `hasNetwork`), the page loads the
  media itself as far as its metadata**: the host fetches the source
  (`_mediaFetch`), reads its container's head (`scripts/media.ts`) and
  tells the facade the duration, the size and how much has arrived
  (`__media`), and the facade runs HTML's load algorithm, ready states,
  stall timer and clock over that (`mediaLoad`, `mediaReady`,
  `mediaSync`). **The bytes stay host-side**: parsed in the page's realm,
  another origin's would be readable by any page that patched a
  `Uint8Array` method. And `mediaSync` is what tells the host the flags
  `:seeking`, `:buffering` and `:stalled` read, so **anything new that
  changes a media element's paused, network or ready state, its seek or
  its stall calls it**. The fetch is a resource timing entry of the
  element's, its local name the initiator type, told as the fetch ends
  however it ends (`timeIt`): it calls the fetch seam itself, not
  `_fetchFor`, so its one hop is stamped on the final response. **A
  `data:` or a `blob:` source is read on the host, never asked of the seam**
  (`_mediaDataResponse`, `_blobResponse`), which refuses every scheme but
  HTTP's, and is timed by nothing, as Resource Timing times HTTP(S) alone:
  anything new that fetches for a media element reads those two first.
- **A module is linked once and evaluated once** (`_linked`, `_evaluated`),
  however many `import()`s wait on it — the runtime allows each only once,
  and two concurrent imports handed a module mid-evaluation read its
  bindings before they were set. **What settles a page's promise from the
  host runs only at the next entry** (`microtaskMode: 'afterEvaluate'`), so
  an `import()` drains the context once it settles (`_drainLater`). And
  **the host never reads what a page threw**: a module's error goes to the
  page through `__thrown` to be reported there, under the timeout.
  **What a module imports is fetched under its importer's fetch options**
  (`_optionsOf`, `ModuleReferrer`): the host makes them for a graph's root,
  from its `<script>` and its response's `Referrer-Policy`, and the engine
  keeps them by module without reading them and hands them to `load` with
  the importer's URL, which is the request's `referrer`. Without them a
  descendant went anonymous, referred from the document, under the
  document's policy. **Anything new that fetches a module for a graph hands
  `_fetch` the importer.** A classic script's `import()` is its script's
  the same way (`_classic`, by what `exec` compiled it to): the runtime
  hands the hook the script that defined the calling code, `eval`'s and
  `Function`'s included, and its base URL is the one it was prepared with,
  an external one's where its response landed, and `about:blank` where its
  errors are muted. Code no script of the page's defined — an event
  handler, a string timer — resolves against the document's base now. So
  **anything new that runs a page's classic script hands `exec` its
  `from`**, or what it imports later resolves against the document's
  address and goes without its nonce. A module is at where its response
  landed too (`module`'s `landed`), and kept in the map by the URL asked
  for.
  **A module is its URL and its type** (`_fetch`'s key): a JSON or a text
  module, which an import's `type` attribute names, is a `SyntheticModule`
  beside the script at the same URL, its value made in the page's realm (the
  page's `JSON.parse`, taken before page code runs), and judged by its own
  MIME rule (`judgeScript`'s `type`). The attributes are read from both of
  the runtime's hooks, the linker's `extra` and `import()`'s third argument,
  so **anything new that names a module goes through `_typeAsked` and
  `_moduleType`**, or an import with a `type` is fetched as a script. A
  script's key is its URL alone, as before, so a page with no attributes
  pays a loop over none. **A fetch that failed leaves no entry**, and is
  asked for again at the next import; and it is `UNFETCHED`, which makes its
  graph's script the element's `error` and is reported to nothing else, where
  a module that did not parse or link is reported and is an external
  script's `load` (HTML's "execute the script element").
  **A module script's error is one object, told in the turn it is known,
  with its element's `load` straight after it** (`module`'s `settled`):
  what a graph threw is read off the module as it errs (`errorOf`) and not
  from its promise, which a microtask later let an `async` script's turn
  come between an error and its `load` — but for a `null`, which is all a
  module the timeout stopped holds, so the promise says (`thrown`); one that did not parse stays in
  `_modules` as that failure, and the runtime's `SyntaxError` is made the
  page's once (`_parseError`), so every `<script>` of it and of what
  imports it hears the same error. The runtime links no errored module into
  another graph, so a graph that imports one is handed a module that throws
  what it threw (`_thrower`), one a graph. **Anything new that reports what
  a module script came to goes through `settled`.**
  **A blob URL a realm made is read by that realm, as the module is asked
  for** (`_blobModule`): no host has a network for it, so every `import()`
  of one failed to fetch, and read then, a revocation straight after the
  `import()` takes nothing. Its type is the response's, held to what the
  module is imported as (`blobModuleAllowed`); a blob the realm did not make
  is still the host's to find.
- **What a page feature-detects or assigns is the IDL's, not the facade's
  reading of it.** A property a style has answers `in`
  (`isStyleProperty`, from `declaredProperties`): Vue 2 writes a name only
  where it finds it there, so every `:style` binding on StackEdit came out
  as `undefined: 44px`, and jQuery looks the same way. A missing interface
  brings a polyfill: Next.js's
  IntersectionObserver polyfill re-measured every target at every
  mutation, because `IntersectionObserverEntry` was missing. A getter with
  no setter throws in strict code, as `contentEditable` did for
  CodeMirror. A serialization that is close but not exact breaks what a
  page builds on it: `cssText +=` needs the trailing `;`. An attribute is
  an accessor on its interface's prototype, never a field of the
  instance: GitHub's delegated-events takes `currentTarget`'s descriptor
  off `Event.prototype` to shadow it on the event, and found none. What the
  facade keeps of an instance is no enumerable key of it either, since a
  browser's own enumerable keys are its `[LegacyUnforgeable]` attributes
  alone: a node's are behind a private field, and an event's are
  defined unenumerable as it is made (`keptBy`), as hiding them after is a
  reconfiguration V8 takes its slow path for, some fifteen times the cost.
  A node's wrapper is made for every node a page first walks to, so even
  `defineProperty` on a fresh object is too dear there, 0.17 µs a field:
  **what a wrapper keeps of its node goes in `NodeState`**, stamped on by
  `NodeSlot` and read through an accessor on the prototype, never as a
  field of the wrapper (`docs/design-node-wrappers.md`). And **an op that
  hands out nodes in bulk answers through `_handOut`**, which tells what
  each node it numbers first is, so `idList` wraps them with no `info` op
  each.
  WPT's dispatcher sends what a remote context's function comes to as JSON,
  and with an event's target one of its fields, the `pageshow` event every
  back-forward cache test awaits came round to the window's `window` and
  threw. **Anything new an event keeps goes through `keptBy`**: what `Event`
  and `PageTransitionEvent` keep does, and the other events' fields do not
  yet, so a `MouseEvent`'s view and a `MessageEvent`'s source still come
  round to a circle. The
  global's methods are its interfaces' as well: Shady DOM, which YouTube
  forces, copies `addEventListener` off `EventTarget.prototype` and calls
  the copy on the window, which had its own and inherited none, so the
  global inherits from `Window.prototype` and `EventTarget`'s methods
  know a window when they are called on one (`windowMethods`). A method
  acts on what it is called on, never on the window it was read from:
  YouTube binds a hidden `about:blank` frame's `history.replaceState` to
  the page's `history`, and one that kept its frame's session refused the
  page's URL (`historyOf`). A mixin's members are each interface's own,
  never a class's between it and its parent: ParentNode's `children` was,
  Shady DOM's copy off `Element.prototype` was nothing, and YouTube's
  stamper stamped its masthead twice. **A new mixin is copied onto its
  interfaces**, as ParentNode is after `XMLDocument`. And what no script
  can make is stood in for by what keeps the comparisons a page makes:
  `document.all` is `NaN`, falsy and equal to nothing, since polymer-resin
  passes a falsy value through only where it is not `document.all`, and
  as `undefined` every binding to `undefined` came out "zClosurez". And a
  reflected attribute the facade leaves out is an expando that changes
  nothing: github.blog's menus open by `ariaHidden`, and Google's sign-in
  page sandboxes a frame through `sandbox.supports()`. **Anything new that
  reflects a content attribute joins `REFLECTED`**, as the kind HTML 2.6.1
  gives it, read and written by `attrValue` and `_setAttr`, past a page's
  own `getAttribute`: read with `parseInt`, a `long` took a vertical tab for
  white space and `-0` for itself, and an enumerated attribute answered
  whatever it was set to, which WPT's `html/dom/reflection-*.html` found
  for some 27,000 of its subtests. How a callback is
  called is the IDL's too: a global's `onerror` is handed an error's
  message, file, line, column and error rather than the event
  (`globalError`), and Closure's handler read the event as the message's
  string. Listing the getter-only accessors on the facade's interfaces,
  and checking each against the IDL, is a quick way to find the next one.
  When a stand-in hands its callback what it has counts as well: an
  observer hands every entry it has in one call. Wikipedia's contents pick
  the heading above the top out of all their entries, and an
  `IntersectionObserver` that called back once a target had them mark
  every section in turn, with a layout each, five times a second while the
  article scrolled. A library's
  reading of a standard counts too: css-select reads a query from an
  element as jQuery does, `:scope .a .b`, where the DOM matches the
  selector against the whole document, so `el.querySelectorAll('.a .b')`
  found nothing whose `.a` was above `el`. **A page's selector goes
  through `_query`**, which compiles it as the DOM does and keeps it.
  And **what it finds is walked by `firstUnder` and `allUnder`**, in the
  order css-select walks, with no call a level: TodoMVC's scripts find a
  todo by `[data-id="…"]` from the document, through a page of thousands
  of elements, and the recursive walk was most of what a query cost. A
  lone `data-` attribute with a value is a lookup of the attribute
  (`QUERY_DATA`), since css-select matches its value with its case; an
  attribute it lists as matched without one is no such lookup.
- **A document's mode is its parser's** (`isQuirksDocument`, HTML
  13.2.6.4.1): a document with no doctype, or an old one, is in quirks mode,
  which `compatMode` says and which makes the body, not the root, the
  viewport's scrolling element where it scrolls nothing of its own
  (`scrollingElement`, `_viewport`, CSSOM View 7). The parser's own document
  is the page's, so **a document the host makes from what a parser read
  takes the mode with `keepQuirks`**, as `_documentOf` does, but for an
  `iframe srcdoc` document, which is never in quirks mode, and a document
  made to show an image, a media file or text. Whether a body is
  potentially scrollable reads its root's `overflow` as it computed, which
  `getComputedStyle` answers too (`computedOverflowOf`): the style holds
  `visible` once the value went to the viewport (`propagateOverflow`), so
  **anything that answers a page a root's or a body's `overflow` reads
  `computedOverflowOf`**, never the field. And so **anything that asks
  whether a style came out as it was asks `sameComputedOverflow` beside
  its fields**, as `sameStyle` and `hoverChange` do: a sheet a head's
  scripts came before gave the `<html>` `overflow: scroll`, its fields read
  `visible` before and after, and the build kept the old style, so the
  viewport kept the overflow it had and `scrollingElement` was the body.
  A quirks document's tree says so (`BoxTree.quirks`), and its percentage
  heights take the percentage height calculation quirk (Quirks Mode
  Standard 3.5, `quirkBase`): a box whose `height` is a percentage, in an
  `auto` block container, resolves it against the first containing block
  up with a height, kept beside `percentHeightBase` (`QUIRK_BASE`) since
  only such a box takes it.
  **Anything new that hands a box its percentage base in a quirks document
  hands it `QUIRK_BASE` too.** Nothing else lays a quirks document out
  otherwise yet: its tables, its body's height and its line heights are a
  standards document's. A stylesheet a quirks document asks for says so
  (`ResourceRequest.quirks`), since the network that judges a sheet's type
  knows no document: one of the page's own origin is a sheet whatever its
  type there, but under `nosniff` (`sheetTypeAllowed`). **Anything new a
  host is to judge differently in quirks mode is said on the request the
  same way.**
- **A page's `location` is `[LegacyUnforgeable]`** (HTML 7.2.4): its members
  are own properties of the object, fixed in place, beside `valueOf` and
  `@@toPrimitive`, and the page holds a proxy over it whose prototype stays
  and that takes no end to what it holds. So **anything new on `Location` is
  defined on `locationOwn`, configurable until the loop after the interfaces
  fixes it, and calls `isLocation(this)` first**, which is what WPT's
  `location-non-configurable-toString-valueOf` and its kin read.
- **An `on…` handler is a listener in the place it was first set in**
  (HTML 8.1.8.1): `activateHandler` puts a slot in the target's
  `_listeners` as it comes to be something, `invoke` runs it there, and
  null takes it out, so a listener added before `onload = f` runs before
  `f`. Run before every listener, an `onloadend` set after a page's
  `addEventListener('loadend', …)` ran first. A content attribute set or
  taken out moves it the same way, and one the parser set has the first
  place, but for a `<body>`'s window-reflecting one made after a head's
  scripts listened, which `__mutated` places as the host says it was
  made. **Anything new that sets a handler goes through `setHandler`**,
  never `_handlers` itself: written there, the handler has no slot and
  runs before every listener, as it used to.
- **An event a page made is set up before it is dispatched, and is
  dispatched once at a time** (`initEvent`, `UNINITIALIZED`, DOM 2.5 and
  2.9). `createEvent`'s is uninitialized until an `init…Event()` sets it
  up, which clears its stop and canceled flags as well, and does nothing
  while it is dispatched; `dispatchEvent` refuses one being dispatched or
  never set up with an `InvalidStateError`, before it touches `isTrusted`:
  a listener that dispatched the event it heard had made the user's
  `DOMContentLoaded` untrusted. **Anything new that makes an event for
  `createEvent` goes through `uninitialized`**, and anything that reads a
  listener's options reads them through `listenerOptions`, as Web IDL
  reads them, whatever the callback is.
- **What HTML gates on the user's gesture reads the realm's activation.**
  `__event` notes an activation-triggering press or key (`lastActivation`),
  `hasTransientActivation` holds for five seconds after, and
  `consumeActivation` spends it where the spec consumes it, as
  `showPicker()` does: anything new that needs a gesture asks those, never
  `stickyActivation`, which says only that the page was used.
- **What a page waits on settles.** A stand-in that answers and never
  finishes is worse than none: `animate()` handed back an object whose
  `onfinish` was never called, so a menu that hid a panel at the end of its
  fade drew every panel it had opened. An `Animation` keeps its timing and
  its promises and tells `finish` when the timing ends (`liveAnimations`).
- **An animation's state is the spec's, and so is the clock it reads.**
  `Animation` keeps Web Animations' start time, hold time, pending rate
  and pending tasks and runs its procedures step by step, and
  `document.timeline` is read once a task (`taskNow`): WPT's
  `waitForNextFrame` asks for frames until the time moves, and a clock
  read live answered it with no frame at all. A frame runs the resize
  steps, the scroll steps and the media queries' changes
  (`renderingSteps`), updates the scroll-driven animations, sends the CSS
  animations' and transitions' events each document owes, then runs
  `requestAnimationFrame`'s callbacks in a task after its microtasks, which
  is where a browser's checkpoint puts a finished promise. **Anything new
  that reads the document's time reads `taskNow`**, and anything a frame
  must do before the page's callbacks goes in `runFrame`'s first half, in
  the order HTML's "update the rendering" has it.
- **What a frame tells, it takes from the host at that step.** The scroll
  steps take the targets that scrolled — each scroll container in a
  document the realm runs, and a scriptless frame's document whose pane
  did — from `DomHost.scrollPending`'s list, whole, before any is told, so
  what a `scroll` listener scrolls is told at the next frame; and "send
  events" takes each view's CSS events (`takeCssEvents`), the page's and
  then its frames' in tree order (`_inDocOrder`). Both ops are asked at
  every frame. Told on timers of their own, a scroll container's `scroll`
  came after the media queries' `change`, a scroll a listener made came
  before the next frame's `resize`, and a `transitionrun` before or after
  the frame it belonged to, by however busy the thread was — WPT's
  `new-scroll-event-dispatched-at-next-updating-rendering-time`, the last
  of the webcompat area. **Anything new that tells a page of a scroll goes
  through `scrollPending`, and a view never pushes its CSS events**: it
  says it owes them (`onCssEventsOwed`), at once, from inside the pass that
  made them, and only so that a frame comes where none is coming
  (`__cssOwed`, `__scrollsOwed`). A frame document with no realm of its
  own says so to the page's runner, as its events and its scroll
  containers' do; a view whose events reached a realm it does not have was
  why its `transitionrun` reached no one.
- **Each document a realm runs has a viewport of its own.** The page's is
  its pane; a frame's document with no realm of its own has its frame's
  content box (`viewportFor`), which its window's `innerWidth`,
  `matchMedia`, `visualViewport`, `resize` and animation frame callbacks
  answer for and run in, after the page's in tree order. **Anything new a
  window answers from its viewport reads its `Viewport`**, never the
  page's `viewport()`, and is fired at the window's own target, which its
  listeners hear as the window (`targetWindows`). The steps read every
  viewport they run for from the host once a frame (`rendering`), and the
  host wakes a realm with no frame coming only where what it answered last
  moved, looked at after each paint (`renderingMoved`) — so **anything new
  a media query is answered from joins `mediaEnvironment`**, or a list
  hears no `change` when it moves. A list no listener hears, and a frame's
  viewport nothing watches, is let go (`_heard`, `watched`): a page that
  listens to a list while a component is mounted makes one at each mount.
- **What an animation draws follows the timing the page reads, never
  beside it.** The realm keeps the timing, and tells the host the effect
  and where the animation's time is, as a JSON string and a time, a rate
  and whether it runs, each time either changes (`Animation._report`, the
  `animation` op); `<Html>` samples the frames on its own clock from there
  (`css/scripted.ts`), above the CSS animations. A finished one is held
  where the realm finished it, before `finished` resolves, so a page that
  reads or commits the style in its `onfinish` finds the last frame. So
  **anything new that moves an animation's time — a setter, a method, a
  timer of its own — ends in `_schedule` or `_report`**, or what the page
  reads and what is drawn come apart. An element a script animates styles
  alone (`sharedStyleFor`): two items alike in every attribute share a
  style, and the one faded in took its twin's at the next build. And it
  is never lifted onto a layer (`liftOf`): a layer's frames are sampled
  ahead, which a seek, a pause or a cancel from the page can take back at
  any time.
- **A scroll timeline's time is the last frame's, on both sides of the
  bridge.** The realm's `ScrollTimeline` and `ViewTimeline` are measured
  as they are made and again at each `runFrame` (`snapTimelines`), and a
  page reads that until the next; the cascade's style asked for between
  frames — a `getComputedStyle` after a page sought a scroll-driven CSS
  animation — reads the timeline its element was last styled with
  (`AnimationTimeline.heldProgress`). **Anything new that reads a scroll
  timeline's geometry in the realm reads `_snapshot()`**, and anything
  that forks the timeline for a style between frames hands the fork
  `heldProgress`, or a page that scrolls and reads in one task reads the
  new scroll, which WPT's sampling tests hold to the old. And a CSS
  animation on a scroll's timeline keeps its time apart from the clock's
  (`ScrollRun`): what a page does to one reaches it through
  `CSSAnimation._tellScrolled` (`seekScrolled`), held, started or aligned,
  and a view timeline's subject is placed by `_viewPlace` alone, which
  holds its `auto` insets and its sticky reach.
  **What a scroll-driven CSS animation owes the page is decided in a frame
  alone** (`AnimationTimeline.framing`, set by `_makeFrame`, which runs
  with no layout owed): any other pass computes styles before the layout
  they make, and reads a timeline where the last layout had it, so an
  animation made in the task that moved its subject was told
  `animationstart` from where the subject no longer was. Such a sample
  draws as it is, decides no phase, and leaves the target to be sampled
  again after the layout (`STALE_AT`). Anything new that decides a
  scroll-driven animation's phase asks `framing` too.
- **A page's geometry is in two places, and a read takes the one its
  attribute names.** `getBoundingClientRect` is `elementRect`, drawn
  through every transform and moved by every scroll, a box fixed to the
  viewport and what is in it moved where the pane's scroll draws them
  (`_moveToViewport`), as paint and the hit test move them; a header fixed
  `top: 30px` read -470 on a page scrolled 500px. And for the offsets the
  pane has now: a `scrollTo` moves them at once and `abs` at the next
  pass, so a page that measures straight after its own read -470 again.
  `elementRect` and `elementAt` measure from `_scrolledOrigin` — `abs`
  moved by the scroll since a pass placed it, noted where core calls the
  element only after one, its paint and the blit's `viewportFixedRects`.
  A scroll down a page asked for before the pane had the extent for it is
  held for the pane's next pass (`oweScrollDown`), and the page's `scrollY`
  is there already, so what is fixed to the viewport is moved by it too
  (`_pageShift`): read without it, a box fixed `bottom: 50px` under a
  `scrollTo(0, 300)` the first scripts made was 300 above the viewport's
  foot. Not a sticky box, which `_viewportAt` places for the held scroll.
  **Anything new that answers a page in `elementRect`'s coordinates
  measures from it, through `_pageShift`**, and what core asks — paint, damage, the cursor, the
  text accessors — keeps `abs`, as core's own nodes do until the pass.
  So a rect cannot say whether a scroll moves its box, and what scrolls
  for an element asks, through `HandleInternals` (which
  `useHtmlHandle`'s handle has and `HtmlHandle` does not declare):
  `viewportMoves` of the viewport — the axes a scroll of the pane moves
  an element on, none for what is fixed to it but those a fixed box
  follows its anchor on — and `scrollMoves`, the rule
  `applyScrollOffsets` moves boxes by, of each scroll container. A focus
  stop of what is fixed is cut to the viewport (`_stopRectOf`), so core's
  own scroll of what it focuses into view never scrolls for one: the
  page's focusing steps do, on those axes.
  `scrollIntoView` scrolled the page 30px on for that header, and a list
  300px for a box absolute in a `position: relative` wrapper around it,
  where Chrome scrolls neither: no scroll moves a box positioned against
  something outside it. The sticky boxes the viewport holds are placed
  from `_scrolledOrigin` whoever asks, core included (`_followViewport`),
  since they are one placement and not one per asker: placed from `abs`,
  a header held at `top: 0` read -492, and placed for the next pass when
  a page asks and for the last when core does, a hover between a page's
  `scrollTo` and its pass would move them back and forth. So until that
  pass, a point core asks about finds a held box where the pass will draw
  it. `offsetLeft` and its
  kin are `offsetRect`, where layout put the box before either, from the
  offset parent's padding edge. Primer's `<Tabs>` slides a pill under a
  tab in a strip that scrolls by its `offsetLeft`, and the document's x
  answered for it put the pill as far past its tab as the strip is from
  the page's edge. A custom property's name keeps
  its case wherever the facade carries one: `el.style` lowercased
  `--brand-Tabs-slider-width`, a property Primer's sheet never reads, and
  the pill came out as wide as its borders.
- **An `IntersectionObserver` is measured by the host, and asked again
  after each paint.** Each frame hands the host every observer's root and
  targets in one op (`intersections`, `HtmlViewNode.intersectionsOf`),
  which measures them in `elementRect`'s coordinates — each target's
  bounding box, and what the boxes around it leave of that as far as the
  root (`intersectionClips`) — and the facade does the rest of 3.2.8: the
  root margin, the ratio, the thresholds, the entries. Nothing tells the
  realm that a layout, a scroll inside the document or an image's arrival
  moved a target, so the host asks the last frame's question again after
  each paint and wakes a frame where the answer moved
  (`DomHost.renderingMoved`); **a frame with no target left says so with
  an empty query**, or the host measures after every paint for good. And
  **an observer's targets are measured together**, the layout and the
  viewport's follow once for all of them: once a target, that was most of
  a measurement. It had been a stand-in that reported each target once,
  whole, and joshwcomeau.com's header, which hears that it is stuck from
  an observer with `rootMargin: "-1px 0px 0px 0px"` and a threshold of 1,
  never put its glass on. **A target in another document than the
  realm's is measured in the view that draws it** (`_throughFrames`), with
  the viewport for its root, and cut by each frame's content box and what
  shows of the frame up to the realm's document; its box is told in its
  own viewport, and the root and its margin are still the realm's to cut.
  An element of the realm's document is no root of it. A target of
  another realm of the page's is handed over for this realm's id
  (`observedId`), the entries naming the element the page passed, and a
  popup's is measured in its own viewport, which its paint asks the other
  windows of its group to look at again (`intersectionsMoved`). An observer in a
  frame's realm with the implicit root measures against the top-level
  viewport, through every frame up to it (`_throughFrames`, which finds the
  page's document from the top of the tree, since a frame's realm knows no
  document above its own), its root told as numbers, `T`, or `X` with no
  root bounds across origin-domains; a document for the root is that
  document's own viewport (`_inFrameDocument`, `D`). A paint of any realm's
  view asks every other realm of the tree that observes something to look
  again (`othersPainted`, over `DomShared.observing`). A frame drawn through
  a transform places its content where it was laid out (`laid`), since a
  projection's bounds reach far past the viewer, and one its matrix
  flattens shows nothing (`flat`).
  A table whose `overflow` would scroll is no content clip, since overflow applies to no
  table (`scrollingTable`); a clip path that encloses no area hides all
  of what it clips, an edge that only meets the root counting for nothing
  there; and the scroll margin grows a scroller's clip path as it grows its
  overflow clip, and the viewport's, past the root margin, for the implicit
  root. A frame's paint
  tells the page's runner as well as its own (`_onPaint` in `frames.ts`),
  or what it laid out after the page's last paint is never asked again: a
  frame with no realm has no runner to ask. **A shape in an
  inline `<svg>` is measured by its outermost `<svg>`**
  on the host (`svgStandIn` in `scripts/host.ts`): it has no box of the
  document's, so its drawn box (`svgAnswer('drawn')`, its lengths, its
  `transform` and its style's) is cut by what shows of the drawing, and by
  nothing where the drawing is the observer's root. The facade hands over
  the targets as they are, so a page's realm decides nothing of it. And a
  target with no box is told with no root bounds, as Chromium tells it.
  Anything new that hands the host a target it has no box for goes through
  the stand-in, or it is told 0 by 0 and never in view.
- **A `ResizeObserver` is told in the frame, and measures only where the
  boxes moved.** Its steps run after the animation frame callbacks and
  before the intersection observers (`updateResizeObservers`, Resize
  Observer 1, 3.4): a pass delivers only what is deeper in the flat tree
  than the shallowest target the pass before told of, and what is left is
  the loop error and the next frame's. It had been a timer of its own, a
  tenth of a second, which WPT's helper reads as a notification late, and
  a callback that resized what it watched was told again and again. The
  host asks for a frame after a paint that moved the boxes, while an
  observer watches (`renderingMoved`, the `geometry` op's second
  argument) — but where a layout is still owed it asks 32 ms later
  (`_resizeMoved`), since a frame then lays it out in the middle of a
  drag's step, which the drag counts as a slow frame. A frame's later
  passes measure every target but where the viewport is held
  (`viewportHeld`): what a callback changed is no stale layout yet. A frame first asks the host what the boxes
  were laid out and scrolled as (`geometry`, `HtmlViewNode.geometryKey`):
  a key that moves with every invalidation, layout, restyle in place,
  frame and scroll of a box (`_geometry`), with the pane's scroll and the
  element's size, and is new at each ask while a change waits to be laid
  out. A frame that finds the key as the last left it measures nothing,
  but for a target observed since or one a depth skipped. **Anything new that moves a box
  without going through one of those bumps `_geometry`**, or an observer
  is not told the size its target came to. Measured at every look, a
  webmail page's observers were most of what it cost at rest: 6 to 8% of
  a core, where it is 1 to 3.
- **The facade runs in the page's realm, so its own work calls what a page
  replaced, and an op that only reads moves no count.** `opEpoch` counts
  the ops that may change a computed style (`getComputedStyle`'s cache) or
  the document a frame holds (`frameDocumentOf`'s): a read — `computed`,
  `customProperty`, `frameDocument` — leaves it, or a page that reads
  between two reads of a style has the whole style read again. And a
  builtin the facade calls on a path a page runs in a loop is one the page
  may have put its own hand in: the Guardian's ad wrapper replaces
  `String.prototype.replace` and reads every frame's window from it, and
  `getComputedStyle` made each property's name with `replace`, so each read
  of a style ran the wrapper hundreds of times, each frame read moved the
  count, and the next read read the style again — 17.7 million ops in a
  load. **Anything new on such a path keeps what it works out** (`camel`
  does) rather than asking the page's builtins again.
  The facade's own `Map`s are a class whose methods are its own, copied
  before any page code ran, and named `Map` at the top of `installDom`, so
  that every table there is one: WPT's maplike test freezes a
  `Map.prototype` of broken methods and never puts it back, and the
  facade's timers and wrappers were the page's maps. So **nothing in
  `installDom` names `Map` above that line, and a map handed to a page is
  a `NativeMap`**, read and written through `Map.prototype`'s copies, as a
  clone's is.
  A builtin a realm may lack is the same, and worse: `installBase64` puts
  the proposal's `Uint8Array.fromBase64` and `toBase64` in every realm
  whose runtime has none, a byte at a time into a `number[]`, and the
  bridge's bytes went through it, so a service worker that read a 2 MB
  body back from its cache spent 60 MB of its heap and died of the limit.
  **What the facade takes for the runtime's own it takes at the top of
  `installDom`, by its source** (`nativeOnly`), before the walk that marks
  every function of the realm's native, and never off the global as it
  runs.
- **Nothing the runtime settles from a task of its own may be a page's
  promise.** The context runs its microtasks only when the engine enters
  it (`afterEvaluate`), so a promise V8 resolves from a platform task —
  WebAssembly's asynchronous compile — is heard at the page's next timer,
  or never. The facade compiles a module at once, in the promise, and
  replaces the streaming forms, which on Node are the host's and refuse a
  page's `Response` with an error of the host's realm: a way out of the
  context, which the escape test reads.
- **A canvas's text is set by the engine and painted by the realm**
  (`src/html/canvas-text.ts`, `canvasRaster`). `layout.coverage()` is the
  one thing every engine answers for text drawn where a 2d context is not,
  so the host hands a string's coverage across, as a string of a byte a
  character, set up to four times finer than it is drawn. The realm reads
  it at points through the matrix (`coverMask`) and hands that to
  `paintCoverage`, so a clip, an alpha, an operator and a gradient reach
  text as they reach a path, and a letter lands at a quarter of a pixel,
  which is how near pdf.js's letter-at-a-time placing needs it. Three things
  are load-bearing. **A raster is kept by all it was set from**, the faces'
  `generation` among them, which a context reads once a task (`_textNow`):
  anything new a string is set from joins `canvasRaster`'s key and the
  `textSetting` that crosses, or a page draws what it drew before.
  **A context's units are nobody's display's**: `Cascade.canvasFont` works
  at a scale of 1, and a `font` is kept written out in pixels, so a raster
  of the same font is the same raster at 2x. **A face a page's `load()`
  answered for is one it draws in at once**, which a build otherwise reads
  at the next layout, so `canvasText()` brings the sheets up to date first.
  A worker has no engine of its own, and sets its text in the page's, in
  the faces of its own `fonts` alone (CSS Font Loading 3, 2.6): a face that
  loads there is handed across, bytes and all, before the set is ready
  (`WorkerFontFaceSet._tell`), to a set the page process keeps for that
  worker (`CanvasText.forWorker`, `WebFonts.apart`), which its families are
  read through. Set in the page's fallback, every CanvasTest square of
  WPT's worker text tests was another glyph. **Anything new a worker's text
  is set from crosses the same way**, and a document's faces are no
  worker's. `strokeText` is a band of
  the coverage's distance field, since no engine hands over outlines on
  every backend, so its joins are round and it draws no dash. **A font's
  lengths are its file's where its engine's are not** (`fileLengths`): the
  typographic ascent and descent of a face that sets `USE_TYPO_METRICS`,
  which every browser honours and ntk's `hhea` metrics do not, and the
  hanging and ideographic baselines of its BASE table, read off the fontkit
  font an ntk face carries; an engine whose faces carry none goes on with
  its own metrics and the guesses.
- **A canvas's pixels are the page realm's** (`CanvasState` in `dom.ts`),
  and the host is told what changed once a task (`markCanvas`,
  `canvasPut`). **So no pixel a page may not read ever enters the realm**:
  the host's `image` op hands over none of another origin's
  (`_imageClean`), and that refusal is the guard, since a page reaches
  whatever the realm holds. A canvas's taint and an `ImageBitmap`'s are
  kept for what HTML has a page told (a `SecurityError`, a
  `DataCloneError`), and a bitmap's state is in a slot by the bitmap
  (`bitmapOf`, `bitmapData`), never in a field a page reads or sets.
  Anything new that draws on a canvas marks the rectangle it
  changed, or the browser shows the canvas as it was, and one made with
  `alpha: false` keeps what it left there translucent, where marking makes
  it opaque (`opaqueWithin`). Paths are
  rasterized there too (`raster.ts`, source text handed to `installDom`
  as `webgl.ts` is), since a host context reads back a round trip late.
  `<Html>` draws the pixels in the canvas's box (`canvasImage`), in its
  place in the paint order, where a mount over the document had to be
  refused wherever anything was painted over it: up.com.au's logo, fixed
  over the top of its mascot's canvas, hid all of it. An `OffscreenCanvas`
  holds a `CanvasState` too, through the same 2d context code — its
  context's prototype is the canvas context's copied, so it is no
  `CanvasRenderingContext2D`, as in a browser — and its rectangles go to
  the `<canvas>` that handed it its control (`transferControlToOffscreen`):
  this realm's, or across the thread it was transferred over, as a frame,
  `{ k, s, d }`, that the realm with the placeholder puts (`canvasRoutes`,
  `canvasFrame`), and keeps: a page reads its placeholder as what it shows
  (`PLACEHOLDER_OF`, `PLACEHOLDER_FRAMES`, in `canvasBitmap`), and drew it,
  waiting for a worker's first frame, for good. **Anything new that can make a canvas's bitmap show or
  stop showing answers in `canvasShown`**, which `markCanvas` asks first:
  a canvas nothing shows marks nothing, and a placeholder's own bitmap
  must never reach the host over the frames of the canvas it gave its
  control to. A bitmap as a file is a PNG the host makes (`encodeImage`,
  `png.ts`, over node's zlib), whatever type was asked for. **A bitmap is in
  its context's colour space** (`colorSpace`, HTML 4.12.5.1.1), a colour
  set on it converted there before it is clipped (`colourIn`, the host's
  `rgbaIn`), so **anything new that moves pixels into a canvas or out of one
  converts them with `convertPixels`**, as `getImageData`, `putImageData`,
  `drawImage` and the host's copy (`flushCanvases`, which is shown sRGB) do.
  **A draw under a context's `filter` is painted on a layer of its own**
  (`_paintFiltered`, HTML 4.12.5.1.22's drawing model): at an alpha of 1,
  `source-over`, no clip and no shadow, the filter run over what it covers
  and as far as the filter reaches past it, on the host by `<Html>`'s own
  filter pass (`canvasFilterRun`), and the layer composited as an image
  with the context's alpha, operator, shadow and clip, which come after
  the filter. So **anything new that draws through `_paint` gets the
  filter**, and one that must not — `clearRect` — says so (`unfiltered`);
  a fast path that writes pixels itself, as `fillRect`'s does, steps aside
  where there is a filter.
  A `url()` in the list is compiled by the host for the layer
  (`_canvasFilterSteps`): the `<filter>` it names in the canvas's node
  document, connected or not, in the canvas's coordinates with the canvas
  for its bounding box, and one that names none has the whole list
  ignored, as an `OffscreenCanvas`'s always does. **A `<filter>` in a link
  that draws in `currentColor` taints the canvas**: a link's colour is its
  `:visited` one or its `:link` one, which the UA sheet has apart, so what
  it drew would tell where the user has been; the run says so with its
  answer (`'!'`), and anything new a filter can read of a link's state
  taints the same way.
  **A `float16` canvas keeps what `putImageData` put past its gamut**
  (`CanvasState.wide`, `putWide`, `readWide`): the bitmap is bytes, and the
  floats beside it are what `getImageData` reads back there, unclamped and
  at half-float precision, until anything else draws. `markCanvas` drops
  them, so **anything new that writes a canvas's bytes goes through
  `markCanvas`**, or a page reads back what it put before the draw.
- **A canvas draws an SVG `<img>` from a raster made before its `load`**
  (`_svgRasterFor`): a canvas reads an `<img>`'s pixels at once
  (`imagePixels`), and a drawing has none until it is drawn on a surface
  and read back, a round trip on X11. So where a page's script has made a
  canvas (`canvasSeen`, from the facade's `noteCanvas`), the document holds
  one, or the `<img>` is in no document, the drawing is rasterized at its
  natural size, and its `load` and the document's wait for it
  (`_svgRastersWaiting`). A page that makes its canvas only once the image is
  in finds the raster there only in those cases. **Anything new that hands
  a page an `<img>`'s pixels at once reads `imagePixels`.**
- **A WebGL context answers whatever is asked, and draws what the host
  draws for it** (`webgl.ts`, source text handed to `installDom`). Chrome
  has WebGL wherever it has a canvas, in software where there is no GPU, so a
  null context is a page that crashes — up.com.au's react-three-fiber scene
  took React's whole tree down with it — where a context that keeps state
  and draws nothing is a page with an empty box. What a context answers is
  Chrome's: its constants and limits, its version strings, a value read back
  as the typed array Chrome hands back; an answer that a real context could
  not give sends a page down a path no browser takes. **With `scripts.webgl`
  it draws** (`src/html/webgl.ts`, `gl.ts`): the same methods keep the same
  state, each call also goes to the host as a queued JSON command, and what
  only a driver knows is asked of it. Apple's pixel grid is a WebGL 2 fluid
  simulation of a dozen programs. It runs on `gpuWebGL`, a windowless
  x11-dri context per canvas, and it costs a read of the GPU's pixels, so
  **a frame is read as the document paints it** (`PageContexts.settle`, from
  `DomHost.canvas`) rather than as it is drawn, **or as a page reads the
  canvas as an image** (`canvasBitmap`, `WEBGL.pixels`), once a picture.
  Anything new that reads a canvas's pixels goes through `canvasBitmap`, or
  a WebGL canvas reads as nothing: jspaint draws its shapes on one nothing
  shows and copies them, and a pencil left no mark. Read at each frame, a glow in
  a canvas scrolled out of view starved the page's downloads, and a clip's
  10-second load timer dropped the whole section to its fallback, one load
  in three. **The ways desktop GL is not WebGL fail with nothing drawn and no
  error a page reads**, each found so: a core profile has no default vertex
  array, so every attribute and draw with none bound is an error, and
  `bindVertexArray(null)` binds the context's own stand-in; a context with no
  window starts with a viewport of nothing; a uniform with a null location is
  no call, where told to GL it is location 0, someone else's; and a
  multisampled buffer resolves only into its own format. **Anything new that
  differs goes in `GpuContext._command`, with a test in
  `test/html/webgl-gpu.test.ts` that reads it from pixels.** A page's GL
  reaches the driver with none of ANGLE's validation, which `src/html/webgl.ts`
  says at its top, and is why this is the host's to hand in. **A call with
  WebGL 2's `srcOffset` and `srcLength` crosses as the range they name**
  (`windowed` in `scripts/webgl.ts`), the host taking WebGL 1's form:
  Emscripten hands every uniform, buffer and texture its whole heap and an
  offset, and sent whole, ut2004.dev's first `clearBufferfv` was 512 MB of
  base64. Anything new with a view and an offset joins `windowed`, and an
  upload whose length WebGL 2 leaves to the image's size works it out there
  (`imageCount`). **What WebGL turns down before a driver is turned down in
  the facade, with a GPU or none** (`vetted`): a compressed format no
  enabled extension brought, storage of a format with no size, a type the
  version does not take, a texture past its level's limits, a name WebGL 1
  does not have, a read of a framebuffer with nothing where it reads. The
  call goes no further, and `getError` hands back the first such error and
  clears it before it asks a driver, which judges by desktop GL's rules.
  Anything new WebGL checks before a driver goes in `vetted`, and what a
  check reads of a call that went through is kept by `noted`.
- **An asynchronous `XMLHttpRequest` tells what it tells in XHR's order,
  and a page's listener may end it between any two events** (`send`,
  `_receivedAll`, `_fail`). Each dispatch is followed by a check that the
  `send()` it belongs to is still the one under way (`_attempt`), since an
  `abort()` or an `open()` in a handler starts another; one that goes on
  after it tells a second `DONE`. The body goes to the network in one
  write, so the upload's `progress`, `load` and `loadend` are told as the
  answer comes, with the totals the body had, and only where the upload was
  listened to as `send()` began. **Anything new an asynchronous request
  tells checks `_attempt` after it**, and anything new that ends one goes
  through `_fail`, which is the request error steps.
- **What an `XMLHttpRequest`'s body is made into is made once**
  (`_responseObject`, XHR 3.6.9's response object): `response` and
  `responseXML` answer the same object, a failure's `null` as much as a
  document, until the next `open()` or answer. **Anything that sets
  `_response` clears `_made`**, or a read answers the last request's object.
- **A request's header names go on the wire in the case the page gave
  them** (`HEADER_CASE`, `casedHeaders` in `network.ts`; `_asSent` on the
  facade's `Headers`). HTTP/1.1 keeps the case it is sent in and a server
  that reads raw headers sees it, as WPT's echo scripts do. Everything in
  the network reads a request's record by lower-case name, so the case
  rides beside it under a symbol, which a spread copies and no walk of the
  names sees, and a name the page did not give goes as HTTP writes it
  (`User-Agent`). **Anything that copies a page's headers copies `_list`**,
  never the iterator, which lowercases (`fillHeaders` does), and **anything
  new that rebuilds a request's record keeps the symbol** by spreading it.
- **A synchronous request sleeps, and something else has to be awake.** The
  page's thread cannot wait for its own network, since nothing in JavaScript
  waits for a promise, and it cannot run the request while it sleeps either, so
  `fetchSync` (`sync-fetch.ts`) makes it on a thread that runs `HtmlNetwork`, made
  again there from `syncNetwork()`, and sleeps with `Atomics.wait`. A worker's
  thread sleeps the same way and the page's network answers it (`SyncAsk`), which
  is why only a window needs the seam. Five things are load-bearing. **`_hops` is
  what a page's request is allowed at each hop, whichever way it is waited
  for**: a generator that yields each request and is resumed with its answer,
  which `_fetchFor` steps with `await` and `_fetchNow` with `send`. Anything new
  that decides on a request goes in it, or a synchronous one is let do what an
  asynchronous one is not. **What the page's thread would have to
  run is out of reach while it sleeps**: a `fetch` transport a host wrote, which is
  why `syncNetwork()` answers null for one, and a service worker. Anything a
  network reads must go in what `syncNetwork()` says of it, as data, or the
  thread's network is another network. **The jar crosses both ways**: its cookies
  go with the job, and what the request did to the copy comes back through
  `CookieJar.take` before `send()` returns, so a page that reads `document.cookie`
  on the next line sees it. **The wait stops short of the watchdog** (`waitLeft`):
  it counts the sleep and nothing pauses it, and a task it cuts takes the page's
  script with it, where a timeout is one exception. And **a test's server cannot
  be on the thread that sleeps** (`test/html/sync-xhr.test.ts`). **The thread
  moves an answer's bytes only where they are a buffer of their own**
  (`send`): a body read in one piece may be a view on Node's shared pool, as
  the lenient reader's is, which no `postMessage` moves, and the throw left
  the page asleep until its timeout. Anything new the thread hands the page
  is answered, as a failure if it must be, and never not at all.
- **A worker's `close()` is a flag in its thread, and the page hears of it
  once the task under way is over** (`closing` in `worker-thread.ts`, HTML
  10.2.4's closing flag). The page ends the thread as it hears, so told at
  once it ended it before what that task posted or threw after `close()`,
  which were lost whenever the thread went first. From the flag on, the
  thread's timers are paused for good and a message posted to it is
  dropped. **Anything new the thread is told that runs the worker's code
  asks `closing` first.**
- **A worker is a thread, and a string is all that reaches it.** Each
  `Worker` is a `worker_threads` thread with an engine, a host over an
  empty document and the facade made a worker's global
  (`__becomeWorker`); a message is serialized where it is posted
  (`serializeClone`) and made again where it lands. The thread's network
  is the page process's, and `importScripts` waits for its answer on a
  shared word (`Atomics.wait`, `receiveMessageOnPort`), which blocks the
  worker and never the page. A `SharedWorker` is the same thread, one for
  a script and a name, and each connection to it a `MessagePort` at
  either end whose other side is a stand-in that sends across
  (`wirePort`): its messages share the thread's one channel tagged with
  the connection, `{ c, d }`, and the first is `{ c, connect }`. **Anything
  new that crosses to a worker goes over that channel**, tagged where it
  is a shared worker's, or a connection hears another's messages. A port
  a message transfers there is a wire over the same channel (`wireEnd`,
  `{ q, d }`), and over another realm of the page, its `__wire`: **anything
  new that posts across a thread or a realm hands `serializeClone` what
  its list transfers (`transfersOf`: the ports, the `OffscreenCanvas`es
  and the `ImageBitmap`s) and runs its `later` after the send**, or a
  port in it is a `DataCloneError`, and what was queued for one arrives
  before the port does. A port's `_deliver` is handed all of what a
  message moved, not its ports alone, so a canvas a port's message moves
  crosses a wire with it; **anything that makes a message event of it
  takes the ports out first**, and makes it with `deliveredMessage`, whose
  `data` is what was posted: `new MessageEvent` reads an `undefined` member
  as none and makes it `null`, which is right for a page's event and was
  every posted `undefined`'s.
  **What a `postMessage` transfers is converted once, as Web IDL converts
  it** (`transferListOf`, `windowTransfer`, `optionsTransfer`): a
  `sequence<object>` read through its iterator, or a dictionary's
  `transfer`, before anything is serialized, and the list it comes to is
  all that `channelsTransferred`, `transfersOf` and `giveUp` read.
  Read again from the argument, a getter or an iterator of the page's ran
  twice, and null, a number and an old-style array were a list of nothing.
  A port is no page's to make (`madePort`), and one `close()`d is given up
  and entangled with nothing.
  A thread is terminated only once it has said
  its modules are in (`up`, `PageWorkers.end`): in Node 24.14 to 24.18, 25.7
  to 25.9 and 26.0 to 26.3 a thread terminated in the middle of the native
  CommonJS lexer aborts the process (nodejs/node#63323, fixed in 24.19 and
  26.4), so a page left as its worker started took every page in the process
  with it. CI runs the latest of each line and never sees it, and `engines`
  admits them all: go back to terminating at once when it leaves them behind.
  One ended before then goes on loading and counts against the workers a
  page may have (`_ending`), or a page that starts and ends them in a loop
  has threads without end. **Anything new that ends a thread goes through
  `end`.**
  **A worker's global is made of the window's by taking away**: what the
  window has that the worker's global does not is in `WINDOW_ONLY`, and its
  `on…` handlers are cut to `WORKER_HANDLERS`, since a script tells which
  global it is in by asking for them (`'onmessage' in self` is how WPT's
  shared worker scripts know they are no dedicated one's). So **anything new
  a window defines that is `[Exposed=Window]` joins `WINDOW_ONLY`**, or every
  worker has it. Its chain is its own interface's prototype, then
  `WorkerGlobalScope`'s, then `EventTarget`'s, straight from the global,
  with none of the window's named properties between.
- **A realm never holds another origin's global, or any object of that
  realm.** The facade runs in the page's realm, so a page can replace all it
  calls: `String`, `Map.prototype.get`, `WeakMap.prototype.get`. An origin
  compared there can be made to come out the same, and what a table there keeps
  can be read as the facade reads it, so no check in the facade, and no copy of
  a builtin under one, keeps a global from a page. **A page has every object the
  facade's code touches.** So the host decides, by `host.origin` and the
  domain `document.domain` was set to: `ScriptEngine.link` and
  `WindowSlot.adopt` hand a global only to a realm of one origin-domain
  (`DomHost.sameOriginDomainWith`, in which an opaque origin is no other's),
  and two of different ones have each other by a number. Two origins of one
  site are one origin-domain where both set the same `document.domain`, which
  is what that setter is for: the host checks the value (`_setDomain`, of its
  own document or one of its origin alone) and links every realm of the group
  again at each set (`relinkFrames`, `relinkGroup`), where whether two are one
  changed. What was handed stays the page's, as in a browser. What crosses origins goes
  through ops on that number: `closed`, `length`, `close`, `focus`, a `location`
  set, and `postMessage` and a port's messages as strings (`postAcross`,
  `realmPost`, `realmWire`), delivered by entering the other realm
  (`__messageAcross`, `__wireAcross`). Who sent a message and whether it is
  meant for that origin are the host's to say (`post`). Three things are
  load-bearing. **Anything that reaches another document is refused on the host
  by origin**: `frameDocument`, `frameLocation`, `setFrameLocation`,
  `frameElement` (`foreignParent`) and `takeNode` (by origin-domain), whatever
  the facade checks first, and a `javascript:` URL sent across origins (`maySend`,
  `frameNavigate`), of the address as `URL` left it, which ends there with no
  navigation for a host to hear. A facade's check is a courtesy, for the error
  a page should see.
  **What an origin is read from cannot be moved by a page**: `setLocation`
  stays in its origin, since every check of one, storage and cookies among them,
  reads it, and `creator` is an `about:blank` document's alone, or a popup's
  `data:` document is its opener's origin. A frame's origin is where it landed
  (`response.url`), not what it asked for. And **a test of this replaces what
  the facade calls** (`STEAL` in `test/html/popups.test.ts`), beside a control
  of one origin that finds the global by the same reach: finding nothing proves
  nothing until the same search finds something. **Anything new that reaches
  another realm is an op on its number, refused on the host**, and a window
  moving between origins links or unlinks in `adopt`, so nothing keeps a global
  past it.
- **A frame reaches the frames beside it through a parent of another origin
  by their numbers in the parent's document** (`siblingOf`, `parentFrame`,
  HTML 7.2.3.3). The parent's stub answers `length` and an index from the
  host, which hands back the frame's number there; the window made of it is
  made once a number, so a message's `source` is the window the page reached
  it by. It posts as any window of another origin does, to `SIBLING` plus
  the number (`realmAt`), and its `location` takes a set of `href` and
  `replace()` and nothing else. An index past the parent's frames is a
  `SecurityError`, not `undefined`, since the window is not same origin.
  **`SIBLING` is written in the facade and in `popups.ts`, and the two must
  agree.**
- **And its top is the host's to say** (`ScriptRunner.linkTop`,
  `__linkTop`): a window of another origin says nothing of what is above it,
  so behind a parent of another origin that is not the top, the parent's
  stub would answer `top` with itself, and a deep frame's
  `top.postMessage` went to the frame between, which IntersectionObserver's
  nested-frame tests wait on. Of the frame's origin-domain the top is handed
  its global, as a parent is; of another, it is a window that posts to
  `TOP_REALM`. The top calls such a frame `DEEP_REALM` plus its realm's
  number (`realmNumber`), since it has no frame for it, and answers it
  through a window of another origin whatever its origin. **Those two are
  written in the facade and in `popups.ts` too**, and anything new that links
  a frame to its parent calls `linkTop` after, as `relinkFrames` does.
- **A frame's `Location` answers by origin-domain at each reach**
  (`locationAcross`, HTML 7.2.3.4): one proxy over the frame's location
  object, which forwards everything while the frame's document is of this
  realm's origin-domain, and of another's has `replace()` and a setter of
  `href` and nothing else, every other read, write, `in`, descriptor or
  definition a `SecurityError`, and `null` for its prototype. So **anything
  new a frame's location has goes on the object under it, configurable**,
  since what another origin is told of is configurable and a proxy may say so
  only of what its target holds; and **anything new that decides whether the
  frame is of this origin-domain asks what its window asks** (`crossLinked`),
  or the location reaches a frame whose window does not.
- **A window leaves its group by being a new one** (`coop.ts`,
  `WindowSlot.arrives`, docs/prd-popups.md). `Cross-Origin-Opener-Policy` is
  decided on the host, in the runner's constructor, before the document has a
  realm: the window goes on in a slot of a new group over a new `DomShared`, and
  the slot it leaves is discarded to every window of the group, as a closed
  window's is. That keeps a group and its tree one to one, which `adopt`,
  `slotById`, `find` and `follow` stand on, and it is free, since a window leaves
  as a document comes in, and that document has no node of the old tree. Four
  things are load-bearing. **What a window shows is on its slot (`active`), and
  never read from its runner**: a host may let one document go before it shows
  the next, so `slot.runner` is null just as a decision is made. **A window's
  number is the process's, not its group's**: a host mounts by `popup.id`, and a
  window that left is still one of the host's. **Anything new that reaches a
  window by a number goes through `reachable`**, or a document whose window left
  goes on reaching what it left, for as long as the host takes to let it go. And
  **anything new that a window has by its document, and a host has by its window,
  is carried in `_sever`**: flags, a referrer owed. A document that runs nothing
  has no runner to bring it in, so `<Html>` brings it (`arrivedBare`), and one a
  window's flags turn down is never drawn (`refuses`). A local document has no
  response, and goes by who sent the window there (`initiator`): anything new that
  sends a window somewhere by a path the host cannot see calls `windowInitiates`
  first. **A tab carries no sandboxing flags**, so a window that has flags to keep
  is never handed to `navigate(url, 'tab')` by anything here: a frame of another
  origin under `same-origin` opens one in a group of its own instead
  (`opensNoOpener`), which is a window with no opener, and so does every window
  with no opener a sandbox opens (`openApart`, below).
- **A document's agent cluster is decided once, as its runner is made**
  (`agent-cluster.ts`, HTML 7.1.2.2). Its group is its `DomShared`, and the
  group's history says where each origin went first: by its site, or by its
  origin where its response asked with `Origin-Agent-Cluster: ?1` over a secure
  context, or where the group is cross-origin isolated. Every later document of
  that origin in the group goes the same way, whatever it asks, and an opaque
  origin is a cluster of its own. Three things are load-bearing. **The key is
  worked out before the document's realm is made, whether anything asks**, since
  a document that asks nothing still places its origin for the next one.
  **What only an agent cluster shares is held to the host's key, both ends**
  (`agentCluster()`, the `agentCluster` op): a `WebAssembly.Module` (`J`) and a
  track (`T`) cross a string with the sender's key in it, and the receiver makes
  them again only under its own, else a `messageerror`. A module crosses as the
  bytes it was compiled from (`wasmBytes`), kept by `compile`, `instantiate` and
  the streaming forms; one from the constructor has none, and is no clone's.
  **An origin-keyed document's `document.domain` relaxes nothing**
  (`_setDomain`): the setter checks its value, throws what it would throw, and
  sets nothing, so two such documents of a site never link. Anything new that
  only an agent cluster may share asks the key the same way.
- **Cross-origin isolation is "logical" at most, and that is a decision**
  (`isolationModeOf`, HTML 7.1.2.1). A realm is a `node:vm` context in the
  host's isolate, so only a process counts, and no process here qualifies yet:
  inline `<Html>` shares the application's, and a browser tab's pane outlives
  its documents, loads every site's cookies (`CookieJar`) and the shared HTTP
  cache, and enforces no COEP. So `crossOriginIsolated` is false, and a
  `SharedArrayBuffer` is no message's, whatever the headers: claiming it would
  hand a page a shared-memory timer in a process holding other sites' secrets.
  **`'concrete'` is a host's grant, never a page's and never a default**
  (`HostSeams.crossOriginIsolation`, `docs/prd-cross-origin-isolation.md`,
  designed and not built): a host says its process holds nothing of a site
  that did not consent, and a realm is isolated only where that grant and its
  group's COOP and COEP meet. The conformance runner, whose process holds only
  WPT's, may grant it; the example browser only in a pane made fresh for the
  group, with its cookies, cache and key secret narrowed; inline hosts never.
  **`crossOriginIsolated` and shared memory crossing a thread or a realm are
  one decision**: either alone changes nothing a page can time, or nothing it
  can use. What the mode does decide today is the constructor: a
  group whose top-level document sent COOP `same-origin` and COEP over a secure
  context is `logical` and keeps it, and any other realm is `none` and has no
  `SharedArrayBuffer` global (the facade deletes it as it installs). A dedicated
  worker is its owner's mode (`WorkerInit.isolated`), and a shared and a service
  worker `none`. **Anything in the facade that asks whether a value is a
  `SharedArrayBuffer` asks its tag**, never `instanceof` behind a `typeof`: a
  shared `WebAssembly.Memory`'s buffer is one where the global is gone.
- **What a resource of another origin hands a page is judged on the host, by
  where it landed.** `script-origin.ts` says whether a script runs and whether
  its errors are muted, and `fetch-hops.ts` what each hop of a page's request
  owes. Three things are load-bearing. **Anything new that reads a response for
  a page is told its final URL and its headers**: a redirect from the page's own
  origin to another looks like the page's own otherwise, which is what
  `ResourceResult`'s `url` is for. **What a muted script threw never enters the
  realm** (`_mutedFault`, which reads a timeout off it with `ownData`): handed to
  the facade to report, it passes through what a page replaced. And **what the
  window's named properties run for a name is out of a page's hands**: every
  name a script looks up that the window has not got reaches them, and a CSV is
  all such names. So they use builtins taken as the realm starts, their handler
  has no prototype, they answer nothing while a muted script runs
  (`namesUnheard`), and a `Proxy` a page puts on the window's chain keeps such a
  script from running (`namesWatched`), which is `ownData`'s shape again: told
  from anything else without asking it. Anything new on that path keeps to all
  of these. A page's request is made a hop at a time in `_fetchFor`, so **anything
  new a request owes at a redirect goes in that loop**, and a preflight in
  `_preflight`, whose cache is by the origin asked in. A `no-cors` response's
  `Cross-Origin-Resource-Policy` is asked there of every hop (`corpBlocked`,
  Fetch 3.7), by the page's origin and never the tainted one a hop asks in.
  What `<Html>` itself loads with no CORS, an `<img>` or a `<script>`, is held
  to it by `HtmlNetwork.load` (`_corp`), of the response it landed at, and of
  one the memory kept for another document of the site too; a host that
  answers `onResource` itself holds its own.
- **A request the user agent makes for a page is the host's to make, never
  the facade's** (`_ping`, as a `<link rel=prefetch>`'s is). A followed link's
  `ping` is a `no-cors` POST of `text/ping` with `Ping-From` and `Ping-To`
  (HTML 4.6.6), none of which a page's `fetch` may send that way, so the host
  builds it and names the headers it set in `uaHeaders`, which neither a
  preflight nor the `no-cors` check asks about. **A page's `uaHeaders` never
  reach that check as the facade said them** (`agentHeaders`): what the facade
  says is a page's to change, and taken as it came, any page could send any
  header with no preflight.
- **An image taints a canvas by the response it came in, never by its
  address** (`responseOf` in `resources.ts`, `_imageClean`). The store keeps
  what each image's response was as it lands: the type a service worker's
  answer had, which is believed wherever it says it is from, and for a CORS
  request whether its headers let the document have it, where one that does
  not is a load that failed. The address alone taints only where nothing said
  more. Two things are load-bearing. **An `<img crossorigin>`'s image is kept
  by its CORS mode as well as its URL** (`corsKeyed`), since another origin's
  answer to a request with an `Origin` is no answer to one without: anything
  new that asks the store for an `<img>`'s image asks by `imageUrlOf` or a
  source `ImageSources` chose, which carry the mode, and never by its `src`,
  or it reads another request's answer. And **a key with a mode in it never
  reaches a host or a page**: the store asks for the URL with `cors`, and
  `imageSelected` answers `currentSrc` without it.
  **A `url()`'s request URL modifiers ride in the same key**
  (`requestKeyed`): its CORS mode, its referrer policy and its integrity
  metadata, each after a mark of its own, which the store asks the host by
  and checks the bytes against (`policyOfUrl`, `sriMatches`), and a paint
  finds the image by. So **anything new that reads a style image's url as an
  address reads it through `corsOfKey`**, or it reads the modifiers as part
  of the URL.
  The address is every address a redirect took it through, too
  (`ImageResponse.through`, from the result's `redirects`): a no-cors
  response is opaque once its way leaves the origin, wherever it lands, so
  **a host that follows an image's redirects says them**, as `HtmlNetwork`
  does for every request now and did for a CORS one alone.
  The same response decides `image-orientation: none` (CSS Images 3, 5.3):
  an image the page may not read is drawn and sized as its EXIF turns it
  whatever it says (`ResourceStore._opaque`), so **what decides whether an
  image is the page's reads its response as `_imageClean` does**, in both
  places.
- **An opaque origin a page holds is a key the host made, wherever it came
  from** (`Origin`, HTML 7.1.1.3; `DomHost.opaqueKey`). An `Origin` keeps a tuple
  origin by its serialization and an opaque one by a key: the host's for a
  document's, one key for each `opaqueOrigin` it compares, and one made in the
  realm for a URL's, which is a new opaque origin each time it is asked for. So
  **anything new that hands a page an origin it can compare carries the host's
  key**, as a message across realms does (`__messageAcross`'s fourth input):
  without it, two messages of one sandbox come from two origins. What has an
  origin to give is `extractOrigin`'s list, and nothing else is: a `Location`
  has none, and a `MessageEvent` a page made has none whatever it says, since
  only a dispatched one is in `messageOrigins`.
- **A sandbox is flags on the host, by the document** (`sandbox.ts`,
  `DomShared.sandboxes`), and `_origin()` answers from them first, so whatever
  goes by a document's origin holds. Six things are load-bearing. **`'null'` is
  never another `'null'`**: anything new that compares two origins treats an
  opaque one as no other (`_sameOrigin`, `sameOrigin` in `popups.ts`, `takeNode`),
  and **anything keyed by an origin asks `originless` first**, and refuses, as
  storage, locks, a permission and a device do, or keys it apart, as
  `BroadcastChannel` does: every sandbox and `data:` document serializes to the
  one `null`, so a table of origins hands them one entry, and a host's grant to
  one is a grant to all. A `file:` page is the exception, as in browsers. **What a sandbox's address says is
  not its origin**, so anything new that reads a document's origin asks the host
  and never `location.origin`, which keeps the address's as HTML has it; a blob
  URL made in a sandbox is `blob:null`, since a worker's host has its address to
  go by and nothing else, and `workerStart` holds an address to the document's
  origin, or a worker comes out at the page's. **What a frame
  loads asks `_frameSandbox` as it loads**, and of the document the frame is in
  (`_ownerOf`), never of `this`: a frame's document with no realm has its frames
  loaded by a host that is no sandbox's. **A request a sandbox makes says so**
  (`opaqueOrigin`), since a frame's `client` is its address, which `HtmlNetwork`
  takes `Origin` and `same-origin` cookies from. And **anything new a sandbox
  flag takes away is refused on the host**: a window has four ops and each asks,
  and what the realm's gate holds, a clipboard's read and a notification, is asked
  again here, since a page can talk the realm round, and a clipboard's write,
  whose gesture is the press or key the host saw (`dispatch`,
  `_transientlyActive`), never the realm's say. What a frame refuses is
  read from the response before it is parsed, in `_refusedFraming`, of each
  document around it (`_ancestorOrigins`): **anything new that shows a response
  in a frame goes through it.**
- **A window with flags is never a tab** (`openApart`, `_openTab`). A tab is
  the host's, and `navigate(url, 'tab')` carries nothing of the document that
  asked, so a sandbox whose windows were tabs had left its sandbox: a
  `noopener` or a plain `target=_blank` opened the page at its own origin. A
  document with flags to hand on (`popupSandbox`) opens a window of this
  process in a group of its own, with its flags, through `popups.open`, and
  where there is no `popups`, or it says no, nothing opens. Four things are
  load-bearing. **Anything new that opens a window with no opener goes
  through `_openTab` or `windowOps.follow`**, never `navigate(…, 'tab')`, and
  `follow` answers true wherever the document has flags, so no caller takes
  its false for leave to open a tab. **A document with no runner has its
  window opened for it**: a frame's by the page's runner (`openFor`, from
  `send` in `frames.ts`), and a top-level one's through `openWindowApart`, the
  engine loaded for it (`heldByFlags`, `ScriptProps.openApart`). **With scripts
  off, a document's own `<Html>` holds its links** (`_linksAlone`, from
  `<Html headers>`), and nothing else, since a frame's view has no `scripts`
  prop and would hold the links its `send` opens a window for. And **a
  window opened so keeps its flags in its slot** (`startWindow`), which every
  document it shows is given, the second as much as the first.
- **What a document loads is asked for as that document's** (`ResourceAsker`:
  `client`, `opaqueOrigin`). A frame's `<Html>` marks its `client`, and every
  `<Html>` with `_sandbox` its `opaqueOrigin`, which `HtmlNetwork` sends
  same-site with nothing, its cache kept apart. A script's comes by the
  runner's `asker`, through `load`'s fifth argument, after a module's `type`, since the default `load`
  asks the page's `onResource` and not the frame's. **Anything new that asks
  for a resource for a document goes through that document's `<Html>`, or
  hands on the `asker`**, or a sandbox's `<img>` carries the site's cookies.
- **A CORS resource is judged by the way it came** (`wayOf`, `cameOwn`,
  `fontAllowed`, `judgeScript`). `HtmlNetwork` holds each redirect of a CORS
  request to CORS once its way has left the origin, as Fetch's response
  tainting turns `cors` only then — a redirect within the page's own origin,
  WPT's `/common/redirect.py` among them, says nothing of CORS and is
  followed — and asks the next in nobody's name (`_exchange`'s `cors`),
  and says the addresses before the last (`Fetched.through`, the result's
  `redirects`), so a script that came home through another origin is muted and
  a tainted way is read as `null`'s. **Anything new a host says of where a
  resource came from is read through `wayOf`**, not its `url` alone. A font of
  another origin is asked for by CORS in `<Html>`'s `onResource`, and a host
  that hands back no `headers` says nothing of CORS, as for a script.
- **A string a sink compiles or loads as script goes through `comply`**
  (`trusted-types.ts`), the one check Trusted Types have: a timer's string
  handler, `Function` and its async and generator kin (`guardConstructor`
  in `csp-page.ts`), a worker's script and `importScripts`, a service
  worker's `register`, and a `javascript:` navigation (`javascriptUrl`,
  which the default policy may rewrite) as much as `innerHTML`. Each is
  named the sink the specification names, which is what a violation's
  sample and the default policy are told. A TrustedScript is read for what
  it holds and never through its `toString`. **Anything new that takes a
  string as script or as a script's URL asks `comply` first**, or a page
  under `require-trusted-types-for` runs it unchecked and reports nothing.
  And it asks once: a sink built on another sink puts what `comply` gave it
  past the other's check (`setParsedHtml`), since a second check refuses the
  string a policy made and tells the default policy the other sink's name,
  as `createContextualFragment` over `innerHTML` did.
- **A script's `[[ScriptText]]` is what the parser closed it with or a
  Trusted Types sink set** (`SCRIPT_TEXTS` in `dom.ts`, set by the parser's
  `onclosetag` and the `scriptText` op the script sinks call; a copy has
  none, and `Node`'s `textContent` is no sink of a script's), and
  `_prepareScript` holds a script whose child text is something else to the
  default policy (`_trustedScriptText`, through `__scriptText`), where a
  policy requires Trusted Types. **Anything new that sets a script's text as
  a sink of Trusted Types calls `scriptText` after it**, or the script it
  trusted is refused, and nothing else does, or a `Text` appended to a
  script runs unchecked. A refused script is marked started, since the
  document's later look at its scripts would run it otherwise, and one the
  policy emptied is noted (`emptiedByPolicy`) for the runner to start
  nothing of, since that look hands it over with the text it holds. The
  policy is asked before the script's type is read (HTML 4.12.1.1, step 5
  before step 8), since it may change the type, and **on the host's word
  that Trusted Types are required** (`comply`'s `known`): a `<meta>` the
  running script put in reaches the realm only once that script returns.
- **The Sanitizer API is two halves, and the configuration crosses as
  data** (`scripts/sanitizer.ts`, `sanitize.ts`). The page's realm reads a
  `Sanitizer` or a `SanitizerConfig` as Web IDL does, makes it canonical,
  checks it, removes what is unsafe for `setHTML` and `parseHTML`, and hands
  the host JSON; the host sanitizes what it parsed before any of it is in the
  document (`_sanitized`, from `setHtml` and `parseDocument`), so nothing the
  markup held connects, loads, upgrades or runs first. **Anything new that
  parses markup with a sanitizer takes its JSON to the host and sanitizes
  there**, never by walking the facade's nodes after they are in the tree.
  The sanitize is a walk of the tree the parser made, where the HTML
  standard now sanitizes as it parses; the two differ only where the
  adoption agency or foster parenting would have moved what was removed.
- **A muted script's rejections are dropped by order** (`quiet` in
  `engine.ts`). The runtime tells unhandled rejections after the task, in the
  order they happened, on Node and on Bun alike, so a muted script runs between
  two rejections of the host's own and what comes between them is no page's.
  `quiet` takes over the listeners added since the last engine before it marks,
  or an application's that ends the process on a rejection hears the marks.
  **Anything new that runs a muted script's code calls `quiet` around it.** What
  such a script leaves to a later task is told as the page's: nothing says whose
  a later task is, and a `.catch()` it attaches still tells `rejectionhandled`.
- **A frame in a document with no realm is the page realm's to load**
  (`_loadsFrame`, `_holdsFrames`), where that document is the realm's origin or
  a sandbox, whose frames all inherit an origin of none. Another origin's is
  not: an `about:blank` or a `srcdoc` there would be of its origin, and the host
  knows only this realm's to give, so its frame would run as the page's.
  **Anything new that loads a frame asks `_loadsFrame`**, not `_inDocument`.
  Such a frame's `src` resolves against the document it is in (`_frameSrc`),
  and its `parent` is that document's window and not the realm's own
  (`__frameParent`): of its origin-domain, the realm's window for that
  document; of another, a window of another origin's (`nestedFrame`) whose
  `location` sends that frame elsewhere (`navigateParent`), refused where
  the frame is sandboxed, and whose `parent` is the realm's. A frame with a
  realm of its own handed the realm's global for its parent sent the whole
  page elsewhere where it meant the frame it was in. **Anything new that
  links a frame to its parent asks where its element is**, not which realm
  holds it.
- **A fragment navigation tells `popstate` at once** (`navigateTo`'s commit,
  HTML 7.4.2.3.3): with the new entry's state, a same-URL one too, before the
  scroll and before the `hashchange` a task on, which only a changed fragment
  tells. A navigation a handler intercepted is no fragment navigation and
  tells neither. Anything new that commits a fragment navigation keeps that
  order.
- **A frame's document says what referred it, and a navigation of its own is
  referred by it** (`DomShared.referrers`, `_frameSources`). Its `referrer` is
  what its request was made with, which a realm of its own reads as much as the
  page realm does for one it runs; and where the frame's own document sends it
  on — its refresh, a `Refresh` header's or a `<meta>`'s, a link in it — the
  realm hands the document over as `navigateTo`'s `initiator`, through `away`
  to `frameNavigate`, and the next request's referrer is made from that
  document's address under its policy. A frame whose document runs in a realm
  of its own says that from the navigate seam (`frames.ts`): its address as it
  stands, after a `pushState`, which the page's tree does not have, and its
  policy (`FrameSource`). **Anything new that sends a frame on from its own
  document passes `initiator`, or a `source` to `navigateFrame`**, or the page
  is its referrer.
- **A frame's document in a realm of its own is shown before the page's
  `load` goes** (`frameLoaded`'s `shown`): its window's `load`, then the
  frame's `load` in the page, then its `pageshow`, as every browser orders
  them, and only then the page's own `load`, which the frame held. It is
  completely loaded once `pageshow` is told, so a navigation its own
  `pageshow` makes replaces its entry; anything that lets the page's `load`
  go first has the page's `onload` navigate a frame still loading, which
  replaces where every browser pushes. **Anything new that a frame's
  document does as it finishes loading goes in `shown`**, before
  `_frameDone`.
- **A kept document keeps its focus** (HTML 6.6.2): the blur `<Html>` reports
  as it is hidden is not told, nor the focus of the same element as it is
  shown (`DomHost.dispatch`, `_keptFocus`). So anything new `<Html>` reports
  as a kept document hides or shows is dropped there, never held for
  `pageshow`.
- **A document that goes is unloaded first, whatever replaces it.** The
  page's runner unloads its document as it is disposed (`__unload`), after
  its frames' realms; a frame's document in the page's realm unloads as
  the host puts another in its place, while the frame still shows it, or as
  the task that took the frame out of the document ends
  (`_unloadFrameDocument`) — never from inside an op, since what it tells
  runs the page's listeners. And a navigation to another document asks the
  one it leaves first, after its `navigate` (`unloadAllowed`). **Anything
  new that swaps a frame's document, drops a runner or hands the host a
  navigation goes through these**, or a page never hears its `pagehide`,
  and its window's `navigation` answers for a document that is gone.
- **A frame's document in a realm of its own is hidden and shown with the page
  it is in** (`_hideAll`, `_thawAll`): `pagehide` with `persisted` true frames
  first, and `pageshow` the page first, as `hideTree` and `showTree` order a
  realm's own frames. Before, its engine was frozen and thawed and its
  document told nothing, so WPT's `order-in-bfcache-restore-iframe` saw no
  `pageshow`.
- **A frame whose document runs in a realm of its own is still one with the
  history above it** (`__frameStepped`, `DomHost.frameStepped`). Its realm
  keeps no joint history, so what it does to its own session is told up: a
  push of its own document's entry (`jointPush`), and a navigation to another
  document (`navigateTo`), as a step or as the place of its last entry. The
  realm that keeps the history counts the step as the frame's (`unseenSteps`)
  and keeps an entry for it (`forgottenEntries`), which a session it later
  keeps for the frame starts with: the step a push of the frame's own brought
  it by is the first entry's (`selfArrivals`). So **anything new by which a
  frame's realm writes its history goes through one of those two**, or
  `history.length` above it does not count it. And **a document that goes to
  another before it has loaded is aborted** (`ScriptRunner.abortLoad`, HTML
  7.4.2.2): it tells no `load` at its window or its frame, which is why a
  navigation planned as a task holds the load until it has run
  (`loadDelayed`, a form's submission). A frame sent on by its `src` is a
  push told up the same way (`_attributeStep`), but before its document has
  completely loaded, through its frame's `load` and its own `pageshow`
  (`_framesLoading`, which `frameLoaded` leaves after `shown`), when it is a
  replace, as every browser has it: **anything new that tells a frame's
  document has loaded keeps `_framesLoading` true until its `pageshow` is
  told**, or a page that sends a frame on from its `onload` pushes an
  entry. **A step or a reload that loads a frame's document again tells
  `navigateFrame` so** (`how`): an `about:blank` takes the origin of the
  document that navigated it there (`_blankInitiators`, HTML 7.4.2.2), and a
  step back to one is no such navigation, so it keeps the origin it was made
  with (`_blankInitiated`). Told as a navigation, a blank a page made was the
  origin of the frame that called `history.back()`, and the page could not
  reach it.
- **A tab's session is the host's object, and the engine keeps it**
  (`HtmlSessionHistory`, `scripts/session.ts`). The page's realm holds a
  copy of every entry, its own and the other documents', and writes the
  list back at each change (`persist`, `sessionWrite`); a navigation to
  another document is planned there before the host's seam is called
  (`planAway`), and the next document shown with the session takes the
  plan as it starts (`arriveAt`, in `useScripts`'s `start`), which is also
  where the document shown before it is told where it goes and goes — its
  `pageswap`, then its unload — whichever `<Html>` it was in. **Anything new
  that changes an entry of the page's session — a field, the list, the
  index — ends in `persist`, and anything new that leaves for another
  document calls `planAway` before the host hears of it**, or the next
  document is shown at the wrong entry, with another's states. Only the
  document shown last may write (`shown`): one that goes runs its listeners
  after the next is in. And **the Navigation API's entries are a slice of
  the session, never `s.entries`** (`navEntriesOf`: the run around the
  current entry of its origin) — an index, a key looked up, `canGoBack`,
  `back()` — while `history` counts and steps through all of them; with no
  session the two are one list, which is why every test of a document's
  own history passed either way. **A host follows the session, and a
  document with no scripts is the host's to show it**: `onChange` tells a
  host each change a microtask after it (`changed`, in `session.ts`), which
  is how the example browser's address bar follows a single-page app's
  `pushState` and its Back goes back one route rather than off the site,
  and `show()` and `fragment()` are what an engine does for a document
  shown with JavaScript off, which the browser's switch makes most of them.
  So **anything new in `session.ts` that changes the entries or the index
  calls `changed`**, or the host draws the history as it was; and the
  browser's history is the page process's session mirrored
  (`PageProps.onHistory`), never a second list kept beside it — that list,
  stepped by the browser alone, was the bug.
- **What a document had under way as it went into the back-forward cache is
  settled at the freeze** (`__freeze`): the navigation that took it away is
  left pending, never to settle, as `__unload` leaves it, so a `pushState`
  once it is shown aborts nothing; and its outbound view transition is
  skipped, its `ready` rejected and its `finished` resolved.
- **A navigable navigates, traverses and changes its history 200 times in 10
  seconds at most** (`rateLimited`), as Chrome and Firefox take HTML's
  "optionally return" in 7.4.2.2 and 7.4.3: past that, each is ignored with
  nothing thrown. Every check HTML puts first still throws first, a state that
  cannot be cloned and a URL that cannot be had among them. So **anything new
  that navigates a session, steps it or writes an entry counts against
  `rateLimited` once its own checks pass**, or a page looping on it grows the
  history without end.
- **Only the page's `setTimeout` and `setInterval` have a nesting level**
  (`setTimer`'s `page`, HTML 8.6): a task the facade queues on the host's
  clock — a message delivered, an event fired, a frame — is no timer task,
  is never clamped to 4ms, and what the page sets from it is at the first
  level. Given the page's level, a port's message queued from timers nested
  past five came after the next one, and a shared worker's test results
  reached the page before its tests had started. **Anything new the facade
  queues for itself leaves `page` off.**
- **An idle callback waits for an idle period** (`requestIdle`,
  `idlePeriod`): one starts once no timer the page set is due within
  `IDLE_GAP_MS`, so a page running timer after timer has none, and a
  callback waits for it or for its timeout (requestidlecallback). Each
  timer keeps when it is next due for this (`due`), and only the page's
  count: a task the user agent queues makes no page busy. A deadline is
  worked out as it is asked (`idleDeadlineOf`), so a timer or a frame the
  callback asks for shortens it.
- **A kept document's timers stop where they are** (`pauseTimers`,
  `resumeTimers`): HTML's timer steps wait until the document has been fully
  active for the timeout, so a timer waits, once shown, what it had left as it
  went, and the time it was kept counts for nothing — WPT's
  `back-forward-cache/timers.html`. **Anything new the host arms for a page on
  the wall clock is paused with the document**, or it comes due early.
- **A page's timer runs every timer due by its time** (`_runDue`, HTML 8.6's
  order), so **no wait the runtime cannot take reaches it** (`_armClock`):
  Node fires a timeout past 2^31 - 1ms after 1ms, and a Web Audio automation
  event 1e300s away ran every timer the page had, the harness's own timeout
  among them. A wait that long is armed a part at a time.
- **A task's scheduling state rides the runtime's promise reactions**
  (`schedulingStore` in `engine.ts`, Prioritized Task Scheduling's patches
  to HostMakeJobCallback): what `scheduler.yield()` inherits is kept with
  each reaction as it is made and put back as it runs, which a page's
  `await` reaches and no script can, so the host's `AsyncLocalStorage`
  holds it, as which engine and a number the realm knows the state by
  (`withScheduling`, `currentScheduling`). Kept by the realm for the task
  alone, every yield after the first `await` was at user-visible priority.
  **What the store holds is a string**: on Node 20 and 22 it is built on
  `async_hooks`, which writes it onto each of the page's promises as a
  symbol-keyed own property, so an object there is the host's within the
  page's reach, and the engine was one (the scheduled-task escape test walks
  that route).
  Three more things are load-bearing. **A task the host begins has no state**
  (`_enter`): what the host armed while a scheduled task ran, a timer or a
  request, keeps the state the runtime had then. **A state is of its
  scheduler**, and a yield on another's inherits nothing, as Chromium has
  it for a frame's scheduler and a frame's realm. **Anything new that runs
  a page's callback at a priority goes through `withScheduling`**, as an
  idle callback does at background. And a continuation of user-visible
  priority or above, or a user-blocking task, is `urgent`: the host runs
  it ahead of the timers due (`_runUrgent`, at most `URGENT_RUNS` a turn),
  as Chromium ranks its queues, and no idle period starts while the
  scheduler has a task waiting.
- **A document in the back-forward cache is frozen at its engine, and its
  `<Html>` is the host's to keep** (`backForwardCache`, `swapOut` and
  `reactivate` in `session.ts`, `ScriptRunner.freeze`). The context runs
  only as the host enters it, so `ScriptEngine.freeze` holds the whole
  realm by holding what the host asks — `call`, `exec`, `module`,
  `rejected` — and `thaw` runs the reactivation's own entry before what
  waited, in order. **Anything new that enters a page's context goes
  through one of those**, never `runInContext` itself, or it runs in a
  document nobody can see; and an entry joins `HELD_ONCE` only where it
  says that something is due, never where it carries what happened — a
  message held once is a message lost. The session decides whether to
  keep a document (an entry is still of it, and it is no reload), the
  runner whether it may go (`salvageable`: loaded, and nothing open a peer
  would see held — `DomHost.connected`), so **anything new that holds a
  connection open answers `open` and joins `connected`**. A WebTransport
  session is not one of them, though a WebSocket is: its spec's context
  cleanup steps end it instead (w3c/webtransport#500), WPT's
  `back-forward-cache-with-open-webtransport-connection` has held a page
  with one to being restored since it was written, and Chrome, Edge and
  Safari Technology Preview pass it. So `_freezeAll` ends the page's
  sessions and its frames', and `PageWorkers.freeze` its workers', after
  `pagehide` (`contextCleanup`), and the `__wtFailed` that tells the page is
  held by the frozen engine as the steps' queued task is, so `closed` rejects
  with `source: "session"` after `pageshow`. A session still opening goes the
  same way, its `ready` rejected, as Chromium has it where the steps say
  only that it fails. A document's
  workers stop with it, each at its own engine, and go on from there as it
  is shown again (`PageWorkers.freeze`, `followPage`): HTML 10.2.4 has a
  worker none of whose owners is fully active suspended, and WPT's
  `weblocks-worker` holds one to it. A thread reads a shared word as well
  as hearing a message, since one still starting hears no message until
  its script has run. That leaves a task under way as the document is
  frozen, which nothing reaches: a connection it asks for arrives at a
  document that cannot hold one, which is let go as one with too much
  waiting is (`_refused`, `_letGo`), with the page around it where it is a
  frame's. So **anything new a worker can open that a peer would see held
  answers `open` on its relay, joins `PageWorkers.connected` and goes
  through `_refused`**. A WebTransport session asked for there keeps the
  document and is never opened: it fails as one opening did
  (`TransportRelay.refuse`). To know a thread has stopped, a test waits on
  `PageWorkers.stopped`, since it does nothing else to say so, and to hold
  a task under way it holds the `importScripts` of one at the page's
  network. Such a wait has no deadline of its own, so it ends with its test
  (`t.signal`): one that outlived its test held the file's process open for
  good, and a regression hung the run where it should have failed it. And
  the next test waits for it to end, since a test timed out in the middle of
  an `act` leaves React's act scope open for every test after it. **A timer
  meant to come due in a frozen document is armed in a task so held**: a
  thread runs what is due until it hears, so armed by a message `pagehide`
  posted, one raced the rest of the freeze, and on a slow runner its socket
  let the document go. A page that listens for `unload` is kept and never
  hears it, as HTML, Chrome and Safari have it. **What a kept document holds
  that another document asks about lets it go**: a lock it, or a worker of
  it, holds or waits for, which another's contended request or a `query()`
  reaches, is taken out at once and the page evicted (`evictFrozen`, the
  `frozen` and `evict` every `LockRequest` carries), as Chromium does and
  WPT's `web-locks/bfcache/` holds it to — a frozen client never lets go.
  That stands on a worker's locks being in the page process's table
  (`HostSeams.locks`): a worker's thread had a table of its own, and a page
  and its worker each held one exclusive lock. So **anything new that a
  page's documents and workers share by origin is kept in the page process,
  and what a kept document could hold up in it carries `frozen` and
  `evict`**. A kept document shown again
  re-reads the session (`reseedSession`), keeping its own entries'
  `NavigationHistoryEntry` objects — WPT holds `currentEntry` to the one a
  script kept — and disposing the rest in a task after `pageshow`. A step to
  a kept document
  is taken a microtask later, since a page's `history.back()` reaches
  `session.go` from inside its own entry. The DOM, the layout and what was
  typed are the `<Html>`'s, so a host keeps a kept document's `<Html>`
  mounted and hidden and shows the one the current entry is of — the
  runner's `follow` is the worked example, and two of its rules came from
  bugs: **the host's documents are one state, changed by updaters**, since
  `onChange` can fire before React has drawn the document the host just
  added; and **a document is unmounted only once the one taking its place
  is in**, or it unloads before the session could keep it. The example
  browser's `page.tsx` is the same `follow` with a third rule, for a host
  whose navigations overlap: **a document on its way in that another
  overtakes goes at once**, and so does the one a reload makes again, or
  it comes into the session after the document that overtook it — which is
  why the browser numbers a document only as it comes in, never ahead.
- **A kept document is told nothing of what others did meanwhile** where the
  event goes only to fully active documents: a `storage` event of a change
  made while it was kept is dropped, not held for `pageshow`
  (`_storageChanged`, HTML 12.2.1).
- **A service worker is the registry's, and a realm only holds what stands for
  it** (`sw-registry.ts` on the host, `serviceworkers.ts` in a realm). A worker
  outlives every document, and a navigation has to reach one with no realm there
  to ask, so registrations, the job queue, the threads and what a `fetch` event
  comes to are `ServiceWorkerRegistry`, one for each `HtmlServiceWorkers`, which a
  host hands to `HtmlNetwork` and to every document alike. `HtmlServiceWorkers` is
  light, since `<Html>` and the network reach it whether or not anything runs: a
  navigation asks `controls`, one read of a list of scopes, and only a request
  with a worker to go to loads the engine's chunk. A realm asks by the `sw` op and
  is told by `__sw`, as JSON, in the order the registry tells it, so a
  registration's attributes change before a worker's `statechange`, and a client
  is told a task later (`_told`), since it may be told from inside one of its ops.
  Seven things are load-bearing.

- **A process has its own worker, over one store.** Each tab is a process, so
  nothing here can hold a tab's request and ask another's thread: a registration,
  its scripts, `caches` and IndexedDB are the profile's, a worker is a thread any
  process starts from them, and `_sync` reads what another process changed as the
  next request asks about the scope. So **nothing that has to outlive a thread may
  live in a worker's realm or in the registry alone**, and `clients` is the
  process's, which the docs say.
- **A service worker that reaches for a kept client lets it go**
  (`ServiceWorkerRegistry._evicted`): `Client.postMessage` to it and a
  `clients.claim()` that would take it evict the document, as Chromium does,
  and what it was asked is never told.
- **A request goes to a worker where its client is known, before CORS.** A
  subresource is the document's client's: `_fetchFor` for a page's `fetch`,
  `workerResource` in the hook for what `<Html>` asks for, which waits for the
  client where a document is controlled and its realm is not up (`controls`), or
  a controlled page's first stylesheet goes to a network that may be off.
  **Anything new that asks the network for a document's subresource asks its
  client first**, and goes to the network only on an undefined. A navigation and
  a frame's document are the scope's, whatever the requester is
  (`navigation`, `_navigationFetch`). A worker's own requests and scripts go
  straight to the network (`_network`), or a worker hears itself.
- **What a worker ran it can run again with the network off.** Its main script
  and each it imported are `Version.scripts`, kept with the registration, and a
  thread is started from them (`_importScript`, `load` in the thread), so **a
  script a worker's thread loads goes through `script`**, and past `installing` an
  import it did not make is no script, as the specification has it.
- **What a registration keeps is in its record.** Its navigation preload
  state and its cookie change subscriptions (`registration.cookies`, Cookie
  Store API) are saved with it (`_persist`) and read back with it
  (`_restore`), so another process of the profile has them, and a
  registration made again for the same scope starts with none: **anything
  new kept with a registration goes in both.**
  The subscriptions are watched on the process's jar (`_watchCookies`, by
  the URL each names, from the registration's scope), as they change and as
  the record is read, and what one change of the jar tells is one
  `cookiechange` at the active worker (`_cookieBatches`): so **anything new
  that changes the subscriptions calls `_watchCookies`**, or the worker
  hears nothing of them. A change made in another process of the profile is
  that process's to tell.
- **An opaque response stays on the host** (`_opaques`, `held`). A realm is told
  status 0 and a number, and `respondWith` and `put` hand the number back, so a
  site that answers a cross-origin `<img>` with `fetch(e.request)`, or caches one,
  moves bytes no script read. **Anything new that takes a `Response` asks
  `_held` before it asks for a body.** The held list is bounded (`OPAQUE_HELD`),
  so a page that fetches and drops holds no more than that.
- **A worker's dispatch ends in an entry of its own** (`__swDispatched`). A
  browser runs microtasks as each listener returns, with the event still
  dispatching; a context runs them as an entry ends, which is after the dispatch.
  So `_dispatching` stays on until the next entry, or `respondWith` from a
  microtask throws, and whether a `fetch` fell through is decided there.
- **What a thread is told it hears as a task, and a thread keeps no process
  alive.** `PageWorkers`' `background` unrefs a service worker's thread: it has no
  page to answer for it, and held the process 30 seconds past its last client.
- **A frame a worker can have for a client has a realm.** A secure page's frame of
  its own origin has one whatever it holds (`_frameLoaded`), a script or none, a
  page or a 404's JSON, since its `navigator` has to answer for it and a claim
  reaches it, and `fetch` from its window has to be its own. `DomShared.realms`
  was HTML with scripts alone, and a frame's `controller` read the page's.
- **A worker's policies are its main script's response's, kept with the
  script** (`Version.csp`, `WorkerInit.csp`): a service worker is started
  from what the registry kept, not from a response, so a policy that is not
  kept beside the script is none, and `'wasm-unsafe-eval'` and `script-src`
  held nothing in a service worker. Anything new a worker's realm takes from
  its own script's response is kept the same way.
- **`_held` is a field a page can write**, so the host never believes what came
  with it: a body held by number goes on under `OPAQUE_HEAD` whatever head the
  realm sent (`_serviceSaid`, `_cacheOp`), and a forged number can draw an image
  and never read one. The same goes for what a realm's `URL` said: the registry
  holds a `register` and a post to the realm's origin itself.

**A promise of one realm with a reaction of another's runs in the other's
queue** (`_drainRealms`). `then` goes by the handler's realm, and a context's
queue runs only as the host enters it, so `frame.contentWindow.fetch().then()`
in a page, settled in the frame, waited for a timer of the page's to happen. Any
entry into a realm with others in its set enters them after it, a few turns, and
those entries never ask for that again (`_drainingRealms`). A same-origin frame
joins the set as it is linked, and a window as a script first reaches it
(`reached`), so anything that links realms goes through `link` or `reached`.
In a turn (below) that drain waits for the turn's end, so **anything that runs
two of a realm's tasks in one turn calls `drainOwed` between them**, as
`_runDue` does: a timer late enough to run the timers due before it ran a
popup's `hashchange` and its next traversal back to back, and the opener
awaiting the first read the window after the second.

**A turn of host work runs under one watchdog** (`ScriptEngine._underOne`,
`underWatchdog`, `docs/prd-html-scripts.md`'s "One watchdog a turn"). On
Node the `timeout` of a `runInContext` is a thread started and joined for
that one call, some 55 µs on a Mac where an entry with none is 0.3, and a
page with a frame of its own origin drained each realm three times over
after every task: NewsSite-Next made 17,562 watchdogs in ten iterations,
some 70 ms of its 569 an iteration. So a top-level entry runs on a context
no page reaches, whose one timed script calls the host back, and the entry
and the drain pass after it run under it with no timeout of their own
(`call`'s `under`, `_drainOwed`); the timers due together, and anything
`batched` runs, share it between their tasks. An entry made while another
is running is under that one's watchdog. Three things are load-bearing.
**A task still has a ceiling of its own**: the turn's watchdog is set at a
ceiling and a page's time (`_turnCeiling`), and an entry starts none of its
own only while a ceiling of it is left (`_watchdogEnd`), so a late task of a
long turn takes its own. **Where the watchdog stops an entry, no `finally`
under it runs**: the entry or the turn that catches it puts back each entry
that never came back (`_bare`, by `EntryMark.bare`) and cuts its realm, so
**anything new that enters a realm goes through `call`, or puts what it
began on `_bare`**. And **host work under a turn leaves nothing half done
before an entry**: `_runDue` disarms a timer only as it fires it, and
`fire` puts its state right before the task begins, so a timer the watchdog
stops leaves the ones after it armed. A job that runs away in a realm's
microtask queue takes the process down with Node's "async hook stack has
become corrupted" wherever async hooks are on, whichever watchdog stops it,
as it did with a watchdog an entry: that is the next thing to put right
here. Bun takes the same path, where a watchdog costs nothing.

**`caches` is a store and one function over it** (`../cache-storage.ts`,
`caches.ts`). What a query matches, `Vary` and a batch's all-or-none are
`askCaches`, whichever realm or thread asked, so a store only files entries by a
URL with no query (`cacheUrlKey`) and hands over a head with no body: a cache of a
thousand responses costs a `match` one body and a `keys()` none. A worker reaches
it across its thread (`cachesThrough`), and the profile's is `workers.sqlite`, a
third file for the reason the HTTP cache is a second. **Anything new a cache's
semantics need goes in `askCaches`**, not in a store or a facade, or memory and
the profile come apart: `test/html/cache-storage.test.ts` runs over both. **A
body a page keeps crosses the bridge by itself, as it is read** (`cacheBody`,
`handing` in `caches.ts`), and its batch names it by number (`_cacheBodies`):
one message with every body of an `addAll` in it held each in the realm's heap
as base64 at once, and the JSON of the lot again, and vscode.dev's worker,
caching its whole workbench of some 250 MB, died of the thread's 256 MB limit
there. So anything new that hands the host a page's bytes for a cache goes a
body at a time, and the limit stays where it is: a thread has some 160 MB of
it once the engine is in. The other way is not done yet: `matchAll()` answers
every body it matched in one message, which a page that reads a whole app's
cache back at once would meet.

**A page's streams are the standard's, and none of their state is the
page's** (`streams.ts`, source text as `dom.ts` is). Every abstract
operation of WHATWG Streams is there, over slots kept in a `WeakMap` by
the public object, and the promise and array methods they call are taken
before page code runs. So **anything new that makes or drives a stream
goes through `StreamsInternals`** — `readable`, `readableBytes`,
`writable`, `controllerOf`, `errorReadable`, `errorWritable`,
`writableSignal` — never through a field of the object, and a subclass
(WebTransport's send and receive streams) is made with `INTERNAL` and set
up by them. A byte stream a source closes answers a pending BYOB read
with `respond(0)` after `close()`, or the reader waits for ever
(`closeBytes` in `webtransport.ts`). WPT's `streams/` is the check: run
it after a change, through `scripts/conformance/testharness.tsx` and a
list.

**A stream a message transfers goes as the ports of a channel of its own**
(Streams 9.1, `streamOut` and `streamIn` in `dom.ts`, the cross-realm
transforms in `streams.ts`): the sending realm pipes it through the near
end, once the message is serialized, and the far end crosses as any port
does — made again in this realm by `cloneMoving`, handed to a linked realm
by `deliverInto`, a wire across a thread or an origin by `serializeClone` —
listed apart (`q`), as a track's port is, since no message event lists it.
The ports are this realm's, which no page holds, and are driven past the
page's methods: a chunk is posted by `portPost` and heard by the port's own
`_tell`, never an event. So **a new way a message crosses carries a
stream's ports where it carries a port's**, or a stream posted that way is
a `DataCloneError`.

- **A page's `CryptoKey` is a sealed string, and that string is the whole
  of the key** (`webcrypto.ts` in the page, `subtle.ts` on the host,
  docs/prd-webcrypto.md). The specification's split is the line between the
  two: a method's steps up to "return promise" run in the realm, in its order,
  and what it does "in parallel" is the host's, through the runtime's own
  `crypto.subtle`, told back through `__crypto`, which is held for a frozen
  document and is no `HELD_ONCE`, since it carries an answer. A key's material
  and everything that says what it may do are sealed with AES-256-GCM under a
  secret no realm has, so a key crosses a clone, a thread and a disk as any
  string does, and there is no table of keys to keep in step. A page's script
  may come by the string, which is why three things are load-bearing. **What
  the host asks of a key it reads from what it opened, never from what the
  facade says**: `key.extractable` is the page's to fool itself with.
  **Anything new that carries a key's material leaves the host sealed**, and
  never through a field of the facade, since the realm can read all it holds.
  And **the buffers are copied after the algorithm is normalized**, which WPT
  holds to a getter that changes one. The table of algorithms is everything
  a runtime might have, so one it lacks is its `NotSupportedError`, and
  `offers` says which later methods it has, so a page that finds one finds it
  working. Where a store keeps databases past the
  process it answers `keySecret()`, or a key in one opens for that process's
  life and reads back as no record after it.
- **WebTransport's network is a seam whose default opens nothing**
  (`HtmlScripts.webTransport`, `NO_WEBTRANSPORT`, `src/html/transport.ts`).
  The page's API is the facade's (`webtransport.ts`); the host's half is
  the `wt…` ops and `__wt…` entries (`transports.ts`), where a session and a
  stream are numbers and bytes are base64. **A stream's bytes are pulled**,
  `wtRead` answered from the seam's buffer and `__wtReadable` waited for, so
  a page that reads nothing leaves its bytes in the seam, which is what
  holds the peer back. **A session's fate is told, never asked**: `ready`,
  `failed`, `closed`, `draining`, a datagram, an incoming stream, and a
  stream's `readable`, `end`, `reset` and `stopSending` — the shape a proxy
  across a worker's thread carries and a fake server drives
  (`test/fake-transport.ts`). Anything new the page can ask of a session
  either is an event or answers from what the seam has at once; a seam
  method that blocked on the network could not be proxied. **What is told
  comes in no order but its own**: a stream may be told before `ready`,
  from inside `connect` or after it, and is kept until the session is
  established (`Session.early`, and the relay's `early` before it has a
  session), where it was dropped and the page waited for it for good. A
  datagram told then is dropped, as one may be. Anything new a seam tells
  that the page must not lose is kept the same way while the session is
  `connecting`. What a page is
  handed — every rejection, every `WebTransportError`, every stats object
  — is made in its realm, and the escape test reads what a refused
  session's `ready` rejects with. A worker's sessions are the page's seam's
  too, carried across its thread as plain data (`TransportProxy` in the
  thread, `TransportRelay` in the page process, `transport-relay.ts`):
  **anything new on the seam is added to both and to the `wt` messages**,
  or a worker's realm has a member that never answers. The relay carries
  each ask in a message of its own, so what reached the seam in one run in
  a window can be apart there by a turn of the page process's: **what one
  of the page's tasks asks that a later ask of the same task can take back
  waits for the task's end on the host's side**, as a close does for an
  abort (`_finish`), where the FIN went out before the reset. A session is
  held to the document's `connect-src` before the seam is asked
  (`connectAllowed`, `src/html/csp.ts`), its policies noted as a `<meta>`
  goes into the head (`_noteCsp`, from `_childList`) and kept after it
  goes: **anything new that opens a connection from a page asks
  `connectAllowed` first**, which is where `fetch` would join it.
- **A prefetch is the network's, and belongs to the document that asked**
  (`speculation-rules.ts`, `DomHost._speculate`, `HtmlNetwork.prefetch`). The
  host reads a page's rule sets and decides what to prefetch; the bytes go
  through `scripts.prefetch`, whose default asks for nothing, so "Nothing is
  fetched, by construction" holds and `supports('speculationrules')` is true all
  the same. What comes back is a number, which the document hands its network
  with every navigation it starts (`HtmlNavigationSource.prefetched`), and
  `HtmlNetwork.document` answers from it before anything else. Two things are
  load-bearing. **A prefetch answers only a navigation that names its number**,
  never one by its URL alone: another document's navigation to the same URL is
  no use of it (WPT's `different-initiators`). And **anything new that makes a
  navigation for a page passes `navigationSource()`**, or the page's prefetches
  never reach its network.

**A page's WebSocket is the standard's state over a seam that opens
nothing by default** (`websocket.ts` in the page, `sockets.ts` on the
host, `HtmlScripts.webSocket`, `NO_WEBSOCKET`, `src/html/socket.ts`). The
ops are `ws…` and the entries `__ws…`, which no other op starts with; a
socket is a number and a binary message base64. **What the page reads is
kept in the realm** — `readyState`, `bufferedAmount`, `protocol` — and the
host tells it what moved (`__wsOpen`, `__wsMessage`, `__wsSent`,
`__wsClosed`): nothing is asked across the bridge. A seam answers how many
bytes wait (`bufferedAmount()`), not when they go, so `SendWatch` asks it a
task after a send and while some wait. **A seam's `failed` is the page's
`error` and `close` of 1006**, every failure alike, and anything new the
host refuses — a bad port, `connect-src`, mixed content — goes through
`_fail`, before the seam is asked, the policy before Mixed Content, as every
engine asks it: WPT's Trusted Types tests end their waits on a `ws:`
endpoint `connect-src 'none'` refuses, from secure pages and workers, and
took no violation for mixed content. **A seam that answers while it is
asked is told a task later** (`PageSockets._tell`, `_inOp`), or the page
hears `open` inside the constructor that has not returned. A worker's
sockets cross its thread as a `SocketProxy` and a `SocketRelay`
(`socket-relay.ts`, `{ kind: 'ws' }`), and a worker's open socket keeps
its page out of the back-forward cache through `PageWorkers.connected`,
as the page's own does through `DomHost.connected`.
`HtmlNetwork.webSockets(page)` is the runtime's `WebSocket`, whose
constructor takes `{ protocols, headers }` on Node 22 and later and on
Bun, so the handshake carries the opener's `Origin`, the network's
`User-Agent` and the jar's cookies; the `Set-Cookie` it is answered with
is read only where undici publishes it (`undici:websocket:open`, Node 24
and later), and stored before the page hears `open`. **Anything new the
adapter tells waits behind `open`** (`held`), since the cookie is stored
a microtask after the runtime's `open` event. **And an `error` is the
socket's end**, told as `failed` there, whatever `close` comes after it:
Node 22's undici fires none after a refused handshake, and a socket that
waited for one hung in CONNECTING. **A `wss:` socket goes over the
`undici` peer's `WebSocket` where it is 8.11.2 or later**
(`loadHttp2WebSocket`, `socketsVersion`): the runtime's offers HTTP/1.1
alone, so a socket to a server that speaks only HTTP/2 never opened, which
was every one of WPT's `?wpt_flags=h2` variants. The package's is an
extended CONNECT where the server says it takes one (RFC 8441) and asks
again over HTTP/1.1 alone where it does not, as a browser does, and only
from 8.11.2 does a refused one fail rather than hang (nodejs/undici#5751,
#5873). It stands in for the runtime's own alone (`webSocketIsRuntimes`),
as the `fetch` does, so a test's `WebSocket` on the global is asked; and
where the runtime has none, Node 20, nothing stands in. `http2: false`
keeps sockets to the runtime's. **Each socket has an HTTP/2 connection of
its own**, an `Agent` that goes as it closes, as one over HTTP/1.1 has,
and never the page's: a connection's flow-control window is every
stream's on it, and undici compresses nothing it sends, so a socket that
streams holds back the requests beside it, and a server that never gives
the window back stops all of them at 64 KB. WPT's h2 server never
acknowledges what a stream received, which browsers stay under by
compressing; on one connection for the process, every socket after
`Send-65K-data`'s stalled. Anything new that puts a socket on a shared
connection meets that first.

- **A page's WebRTC is the realm's semantics over the seam's protocol**
  (`webrtc.ts`, `datachannel.ts` and `mediastream.ts` in the page;
  `peers.ts` and `media-sources.ts` on the host; `HtmlScripts.webRTC` and
  `mediaDevices`; docs/prd-webrtc.md). **What WebRTC 1.0 works out from
  state the realm has is worked out in the realm**: the connection's ICE,
  connection and gathering states from its transports', whether
  negotiation is needed, a description's `track` events, what a rollback
  takes back. A stack answers a description with state
  (`RTCSessionState`) and tells a transport's state whole, so the realm
  never forwards one of its events. **What a connection tells while one of
  its descriptions is applied waits for that operation's answer**
  (`PagePeers._event`): a stack gathers while `setLocalDescription` is
  under way, and the page hears its candidates after the promise, so
  anything new a connection tells goes through `_event`. **A description a
  page changed before it set it is Chrome's to take, not WebRTC 1.0's to
  refuse** (`credentialsOf` in `webrtc.ts`): one with this connection's ICE
  credentials and fingerprint that is no earlier created one, since Meet
  adds simulcast layers and header extensions to every offer, and what
  Chrome refuses, another connection's or an older one, is refused.
  werift refuses any change itself, so the adapter hands it the offer it
  made, and what the page added is not sent. **An offer is shaped as
  Chrome's where a page reads its shape**: an RTX codec for each video one,
  paired in an `a=ssrc-group:FID`, which Meet's client splits without a
  check, and one id for an extension's URI in every section of a bundle
  (`keepExtensionIds`, where werift numbers them again), since Meet adds
  its own at ids the sections leave free. **A codec is kept out of an offer
  or an answer by the preferences, never by taking it out of
  `OFFERED_CODECS`** (`src/html/werift-codecs.ts`): werift's own reading
  of the preferences keeps any codec a preferred rtx carries, so the
  adapter narrows what werift resolves (`keepPreferredCodecs`), for an
  offer, an answer and a remote offer as it is set. Anything new werift
  resolves codecs in goes through the same narrowing, or the RTX that Meet
  needs keeps alive a codec the page took out. **Where werift
  says what a browser would not, one side corrects it and the PRD's table
  says which** ("Where werift differs, case by case"): the protocol in the
  adapter (`werift.ts`), the API in the facade. A werift release that
  fixes one retires the correction, as quico 0.8.0 retired quico's. The
  ops are `rtc…` and `md…`, which no other op starts with. Data channels
  are `datachannel.ts`, candidates, transports and stats
  `rtc-transports.ts`, and tracks `mediastream.ts`, each source text of its
  own, so that workstreams 2 and 3 build there and not in the connection. `rtc-transports.ts` is installed by
  `installWebRTC` with its own helpers and slots, since a sender's
  `transport` is one of its objects, where the other two are `installDom`'s;
  on the host, `werift-transports.ts` is the adapter's half of the same
  line. **A data channel handed to a worker stays the page process's**: the
  channel is the seam's, so a worker's realm makes one of its own for the
  host's number (`adopt`), what it asks crosses the thread as a
  `ChannelRelay` that `PagePeers` does, and what becomes of the channel goes
  back the same way, held until the worker has made its own. **Anything new a
  worker can ask of a channel is a `ChannelRelay` op**, done in
  `PagePeers.fromWorker`, or the worker's channel has a member that does
  nothing. **An `RTCCertificate` is `[Serializable]`, and its origin is the
  host's to hold**: it clones as its host's number, expiry, fingerprints and
  origin, and is turned down in a worker, which has no `RTCCertificate`
  (`certificatesOf`, null after `__becomeWorker`). A realm has two clone
  walkers, `structuredCopy` for a message within it and `serializeClone` for
  one that crosses, so **anything new that is serializable joins both**. The
  realm refuses another origin's certificate first, as the specification
  has it, and `PagePeers` leaves it out of what a connection is made with
  (`CERTIFICATE_ORIGINS`), since a page can talk its realm round.
- **An encoded transform's frames go to its worker and back**
  (`encoded-transform.ts`, `peers.ts`'s `tf` and `tfAsk`, WebRTC Encoded
  Transform). A side with a transform packetizes and decodes nothing of its
  own: `MediaSender` and `MediaReceiver` hand each frame to the transform's
  sink and go on only with what `writeFrame` is handed, which may be other
  bytes than they made. So **anything new between the encoder and the
  packetizer, or the depacketizer and the decoder, says which side of the
  transform it is on**: what reads a frame's bytes before it, as the key
  frame check does, reads what a page may change after it. writeEncodedData's
  rules are the worker realm's, which alone knows which transformer gave a
  frame and in what order (`writeEncoded`), so the host passes on what the
  realm writes and checks nothing. A frame is `[Serializable]`, and joins
  both clone walkers with its data walked as any buffer is, so two frames
  over one buffer share it again; it refuses storage, which is what
  `serializeClone` with no transfer is.
- **A connection's codecs run on a thread of their own, which ends with
  the last of them** (`media-codecs.ts`, `media-codec-thread.ts`): libav.js
  there, its codecs by number, the page's thread posting a frame and
  awaiting what it came to. So **anything that makes a codec closes the one
  it no longer wants, one still being made included**, or the thread is
  never ended: a sender stopped while its Opus encoder was on its way kept
  the encoder that came, for good, which on the page's thread had been made
  too soon to show. What a codec is handed is copied before it is moved,
  since a source's frame is read by its other readers until the next, and
  what comes back was made on the thread and is moved. Where no thread can
  be made the codecs run on the page's thread (`codecThreads.pageThread`),
  which is the same code, so the two come to the same bytes.
- **A transceiver's header extensions are werift's transceiver's
  `headerExtensions`, written before each offer and answer** (`forOffer`,
  `forAnswer` in `werift.ts`): werift offers all it is configured with and
  answers all an offer has that it knows, so what a page stopped or
  started, and what it changed in an `a=extmap` line of its own
  description (`_takeExtensions`), is put there first. **Anything new that
  writes an extension into a packet hands werift a `Buffer`**: its
  serializer calls the payload's `copy`, and a `Uint8Array` threw and
  dropped every packet carrying it. And **a time crossing to a worker goes
  as an age** (`FrameWire.t`): a worker's thread has a clock origin of its
  own, which no origin both sides read converts into the page's.
- **A track's constraints are fitted on the host, in one place**
  (`constraints.ts`, Media Capture's SelectSettings): `getUserMedia` and
  `applyConstraints` hand over the page's constraints as JSON, and what comes
  back is the settings or the name of the one nothing met. Which required
  constraint failed is the first, in `ORDER`, to leave no candidate, so a
  device is narrowed to a mode before a mode to a size. **What
  `enumerateDevices` shows a document is what it captured, or a kind the
  user granted it** (`PageSources._exposes`, `SourceSeams.granted`), as
  Chrome shows a grant it remembers, never what a policy merely allows, and
  a group id is the document's own. Meet takes devices with no id for none
  at all and never asks for a capture, so a call joined with neither. **A track handed to another realm keeps its source where
  it was**: the track made of it reaches it over a port back (`serve`,
  `homeOf` in `mediastream.ts`), whatever thread it is on. So anything new a
  track asks of its source goes through `retain`, `release` or its home's
  port, never `call` with its source's number, which is another host's.
- **A source is listened to once, and asked for frames only while
  something reads them** (`PageSources.read`): the host listens again with
  `video` or `audio` in the events as the first reader comes and without as
  the last goes, which is how a camera's frames stay out of JavaScript, and
  a reader that comes is handed the newest frame, since a canvas drawn once
  gives no other. **Anything new that reads a source's frames goes through
  `read`**, never `listen`, which would take the one listener from
  everything else; and **anything new a source does when it is listened to
  again leaves its clock and its watches as they were** (`toneSource`'s
  `begun`, `canvasSource`'s `unwatch`).
- **A media element plays a stream as Media Capture 6.2 has it, and
  `<Html>` mounts what plays it from what the page tells the host**
  (`mediaStreamPlay` in `dom.ts`, the `mediaStream` op, `showStream`): the
  first live track of each kind, a source of core's shown by core's own
  `<video srcObject>` and `<audio srcObject>` (`MediaSourceLike.present`,
  `coreMediaDevices`) and any other by a sink fed from `read`. Its readiness
  waits for its video source's size, which is watched from a task after the
  page asks (`_watchSize`): told inside the page's op it would re-enter the
  realm, and read at once it misses a frame its source hands the first
  reader. **Anything new that changes what a stream plays — a track added,
  removed, ended or disabled — tells the stream's watchers**
  (`trackChanged`, `streamChanged`), or an element keeps showing what the
  stream no longer has, and never ends. **A media element's events are a task
  each** (`mediaReady`'s `step`), and **a load removes what was queued for
  its element** (`ask.tasks`, HTML 4.8.11.5's step 5): a page that awaits
  one event sets its handler for the next between the two, and a rate set
  just before a stream is assigned is no `ratechange`.
- **Web Audio is the whole API, and silent** (`webaudio.ts`). A page that
  finds `AudioContext` uses all of it, so every node Web Audio 1 has a
  factory for is there with its parameters, automation and errors, where
  a partial context would send a page that worked without one down a
  path that throws. Nothing is heard and nothing is processed but what a
  `MediaStreamAudioDestinationNode`'s track renders, and that is the host's
  synth (`media-sources.ts`), told the oscillators and constant sources
  that reach the destination through gains (`feeding`). **Anything new a
  destination should render joins `feeding` and the synth's voices**, or
  its track is silent with nothing failing. A node is kept by what it is
  connected to (`inputs`), never by its context, since a page makes one a
  note.
  A context is its document's: a frame window's own constructor notes the
  document it was made for (`constructingIn`), and **anything new a context
  is asked checks `live` first**, which closes a context whose document is
  no longer fully active and says so to nobody.
- **WebCodecs' data is bytes in the page's realm, and a frame's bytes are a
  resource its clones share** (`webcodecs.ts`): `VideoFrame`, `AudioData`
  and the chunks validate, lay out, convert and copy themselves there, with
  nothing of the host but an image's pixels. What a frame is made of is
  copied tight at its size, whatever layout it came in, so every later step
  reads one layout; a frame of a buffer is its visible rect. Four things are
  load-bearing. **A frame of an image asks `videoFrameImage`**, which asks
  the host's origin-clean answer before it reads a pixel, and the host's
  `pixels` op refuses another origin's image whatever the realm asks.
  **Anything new a message carries them by goes through
  `webCodecsOf`**: `structuredCopy` within the realm, `serializeClone` to a
  thread (`WC`, with the agent cluster it was posted from, as a module's
  `J`), and a linked realm's `__message`, whose sender hands its `partsOf`
  across (`codecsOf`), since the receiver's slots do not know the frame.
  **A store's clone says so** (`cloningForStorage`, which IndexedDB's
  `idbClone` sets): `structuredCopy` has no `forStorage` of its own, and a
  frame no store may keep went into one. And **a frame transferred is
  closed where every transfer is given up** — `cloneMoving`,
  `serializeClone`'s list and `deliverInto` — after the copy, never before.
- **WebCodecs' codecs are the realm's model over the host's coding**
  (`webcodecs-codecs.ts`, `codecs.ts`): a codec's state, its control
  message queue, its queue size, `dequeue`, flushes and resets are the
  realm's, in the specification's order, and what it codes "in parallel"
  is asked of the host by the codec's number and told back through
  `__codec`. Five things are load-bearing. **A codec runs one control
  message at a time** (`busy`): what is queued waits for the one before it
  to finish coding, and the queue size falls as each starts. **An output
  is told a task each, to the epoch it was coded in**: a reset and a close
  move the epoch, and an output of an earlier one is dropped where it
  lands, or a page that resets in its output callback hears the rest; a
  configure moves none, since an encoder's codes what it holds first
  (`flushOnConfigure`). **A WebCodecs codec sits on the codecs' thread** a call codes on,
  opened with its configuration (`web-audio-decoder`, `web-video-decoder`,
  `web-video-encoder`, `web-audio-encoder`), and **what a call there
  answers is moved back**, so a codec that keeps what it answers with
  answers with a copy: the encoder's `OpusHead` went back detached, and its
  pre-skip read as nothing. A page holds the thread while it has a codec
  and a few seconds after (`holdCodecThread`), or a page that makes one
  codec after another loads libav.js for each. A flush tells libavcodec
  its input ended, so the next input after it opens a codec of its own.
  **The host reads the config again** (`configOf`): the realm's JSON is a
  page's to forge, so nothing the host opens a codec with is taken from it
  unchecked, and a frame an encoder is handed is made a picture on the
  host (`encoder-picture.ts`), out of the page's time and out of its
  reach. And **libvpx is opened with a time base of the frame rate**: it
  reads its frame rate off the time base until it has seen two pictures,
  and at 1/90000 its first key frame came out at its coarsest quantizer.
- **`MediaSource` streams fragmented MP4 to the platform's player, and holds
  a clip of VP9 for it** (`mse.ts`, `feeds.ts`, `clips.ts`). What plays a
  page's media is a player that opens a URL and is handed no bytes, so what a
  page appends of H.264 and AAC is handed to it as an HLS stream the host
  writes as the page appends and serves over loopback (`feeds.ts`, the next
  rule), and `isTypeSupported` says yes to those types where `canPlayType`
  says the player reads HLS and MP4, and to no other. YouTube's watch page
  has no other way: its `web` client is given no file it could play whole.
  hls.js asks first and streams through it there, as on Safari, where it set
  its playlist as the `src`. **Anything that makes it say yes to another
  type feeds the player as the bytes arrive**, or a stream goes from a player
  that plays it to a buffer nothing reads. Apple's product pages do not ask:
  they make a `MediaSource` in every
  browser but Safari, fetch a few seconds of VP9 in WebM and move
  `currentTime` with the scroll. So `addSourceBuffer` takes that one type
  where `canPlayType` says the player reads `vp09` in an MP4, the packets are
  kept on the host's side, and `endOfStream` writes them around as an MP4
  (`webm.ts`, `mp4.ts`) and hands the file to the mounted player
  (`HtmlViewNode.showClip`). A page's own reads pace all this: an appended
  clip is hundreds of a network's 16 KB records, each a turn of a busy thread
  and three in a `<Frame>` pane, so **a streamed body is handed to a reader
  whole as it asks** (`fetchedBody`), all that came since its last read in
  one chunk, or the clip runs out the page's 10-second timer and takes the
  section to its fallback. Nothing is decoded, and the player is the
  `<video src>` of any other format, at some 10 ms a seek on hardware VP9,
  where a software path of ffmpeg over a pipe was 70. **It takes the whole
  clip**: a stream that never ends shows nothing, which is why the type stays
  out of `isTypeSupported`. **The VP9 decoder is one macOS hands out only to
  a process that asks** (`VTRegisterSupplementalVideoDecoderIfAvailable`, in
  @windowkit/appkit's `createPlayer`); without it a `vp09` track comes ready
  with a picture of no size and no error, so read a player's size before
  believing a format plays. Every other type throws `NotSupportedError`, the
  path such a page has for what it cannot decode. A `MediaSource`'s URLs are
  kept apart from the blobs' (`mediaSourceUrls`), since a `fetch` finds
  nothing behind one, and an element goes through the load algorithm for one
  with no network, or a page waits for a `sourceopen` that never comes.
- **Encrypted media is Clear Key's, and nothing in it decrypts yet**
  (`eme.ts`). `requestMediaKeySystemAccess` takes `org.w3.clearkey` alone,
  every other key system a `NotSupportedError`: a DRM system's module is a
  platform's, signed, and none is here. Three things are load-bearing.
  **Nothing it keeps outlives the document**: `persistentState: "required"`,
  `distinctiveIdentifier: "required"` and a `persistent-license` session are
  refused, so `load()` always fails. **A configuration is supported where a
  media element plays its container** (`canPlayType`), and only for the
  codecs Clear Key decrypts in it, so a host with no player supports none.
  And **a licence is held by its session and handed to no player**: what is
  played is opened by URL, so encrypted media plays with a key as it plays
  without one, and the playback tests WPT's runner passes pass on its fake
  player. Anything that hands a key to a player says so here first.
- **A feed is a playlist that only grows, and what AVFoundation does with
  one decided its shape** (`feeds.ts`, `fmp4.ts`, `loopback.ts`, each found
  by playing a playlist to it, docs/components/html.md). The host keeps a
  page's appends as MSE's track buffers, which `buffered`, `remove()` and the
  quota answer from, and cuts their frames into segments of its own, each
  sample's bytes as appended. Six things are load-bearing. **A listed segment
  never changes** (`EVENT`), so what a page appends or removes after it is
  none of the player's, and a seek outside what the player has, or near the
  end of what is listed, is a session of its own (`Feed.seek`, `_restart`):
  a new URL, a new player, sought where the page went. Anything new that
  changes what the player is to play goes through `_restart`. **Segments are
  `TARGET`, two seconds, and need not start at a key frame**: AVFoundation
  will not start, seek or go on within three target durations of the end of
  a playlist that grows, and refuses a shorter `HOLD-BACK` outright; it
  decodes across a segment cut inside a GOP and seeks into one correctly.
  **A blocking reload is held until there is something new** (`_blocked`),
  and let go only with its request: answered with the playlist it had, a
  player at its end failed with `-15416` or said it had ended. **The first
  playlist of a kind lists `HEAD_START` segments**, since AVFoundation starts
  a few segments from the end of the first it reads, whatever `EXT-X-START`
  says: YouTube appends twenty seconds in half a second, and the player
  started fourteen in. **The page's clock is the player's** from the
  element's metadata (`ask.player`), so it waits where the player waits, and
  what a feed's player says reaches the page through `Feed.playerSaid`,
  which takes a session's time to the page's and drops a gone session's:
  anything new a feed's player says goes through it. And **audio that starts
  after the session's key frame is `EXT-X-GAP` until it does**
  (`audioStarted`): YouTube appends ten seconds of audio around where a seek
  went, which can start after the video's key frame, and a session that
  waited for audio before it waited for good. `test/html/feeds.test.ts`
  holds the reader, the buffers, the playlists and the page's clock, over
  `test/fmp4-fixture.ts`, which writes fMP4 as YouTube's is.
- **A data store's mode is what keeps what was pasted**
  (`datatransfer.ts`, a `DataTransfer`'s state in a `WeakMap`). A store is
  read/write for `copy`, read-only for `paste`, and protected from the moment
  its event has been dispatched, which `setMode` does; a page that keeps the
  object reads nothing after. **Anything new that hands a page a store moves it
  to protected once its event is over.** Its lists are `listOf`'s, which reads
  each time (`unkept`): no count says a store moved, and read by `treeEpoch`
  a page's `FileList` stood still through `items.add`.
- **A clipboard chord is told by `<Html>`, and only a paste is the realm's
  to finish** (`clipboardKey`, `clipboardEvent`). `copy` and `cut` answer
  whether core's default goes on, as `keydown` does: core copies a selection
  and edits a field, and the realm writes only what a listener left, or cuts
  from an editing host, which core has no hold on. A paste with a clipboard to
  read cannot be told in time to stop core, so `clipboardKey` stops core's
  first, the read comes back as `e.clipboard`, and `pasteInto` makes the paste.
  With no seam there is nothing to read, and core's goes on: **`offered` being
  undefined is what says so**, so anything new that tells a `paste` passes what
  it read, or nothing is pasted in a page whose host has a clipboard. A frame's
  `<Html>` is handed the same read (`_readClipboard`, `frames.ts`). An `<Html>`
  host's chord is the primary modifier (`clipboardChord`), which is Cmd on a
  Mac: a chord tested on `ctrlKey` did nothing there, as `stops.ts`'s Ctrl+C
  did until this. With Shift, V is a paste as plain text (`'pasteText'`): the
  same read, and the page handed `text/plain` alone, so **anything new a
  paste is told with goes through the filter in `clipboardKey`**, or a plain
  paste hands a page the markup it was asked not to.
- **What a page reads or writes of the clipboard crosses as text**
  (`clipboard.ts`, the `clipboard` op and `__clipboard`): JSON of `{ t, s }`
  and `{ t, b }`, bytes as base64, and `__clipboard` is no `HELD_ONCE`, since it
  carries an answer. The realm asks first, as `crypto.subtle`'s splitting is the
  specification's: activation is the realm's to know
  (`hasTransientActivation`), and `permission` the host's, which asks again as
  the read comes (`_clipboardOp`), since a page can talk its realm round. **A read that a host
  has not said yes to is refused, whatever gesture is behind it**: with
  `scripts.permissions` absent, `request` answers `denied`, so a host that hands
  a page its clipboard does not hand it the clipboard's contents. **What a
  `copy` or a `cut` leaves is written to the host's clipboard too**, beside
  core's own copy, since a paste reads the host's where it has one; that write
  carries no promise (`id` 0) and is the user agent's, so a gesture the host saw
  is all it takes, whatever `clipboard-write` is.
- **A document's drag is a layer over core's, on one root** (`drag.ts`). The
  root is core's one draggable and its one drop target; `onDragStart` cancels
  every press that is on nothing a drag starts from, which leaves it ordinary
  mouse events. Core arms a drag only from a press nothing cancelled, so a
  press that starts no selection, as one past a text's end does, is declined
  in `defaultMouseDown` and never cancelled. Core reads `dragData` before
  `onDragStart`, so the root's is fixed, thunks that answer from `active`,
  this process's drag. **A
  `<Frame>` pane on a Mac has neither half of it**: no `attachDropTransport`,
  so `_initDnd` makes no drop session and core takes every drag for one over
  another application; and no `beginDrag`. `onDrag` answers what is inside the
  document for it (`droppable`), and the host takes what comes from outside
  (`dragOver`, `dropHere`). Both are worked around here, and the fix is core's:
  when it lands, `droppable` goes. **A drag event's `dataTransfer` is new at
  each event over one store**, as HTML has it, so what a page left comes back
  through `dragOut` and `HtmlDomEvent.drag`, and `offeredEntries` is what makes
  a store of what crossed. A store's entry can have no data: a `File` of
  another application's, known to be there and unreadable until the drop.
- **Where a permission stands has one answer, and it is what asking would come
  to** (`DomHost._permissionState`). `Notification.permission`,
  `navigator.permissions`, the clipboard's gates and a worker's copy all read it,
  so anything new that a user has to agree to asks it, and its name goes in
  `PERMISSION_NAMES` and, where a Permissions Policy feature decides it too, in
  `POLICY_FEATURES`. **With no host to ask the answer is `denied`, not `prompt`**:
  a page that reads `prompt` asks and is refused, and only what a host handed a
  seam for has an answer without one. A `PermissionStatus` joins
  `permissionsHeard` only once it has a listener, since nothing else can hear
  it move, and that is what keeps a page that polls `query()` from holding every
  status it ever made. **Anything that moves a permission calls
  `_permissionMoved`**: a host's `watch`, and a `request` a page made. A worker
  has no way to ask its page at once, so it reads a copy made as it starts
  (`WorkerThreadData.permissions`), which `permissionMoved` keeps current.
- **A document's Permissions Policy is worked out on the host, up its frames,
  once** (`_featureAllowed`, `_policyInherited`, `permissions-policy.ts`,
  Permissions Policy 9.7 and 9.8). Three things are load-bearing. **What a
  frame's `allow` says is what it said as the navigation began**
  (`startedContainers`, taken in `_loadFrame`, handed to the document at its
  two commits by `_takeContainer`): anything new that puts a document in a
  frame calls `_takeContainer`, or a page sets `allow` after the load and
  gives the document what it was refused. **An opaque origin is held by `*`
  alone** (`allowlistMatches`), since `'null'` says nothing of which opaque
  origin it is: two sandboxes are never one origin to a policy, and the
  document's own `self` is told apart by `own`. And **anything that asks
  whether a document may use a feature asks `_featureAllowed` with that
  document**, never a frame's attributes, as `fullscreenEnabled` names its
  own through the `featureAllowed` op: read from the frame alone, a frame of
  the page's origin took no `'none'`, and one of another origin took any
  naming of a feature for leave to use it.
- **`Notification` is there with no seam, and a seam's origin is the host's**
  (`notifications.ts` twice: the seam in `src/html/`, the page's in `scripts/`).
  Leaving it out would send a page down a path no browser takes, so a host with
  nothing to show one with is a user who said no. **What a page writes never
  says who wrote it**: `_notificationOp` adds `origin` itself, and a test holds
  that an `origin` in the options goes nowhere. `data` stays in the realm, and
  what crosses is a JSON string of text and numbers. `useHtmlNotifications`
  escapes a body for the rungs that read markup: `dbus` and `notify-send`, and
  any rung it does not know yet. A worker's go through its page's seam
  (`PageWorkers._notification`), in the same words. A registration's
  (`showFor`, `listFor`) are listed by the realm, since a registration is no
  more than a realm's here, and nothing is kept across a reload.
- **What a page stores goes through the host's storage, and a change is
  told.** `localStorage` and `sessionStorage` are one op, `storage`, over
  `HtmlStorage`'s areas (`DomHost._storage`), which tells
  `HtmlStorage.tell` of each change that changed something; every host
  watches the storage and hands another document's change to its realm as
  a `StorageEvent` (`__storage`). Anything new that writes an area goes
  through `_storage`, or no other document hears of it. A window a page
  opens with an opener has `sessionStorage` of its own, a copy of its
  opener's as it opened (`WindowSlot.session`, `DomHost.copySessionShed`),
  and a change to it is told only in that window (`HtmlStorageChange.shed`):
  **anything new that reads or writes a session area asks
  `_sessionArea`**, never `storage.session()`. `document.cookie`
  and `cookieStore` are the `cookie` op, which names the document's
  address — **held to the realm's origin in the host**, since a page can
  set anything the facade reads off a document. A navigation request carries the
  cookies of wherever it goes (Fetch's `include`), so **anything new that
  makes one says `credentials: 'include'`**: a `FetchRequest` that says
  none is `same-origin`, a page's `fetch`'s default, and a frame of another
  origin was asked for with no cookies.
  An `about:blank` or `about:srcdoc` document's address is its creator's
  there, and a top-level one's site for cookies is its creator's too
  (`DomHost.top`), which a request says to the network
  (`FetchRequest.site`), since the fetcher's page is the window's own
  `about:blank`: **anything new that calls the fetch seam goes through
  `_fetchSeam`**, or a window `window.open("")` made asks as of no site.
  A service worker's
  `cookieStore` is the same op over the jar its network keeps
  (`HtmlServiceWorkerNetwork.cookies`), asked across its thread and slept
  on, and held to its registration's origin again by the registry
  (`ServiceWorkerRegistry._cookie`): **anything new a worker's thread asks of the
  jar is checked in the page process**, whatever its own host checked.
  A window's `cookieStore` hears a `change` for each change to the cookies it can read, whoever made
  it: its host watches the jar from the document's creation URL
  (`CookieJar.watchFor`, which filters as a script's read does, `HttpOnly`
  and all), and the realm dispatches each in a task of its own, before the
  task that settles its own write's promise. **Anything new that changes a
  jar's cookies tells its listeners through `_tell`, with what went
  apart**, and a cookie set again as it was is no change.
  `cookieStore` reads and writes its realm's creation URL
  (`cookieCreationUrl`), which no `pushState` moves, as `document.cookie`
  reads the address the document is at now; and a `CookieListItem` is a
  name and a value and nothing else of the cookie. A sandbox's is refused at
  the host as its `document.cookie` is.
- **Storage access is the host's to grant** (`DomHost._storageAccess`,
  Storage Access API 3.2): `hasStorageAccess()` and `requestStorageAccess()`
  ask it, and the realm only settles their promises. A top-level or
  same-site document has access; another site's frame has it by the
  `storage-access` permission, asked of a host's seam only behind a press or
  a key the host saw (`_transientlyActive`), never on the realm's say. A
  sandbox without `allow-storage-access-by-user-activation` asks for
  nothing, and what a user refused reads as `prompt` to a page. **The
  permission is a pair of sites**: the host asks a seam's `state` and
  `request` for it with the top-level origin as well, and a host keeps the
  answer by both, or the user's yes to a site's frame in one page answers
  for it in every page. The grant
  sets the window's flag and changes no cookie: this jar sends third-party
  cookies unless a host makes it with `thirdParty: false`, and none does, so
  **what the flag unblocks is to be built with the first host that blocks
  them**, through `CookieContext` and not around it.
- **IndexedDB's API is the realm's, and its records are the host's**
  (`idb-engine.ts`, over `HtmlIndexedDB`: memory for the document, or the
  profile's `indexeddb.sqlite`). The realm keeps the schema, the
  transactions' order, their events and every check, and asks the host for
  records a request at a time, so a database is never in the page's heap:
  unkernel.dev keeps its guest's disk in one, and held 280 MB of it and an
  undo copy in the tab before. Keys cross as their encodings
  (`idb-codec.ts`, handed to the realm as source text), which sort as the
  keys do, so neither store compares anything but strings or `BLOB`s; a
  store and an index are their ids, so a rename is a change to the schema
  alone. A transaction that writes keeps its writes on the host (the
  engine's `Overlay`), which its reads see over the store's and a commit
  hands the store at once; an abort drops them. Five things are
  load-bearing. **An index's entries are kept, never worked out from the
  records**: the realm computes each record's index keys as it writes it
  (`indexKeys`, since a key path reads a page's objects), and `createIndex`
  fills a new index a page of records at a time (`idbPopulate`), as a step
  of its transaction for every index, unique or not. **Anything that
  crosses to the host is a string**: the host's `text()` turns a number
  into `''`, so a transaction's number is text (`_id`), and a store's id
  is passed through `String()`. **What the realm makes from a host's
  answer is made with own properties** (`Array.from`, `ownData` in
  `remake`, `defineProperty` in the codec): a page's setter on
  `Object.prototype` for an index is reached by a `push`, and WPT holds a
  key to it.
  So is what `serializeClone` gathers of an object or an array (`map`):
  every message a worker's harness posts goes through it.
  **A cursor's records read ahead are good while its
  transaction asks no write** (`_ahead`, `_writes`): anything new that
  writes through the host counts in `_writes`. And **a database another
  document committed to has its schema read again as a transaction starts**
  (`idbRefresh`), never while one of the realm's is under way (`active`);
  its records need no reading again, being read as they are asked for.
  **A blob a record holds is kept apart from it** (`HtmlIndexedDB.blobs`,
  `idbBlobAside`): its bytes go to the host a piece at a time as the record
  is written, the record names it by id (`h`), and the realm's blob becomes
  one that reads a range from the host as it is asked (`sourcedBlob`,
  `idbBlobSource`) once the transaction commits, holding none. Written into
  the record, ut2004.dev's 2 GB of game content was read back as one string
  when the page opened its database, and the tab ran out of heap at every
  visit. **Anything new that makes a blob of a blob keeps a `_src` lazy**
  (`sourceOfParts`, `slice`, `stream`): `getAll()` clones every record, and
  a clone that read `_bytes` read every file in the database. A blob is
  never let go of while the document is: a page reads one from a record it
  deleted (WPT's `blob-valid-after-deletion`), and the profile's go at
  `endSession`. **`test/html/indexeddb-store.test.ts` holds both stores
  and the overlay to a model** over generated keys and writes, the codec's
  order to IndexedDB's own comparison, and the sorted map to an array
  (`IDB_STORE_SEEDS`, `IDB_STORE_FROM`).
- **An open or a delete waits its turn in its database's queue**
  (`idbEnqueue`, IndexedDB 3, 2.1.1): it runs once every one asked before
  it has fired its `success` or `error`, an upgrade's included, and a
  version change goes on only once the other connections have closed
  (`idbVersionChange`, `idbWhenClosed`). The check that fires `blocked` is
  queued before the `versionchange` events, so a connection a listener
  closes in a microtask blocks nothing and one it closes in a task of its
  own does, as every browser has it. So **anything new that ends an open
  or a delete calls its `next`**, or every request after it on that name
  waits for good, and **anything new that closes a connection or finishes
  a transaction calls `idbClosing`**, or the request waiting for it does.
- **The origin private file system is the process's, and a worker asks for
  it** (`storage-manager.ts` in the realm, `opfs.ts` on the host, the `opfs`
  op). The tree and its locks are by origin at `opfs.ts`'s module scope, so a
  window's realm reads them straight, and a worker's thread asks its page's
  process on its synchronous port (`HostSeams.opfs`, `PageWorkers`), since a
  sync access handle's `read()` cannot wait for a message. Three things are
  load-bearing. **A handle is a kind and a path**, as Chrome's is, so
  nothing is kept by handle: anything new a handle can do names its path to
  the host. **A lock has an owner** — a document's `_lockClient`, or
  `worker:<page>:<id>` — let go as the owner goes (`releaseOwner`), or a
  worker that ended holds its file for the process's life. And **the
  host's `text()` drops what is no string**, so every argument the realm
  hands the op is made a string first, or an offset comes to 0.
  The work is done as a method is called, and what it answers settles in a
  task (`settle`), as the spec's storage task does: settled at once, a head
  script's chain ran before the parser had made the body. **A promise an op
  answers is followed at once**, its outcome handed on in the task, or its
  rejection is nobody's until then and the page is told of it.
- **Run it on Bun too.** `test/html/scripts.test.ts` runs on Node, and
  Bun's `vm` differs in ways no probe found until the whole browser ran
  there: its `DONT_CONTEXTIFY` context drops a script's `var`s, its
  `console` cannot be replaced, and its error stacks have no message line.
  The engine feature-detects the first; a change to the engine is checked
  by running the browser under `bun` before it is believed.

**The engine is half lazy, and the line between the halves is a rule.**
`<Html>` imports `scripts/scripted.ts` and `scripts/hook.ts` whether or not a
document runs scripts, so those two hold the props, the defaults and the
buffering and nothing heavy; everything else — the engine, the DOM facade,
the runner, the workers, the frames — is `scripts/runtime.ts`'s chunk,
reached by one dynamic `import()` (`loadScriptRuntime`), and
`test/treeshake.test.ts` fails if `<Html>` alone reaches it. **A light
module imports a heavy one by `import type` only.** What `<Html>` reports
before the chunk is in — the document, its scripts, the end of its parse,
its `load` — is kept and handed to the runner in that order, and the
parse's scripts wait for the element's first layout, since a document
mounted with its source is parsed before core has laid anything out.
`<Html>` holds `onParsed` for it (`parsed.ts`), and `onLoaded` behind it,
until core's `onLayout` says the element was laid out, so every host waits,
a frame's view included. **Wait for the layout, never for a count of turns**: the frame is
the window's clock, a vertical blank away where the display paces it, and
the eight `setImmediate`s the parse once waited were spent in a millisecond
of it, so on an X server a page's first scripts measured a document laid
out at one pixel, with `innerWidth` 0. Three more things:

- **The engine's Node is written out** (`scripts/platform.ts`): `node:vm`,
  `node:util` and `node:worker_threads` are loaded with a specifier the
  compiler cannot see, at the top of the module that needs them — top-level
  `await`, which only the lazy chunk has — and the globals each module
  uses are `declare const` in that module, never in a declaration file,
  which would declare them for every component the build compiles.
- **`dom.ts`, `raster.ts` and `webgl.ts` declare page globals, not host
  ones**: they run in the page's context by `toString()`, so a
  `queueMicrotask` or a `DOMException` there is the context's, and an
  import of a helper is unreachable at run time.
- **A worker's entry is found beside the module that starts it**, as
  `worker-thread.js` in `dist/` and `worker-thread.ts` in the source the
  suite runs (`threadEntry` in `platform.ts`); a bundler that moves the engine
  has to carry that file with it, and `sync-fetch-thread` beside it.

**A frame a page's scripts load as HTML or XML is drawn over its box, and
one with a script in it runs in a realm of its own, which is the frame's**
(`src/html/scripts/frames.ts`).
Each realm is a host and an engine over one tree of nodes (`DomShared`),
and the page's engine and the frame's are linked (`ScriptEngine.link`): the
page's `contentWindow` is the frame's global and the frame's `parent` the
page's, so a message, an object and a function cross between them as they
do between a browser's frames, and nothing crosses to the host that did
not before. Three things are load-bearing:

- **The realm outlives the view.** A frame's `<Html>` is mounted where the
  page lays its box out (`renderEmbedded`) and goes where it stops — a
  `display: none`, a layout that set it aside — and a frame with no box is
  run in a holder that draws nothing (`FrameHolder`). So the page's runner
  keeps the frame's, by document (`FrameSeat`), and a view only lends it
  its seams and its handle: a view made again finds the realm it ran in,
  and a script the parser met runs once, whichever view met it (`inert`,
  HTML's "already started"). Made by the view, the realm was made again
  each time a frame was shown, and a page that kept a frame hidden until
  it was ready lost everything the frame had set up.
- **Only a document loaded as HTML or XML with a script in it has a realm**
  (`DomShared.realms`). A frame's first `about:blank`, what a script writes
  into one and a document with no script are the page realm's: a page
  reaches into them at once, and a realm answers only once React has
  mounted its view. Acid3 drives its static frames from the page that way,
  and with a realm each it scored 92 where it scores 96. Such a frame is
  drawn, and told of what the page's scripts change in it, and runs nothing
  of its own. XML's are held to the same rule because `_frameScripts` cannot
  stand in for a realm: it runs no drawing's `<script>` and no `src`, and what
  a script there declares is its function's. It is left for a host with
  `frames: false`. **`hasScripts` asks `tagOf` and `isStyleOrScript`**, since
  an XML document's scripts have a namespace and a prefix, and a `<script>` in
  no namespace is no script, **and it looks into shadow roots**: a declarative
  shadow root's script runs as the parser meets it, and a document whose one
  script was in one took no realm and ran nothing. **A frame's window the
  page realm makes finds its document's elements by name** (`windowNames`),
  through the proxy the realm's own window finds the page's by: it is the
  only window a document with no realm has. **What a script writes into a
  frame's document with a script in it takes a realm as `close()` ends the
  writing** (`DomHost._writtenLive`): the same document, in
  `DomShared.realms` from then on, its view mounted again with a runner (`FramePage`'s key says
  whether it is a realm's), which runs its scripts and tells its frame's
  `load`. Filled as the page realm's, it ran nothing: WPT's security-features
  harness writes its message listener into an `about:blank` that way, and
  every `iframe-blank` case waited for good. So **anything new that fills a
  frame's document goes through `_writtenLive`** first, and **anything that
  keys a frame's view keys it by whether it is a realm's** too. Its realm's
  policies are those it had as an `about:blank`: `open` moves the frame's
  `location` to the opener's address (`setFrameLocation`), and the
  document's policy container stays (HTML 8.4.2). So **anything that decides
  what a frame's document inherits asks `frameAddressOf`**, where it came
  from, and never `frameAt`, where its window is now: read from there, a
  written `about:blank` was an `https:` document with no headers, and its
  realm ran `eval` the page's `script-src` refused and sent a worker's
  redirect to `http:` un-upgraded.
- **An `<object>` and an `<embed>` hold a document as an `<iframe>` does, and
  a drawing in either is shown two ways** (`DomHost.framed`, `DomShared.live`).
  A drawing is also an image, which the store decodes from what `onResource`
  answers, so its box has the size an image has and `object-fit` reaches it.
  It stays that picture until something can change it: a script in it from the
  start (`_frameLoaded`), a page's write into it from then on (`_tell`). Then
  it goes live (`_goLive`): told as `-rx-framed`, which builds its box as a
  frame, of the size the image gave it, with the picture gone, since a mount
  over a picture shows the picture through what a script took away. Three
  things are load-bearing. **`live` is no `realms`**: a service worker's client
  has a realm and no script, and mounted it would lose `object-fit`. **Only a
  box that is a `'frame'` is in `tree.embedded`**, so a host is never handed an
  element the document draws an image in. And **an `<embed>` holds a document
  only where it is answered one** (`_loadFrame`), and lists no blank one in
  `frames()`: it has no `contentDocument`, so nothing could write in one, and
  a mount there is a box over the page that takes its presses.
- **An `<embed>` loads only while it is rendered, which is a style's to say
  and not a box's** (`embedRendered`, `_embedLoads`, HTML 4.8.6). What
  `content-visibility: hidden` holds has no box here and is rendered in a
  browser, whose `load` waits for it, so a test of a box loses that; and a
  media element and an `<object>` showing something else hold what has a style
  and no box, which a test of the style alone loads. It brings the styles up
  to date first (`_prepare`, not `_settle`): the parser may have made the
  element since the last build, and `_styleOf` then answers from a cascade
  that has not seen it. One that is not rendered waits (`_embedsWaiting`), and
  is looked at after each paint, which is what loads one a script shows.
- **An `<iframe>` whose document has no realm hears `load` from the view over
  it** (`followFrame`, `frameViewLoaded`): only a view asks for a document's
  images, and HTML's frame `load` waits for them, so told as the document
  went in, a page's `onload` read every image in its frames as not there yet.
  The view is `FramePage`'s, which follows the frame from the commit that
  mounts it, and a document can arrive first: the page then says whether it
  mounts one over the frame (`mountsEmbedded`), null while it owes a layout,
  asked again after each paint (`_awaitView`), and a frame it mounts nothing
  over hears `load` at once. Never decide by the holder: a view of no size
  chooses a `<picture>`'s source for no width, and the page's view, mounted
  after it, asks and tells every image again. **Anything new that mounts a
  view of its own over a frame says so through `framesFollowed`**, or the
  frame's `load` waits for a view that never says anything.
- **An address given to an `<object>` or an `<embed>` during the parse is
  `loadFrames`' to find** (`_framesLoaded`). Loaded as it is set, its `load`
  comes before the first layout, and before the image that sizes it: a page
  that reads its size in `onload` read 0, and a click a script asks for there
  lands before what it clicks is drawn. What it is given once the parse is
  over loads at once, as nothing else would look.
- **A frame's runner asks the page's seams, so it says which document it
  asks for**: a classic script's response that names no encoding is decoded
  in its element's document's (`documentEncodingOf`, `load`'s `encoding`),
  which the host keeps for a frame's document as it sniffed it, where the
  page's `charset` prop is the page's alone. Read from the prop, a UTF-8
  frame in a windows-1252 page ran its scripts as windows-1252, and one with
  an `integrity` ran nothing: every WPT test that puts a remote executor in a
  frame of another origin timed out. **Anything new a frame's script asks of
  the page's seams that differs by document is handed its document's.**
- **A frame's document of the page realm's has policies of its own**
  (`frameStylePolicies`, `scripts/frame-styles.ts`): those it inherits where
  it is local, its response's and its head's `<meta>`s, which its styles are
  held to wherever they are worked out — its view's cascade and scan, through
  the gate `setStyleGate` hands them, and the host's own `_frameComputed` and
  CSSOM reads. The host's policies are its own document's alone, so a
  `<meta>` a page wrote into a frame's `about:blank` held back none of its
  styles. **Anything new that works out a style for such a document asks
  `frameStylePolicies`**, and a page the host shows in a frame itself (a
  refused one's) is in `_ownPages`, which no page's policies reach.
- **What a same-origin frame's realm made is of no class here**, so
  `instanceof` says no of what a page hands its frame's window: a `Request`
  was read as a URL and lost its method and body (`requestIn`). Anything new
  that takes a platform object from a linked realm asks by what it holds.
- **A change is told to the `<Html>` that draws its document, whichever
  realm made it** (`_tell`, `DomShared.changes`). What a realm's
  `MutationObserver` sees is still only what that realm changed. A change
  to a node in no document is told to none: the change that puts it in is
  told with all it holds. Told, the records of a webmail page building
  thirty messages apart passed what a change is told as (`CHANGES_TOLD`),
  and every page of messages styled the whole document again.
- **A frame put back in the document is a new navigable** (`_frameIn`,
  `_discardNavigable`, HTML 4.8.5's removing and insertion steps): what it
  showed is let go and its attributes are loaded again, a move by
  `appendChild` as much as a removal and an insertion. A frame taken out at
  the end of a task loses its navigable, and leaves `DomShared.frameList`,
  as does one in a document no frame shows any more (`_framesLeft`,
  `_frameOnShow`): the list is strong, and through `frames` and `runs` held
  the host, the runner and the realm of every frame a page ever took out,
  since the page realm's ids keep the element and its document for good —
  Speedometer makes a frame an iteration, and its tab ran out of heap. So
  **anything new that keeps a frame's document, host or runner by something
  that outlives the frame lets go of it as the frame's navigable goes or its
  host is disposed** (`DomHost.dispose` clears `runs` and the style gate, a
  runner's dispose its session arrival's closure), and **no closure a
  runner hands something longer-lived is made in a scope that holds a seat
  or a frame** (`_watchSeats`, `incumbentEngine`). **Anything new that asks
  a frame's document of a frame that may be out of the document asks
  `holdsNavigable` in the realm**, which is also what a window's `parent`
  and `top` go by. The realm's window proxies are by frame and not by
  navigable, so a window held across a move is the new document's: the
  engines hand out a new one.

**A read of `document.fonts` styles nothing for what a script put in it.** A
face a script adds changes what every family reads, so the document is styled
again from the cascade up, once, at the next read of a style or a paint. The set
is told at once (`WebFonts.addFace`), so its own reads go past that
(`_onlyFaces`) and `has()` of a script's face asks no host. Excalidraw asks
`has()` before it adds each of its 230 faces, in one task, and each styled the
whole document: 7.4 seconds of ops in the task, 80 ms of the page's own, and a
task that runs into `_spent`'s ceiling has every op after it refused, so its
library, its fonts and its scene threw `TimeoutError` where nothing had run away.
**An op a page can ask in a loop costs what it reads.** A read that brings the
document up to date is worth it where a page asks once; the ceiling counts ops,
because the runtime's watchdog cannot be paused, so a loop of them is what it
finds.

**A `FontFace` attribute is its `@font-face` descriptor's grammar, and that grammar is the host's** (`fontDescriptor`, over `faceDescriptor` in `font-face-descriptors.ts`).
The constructor and every setter ask it, so a value is written as a rule's `style` writes it, and one that is none is a `SyntaxError`; a face of a rule reads what the rule wrote (`WebFonts.faces`, `FontFaceRule.written`).
So **anything new a `FontFace` attribute takes joins `FONT_FACE_ATTRIBUTES` and the descriptor's grammar**, or the page reads back what it set, as it did a `'wght' 850` in single quotes.

**A document's fonts are registered under names nothing else has.**
`@font-face` faces go through `onResource` as `kind: 'font'` and into
react-x11's font manager with `loadFont` — the application's manager, so
`fonts.ts` registers each family as `html webfont <letters>`, keyed by its
files, weights and range, and rewrites the cascade's `font-family` lists to
it. A page's `Inter` must not change what `Inter` means to the window around
it, and two sites' `Icons` are two fonts. A face loads when a computed style
wants it and the document has a character in its `unicode-range`, and its
family is out of the list until then: the list changing is what tells every
cache keyed by a family string — the text layouts', the metrics', ntk's —
to set the text again. **No name a document declares reaches a text engine
as written**, whether or not a face of it ever loads (CSS Fonts 4, 5.2): an
engine answers a family nobody has with its nearest guess, and fontconfig's
for next/font's `"GeistSans Fallback"` — `src: local("Arial")`, a rule that
was dropped for having no `url()` — was Gill Sans Ultra Bold. A `local()`
is a source like any other, and comes to an alias: the system's family goes
into the list where the document's was, found by asking for a match and
believing it only when the face that comes back carries the name
(`localFamily`), since a font manager has no lookup to ask.

**A page reads the list it wrote, and none of those names.** Three things
are kept of a `font-family`, for three readers: `fontFamily` is what the
engine is handed, with the private names in it and what has not loaded left
out; `familyWritten` is what that is made from, which has lost its quotes
and goes on to the document's family where the sheet stopped, so `'monospace'`
is the generic and `Inter` reads `Inter, sans-serif`; and `fontFamilyText` is
the declaration's value as it stood, which `computed.ts` serializes at a
read, as it does `background-image`'s. It answers what Chrome does, whichever
face has arrived. Two answers are the host's rather than a sheet's: where no
sheet named a family it is the host's, which stands where a browser answers
its standard font, and the host's code face is `monospace`, the generic the
UA sheet names it for. And one is not Chrome's: on a Mac Chrome answers
`"system-ui"` for `BlinkMacSystemFont`, and a page reads what it wrote, as on
WebKit. **Anything new that sets `fontFamily` sets `fontFamilyText` too**, or
a page reads the list before it.

**A family's name is read in one place** (`readFamilyName`, `css/parse.ts`),
whoever asks: a `font-family`, a `font`, a drawing's, a `@font-face`'s and
`getComputedStyle`. What it takes and refuses is Chrome's, read back from that
browser (`font-family takes what Chrome takes`), and its escapes are read, so a
name is one string wherever two are compared: `Foo\ Bar` in a list finds the
face `@font-face` calls `"Foo Bar"`, and the text engine never sees a
backslash. Three things are load-bearing. **A list has no name with a comma in
it**: every reader splits a list at its commas, the engines too, so
`joinFamilies` leaves out `'Courier New, Arial'` and the list goes on to the
next name, as Chrome's does. **Anything that splits or trims a value holds an
escape's character**, as `splitCommas`, `splitValue` and `trimValue` do:
`Foo\, Bar` is one name and `Foo\ ` ends in a space. And **`unescapeValue` keeps
an escape that starts an identifier as no character could**, so `\31 996` is
still a name when it gets here; written out it is a number.

**What `el.style` keeps of a font is `font-specified.ts`'s, and the cascade
reads the shorthand on its own** (`fontSpecified`, `fontLonghands`,
`collapseFonts`). A page reads each longhand in its canonical form, `font`
and `font-variant` as their longhands composed back, '' where a longhand says
what the shorthand cannot, and `font-stretch` as the `font-width` it is an
alias of (`FONT_LEGACY_NAMES`, through `blockName` in the host). A system
font sets every longhand to a marker that reads back as ''. The cascade's
`readFontShorthand` is lenient and is no reader of this grammar, so
**anything new `font` takes is read in both**, or a page reads back a value
the text is not set in. A family is written unquoted where its words read
back as it (`familyNameText`), which `getComputedStyle` reads too.

**A `@font-face`'s descriptors are read by their own grammar, and no
property's** (`css/font-face-descriptors.ts`, CSS Fonts 4, 4).
A rule's `style` reads, sets and serializes them through it (`faceDeclarations` in `scripts/host.ts`), what is none of it dropped, as a declaration is.
`declarationsIn` holds a declaration to its property, which refused `font-weight: auto` and every range, and kept `src: local(A) dummy()`.
`FontFace`'s `style`, `weight` and `stretch` write what the rule wrote (`FontFaceRule.written`), a range in the order written, where what matching reads is in order and an oblique an italic.
`unicode-range` is read over the tokens a tokenizer makes of it (`urangesOf`, CSS Syntax 3, 7.1), never over its text: `u+0a` is an identifier and a dimension, `u+1e-20` a number in scientific notation, and a comment may stand between any two.
The cascade loads faces by `parseFontFace`, which takes more than the grammar does.
So **anything new a face is matched or loaded by is read in `parseFontFace`, and anything new a page reads of a rule goes through the grammar**, or the two come apart in what a page is told.
`@font-feature-values` is the same pair: the cascade sets text by `parseFeatureValues`, and `CSSFontFeatureValuesRule` reads, serializes and writes the rule by `css/feature-values-rule.ts`, which merges a type's blocks, a name keeping its first place and its last value, and writes the types in the CSSOM's order after `font-display`.
A map's `set`, `delete` and `clear` write the rule again in its sheet (`replaceRule`), so the cascade reads what a page set.

**`font` reads what the shorthand can say, and nothing where it cannot.**
`fontText` (`computed.ts`) writes it from what `font-family` and `font-size`
answer, and reads `''` where a longhand holds a value it has no way to say, as
all three engines do: a width that is no keyword, capitals other than
`small-caps`, and anything but the initial value of what it only sets back.
Longhands no text is set by here are held for that alone, a bit each of
`fontUnsaid` (`UNSAID_FONT`), since `font` sets them back as it does the rest.
What each computes to is beside the bit, by its name (`fontUnsaidText`,
`unsaidText`), which `getComputedStyle` reads: a calculation the number it
comes to, a list of variations a tag each, sorted, as all three engines write
it. **A bit and its text change together** (`withUnsaid`), in the longhand's
case, in `font-variant`'s, in `font`'s and in an `inherit`, or a page reads a
value the bit says is not there. **Anything new that holds a longhand of `font` is set back by
`applyFontShorthand`, inherits by `INHERIT_TARGETS.font` or `UNSAID_BITS`, and
is asked in `fontText`**, or a page reads a font it did not set, and hands a
canvas none. `font` is no item of a computed style's list, which is of
longhands, so a page that copies a style item by item, as html2canvas does,
does not set it over them, or take them off with the `''` it reads.

**A computed style's shorthands are composed as they are read**
(`SHORTHANDS`, `COMPOSED`, `computed.ts`). `getComputedStyle` is read tens of
thousands of times a load on some sites, and a hundred more names in every
record were 60% more for a page that wants `display`, most of it in the JSON
and the facade's maps. So a record holds the longhands, and inherits each
shorthand as a getter: a read by name finds it, and `Object.keys` and
`JSON.stringify` do not, which is what the bridge sends. A page's first read of
a shorthand asks the host for all of them (`computed`'s `d`), kept until the
next `take`. `font` and `overflow` stay in the record, read as they are on the
way to a text measure and up a tree for what scrolls. Three things are
load-bearing. **A shorthand reads its longhands as `cssomAt` resolved them**,
where it has them, so a used margin stays used and `comesFromBox` holds: **one
that reads a box joins `FROM_A_BOX`**, or it reads what the text still to be
set again left it. **A record is read by name**: `{ ...record }` and
`Object.hasOwn` see longhands alone. And **anything new that makes a list item
of a name a browser does not list keeps it out of `take`'s `names`**: a page
that copies a style item by item sets every item it finds. `SHORTHAND_ROWS` in
`test/html/values.test.ts` is Chrome's answers, so a row is changed by asking
Chrome again.

**A face is asked for an instance before it is registered.** ntk sets a
variable face at the weight and the size a style asks for by cutting an
instance out of it inside `match`, and fontkit cut none out of a WOFF or a
WOFF2: the throw came out of the first layout in the family, and
nextjs.org's blog, in Geist, was left blank. `refusal` (`fonts.ts`) asks the
opened face for the instance a layout would, at the far end of `wght` and
`opsz`, and a face that throws is a source that did not load — the next is
tried, and the family stays out of the list. Before registering, not after:
nothing is ever unregistered, and a refused face left under its group's
name is matched by weight ahead of a sibling that loaded later. And only an
engine whose own faces have `variation` is asked, since the face core opens
on Cocoa is fontkit's and CoreText draws the axis itself. The fix proper is
fontkit's (windowkit/fontkit#1), and the check asks rather than knows, so
it passes the day the engine can.

**A WOFF2 is offered as the font inside it, and refused where it breaks
the format's rules.** The web serves a font as WOFF2 and as little else,
and CoreText reads no such container: core's `loadFont` throws for one on
macOS, so a page's fonts were never set there. `src/html/woff2.ts` rebuilds
the sfnt — the tables out of their Brotli stream, through node's `zlib`
reached the way `src/embed/host.ts` reaches `child_process`, and `glyf`,
`loca` and `hmtx` put back from the form the format stores them in — and
`_register` offers that, and the file as served only where no sfnt can be
rebuilt (a collection, a runtime with no Brotli). Nothing asks which engine
it is, which is why the same path hands an ntk whose fontkit cuts no
instance out of a WOFF2 the TrueType it can cut, and Geist is set on X11
too. The decoder is held to the TrueType each of KaTeX's WOFF2s ships
beside, glyph by glyph, and to a fixture with the two transforms theirs do
not use. It is rebuilt first, and not only after a refusal, because the
rebuild is what checks the file (`readWoff2`): a browser refuses a WOFF2
that breaks the format's conformance requirements, fontkit reads it, and
WPT's `css/WOFF2/` has 22 such files. **Anything new the decoder finds wrong
with a file throws**, and anything it only cannot rebuild returns null, or
a page's font is refused for a reason no browser has.

How it was found is the part to keep. The report was a regression: "set in
Geist before #465, in Arial after". It had never been Geist. The list
before was `"GeistSans Fallback"`, a name nobody has, and CoreText's guess
at one is San Francisco — close enough to Geist that a glance, and a link
2px narrower than Chrome's, passed for it. **When a report says what the
text was set in before, ask the engine which face it matched**
(`app.fonts.match(list).postscriptName`), at both commits, before reading
either diff.

**The weight and width axes are the document's to set.** A style's weight
is a place on a variable face's `wght` axis, and its `font-stretch` one on
its `wdth` axis, each clamped to the range its `@font-face` declares (CSS
Fonts 4, 7.2), and an engine knows the file, not the rule: ntk moves the
weight axis to the style's weight whatever was declared, CoreText, for a
face core registered, does not move it — every heading set in Geist was its
regular on macOS — and neither knows a width at all. **A single weight is
a range of one**: Gmail declares Google Sans at 400, 500 and 700, each the
same variable file, and on macOS its bold was the file's regular. The one
weight left to the engine is a bold asked of a face declared lighter than
600 (`emboldened`), which a browser draws by emboldening the outlines; no
engine here does, and ntk's axis at the style's weight is the nearest
there is. `WebFonts.setting`
says the values and `layout/axes.ts` hands them on as the run's
`variations`, under the layout cache, so nothing a layout is found by
changes. Four things there are load-bearing: only a run whose list
**leads** with a variable face of the document's is touched, because an
axis value set on a run in another family lands on the system's own
variable font (San Francisco takes `wght` and would be set at this
document's rule); the run is handed on as a copy, since it is the caller's;
a value is one shared object, since ntk tells two runs' `variations` apart
by identity and would split a paragraph at one weight into a run a word;
and the width reaches that layer as the run's `stretch`, a field of
`DocumentRun` that no engine reads, so it is in `RUN_FIELDS` — two runs that
differ only in it are two layouts. CSS matches a family's faces by width
before slant and weight (5.2), and the font manager picks by weight and
slant alone, so faces of several widths in one family are registered a name
per width, and the same layer hands a run the list with its width's name
first. The slant is the same story: to an engine a face is upright or
slanted, and CSS tells an italic face from an oblique one, trying an
oblique face for an italic only where `font-synthesis-style` is not
`oblique-only` (`slantDistance`, `slantOf`). So a family with an oblique face
is registered a name per width and slant, and a run whose slant its `style`
cannot say carries it as `slant`, in `RUN_FIELDS` as `stretch` is. **Anything
that matches a face of the document's asks `bestFace` with a `Slant`**, or an
italic under `oblique-only` is set in the oblique face, and an oblique in the
italic one.
Among oblique faces the angle decides, an upright face being one of 0deg, so an oblique falls back through the smaller angles to the upright before an italic, and an upright to the obliques before an italic (csswg-drafts#9389).
So **anything that matches a face hands `bestFace` the angle too**, as `setting`, `note` and `arrivals` do, or the face a style is set in is not the one that was loaded for it; and an upright that fell to an oblique face sets its `slnt` at the angle of its rule nearest 0deg (`slantAxes`).
A page's `font-variation-settings` is the run's own `variations` from the start (`runFor`), in any family, since it is what the page asked of whatever font sets the text, and one object a value (`variationSettingsOf`).
Where a face of the document's has a point of its own, the page's axes go over it (`overSetting`), as CSS Fonts 4, 7.7 applies them last, and the pair is one object too.
So **anything new that sets a run's `variations` keeps it an object a value**, as both of these do, or a paragraph is set a run a word.

**A face's rule sets its size and its lines, in the same layer.**
`size-adjust` scales the run's size there, and `layout/axes.ts` answers
`match` with a face whose metrics are the rule's — its own at the scaled
size, or the overrides' — so every line height, strut and `ex` the layout
asks for is the rule's without a caller knowing. Text in one face whose
lines are overridden is laid out with the engine's multiplier made the
engine's and its lines' ascent and descent the rule's (`linedLayout`),
since `lineHeightMultiplier` worked it out against the overridden face and
`lineAscent` stands text on its line by the engine's lines. A `local()`
face is the system's name, which any list may name, so `map` puts the
group's private name after the alias and `setting` takes it out: **the
marker is never first in a list**, since a name nobody has, first, is
answered with a guess (see `local()` above), and it reaches a widget's
`fontFamily` as written.
And a rule's `font-feature-settings` is the face's features (`FontFaceRule.features`, `FaceSetting.features`), handed over in the same layer with the run's own over them (`overFeatures`), since what the text's style asks for wins (CSS Fonts 4, 7.2).
The pair is one object, as the engine tells runs apart by theirs: **anything new that sets a run's `features` below the cache keeps them an object a value.**
Letters spaced apart take no optional ligature, which comes between the two (CSS Fonts 4, 6.12: default, `@font-face`, `font-variant`, letter spacing, `font-feature-settings`).
ntk turns `liga`, `clig`, `dlig` and `hlig` off under whatever features it is handed, so what it is handed says so: `featuresOf` writes 0 for each `font-variant-ligatures` turned on, and `unligated` for each a face's rule did, and only the style's `font-feature-settings` puts one back.
**Anything new that hands a letter-spaced run features asks `OPTIONAL_LIGATURES` first.**

**An element's `font-size-adjust` sets its text at a size of its own, and
nothing an `em` reads** (CSS Fonts 5, 2.5; `ComputedStyle.textSize`).
The cascade works it out as a style is finished (`_settleAdjust`): the first available font's metric over `font-size`, against the aspect the property says, a `from-font` made the number it is so that a child inherits it.
`ex`, `ch`, `cap` and `ic` are scaled by the same factor (`_adjustFactor`), and an `em`, a number's line height and `fontSize` itself are not, as all three engines have it.
So **anything new that makes a run of the document's text from a style takes `textSize`, never `fontSize`** — `runFor`, `fontOf`, a paragraph's base, a marker's face — or that text is set at the size the page asked to be adjusted.
A style that is no cascade's copies it with the rest (`inherit`, `zoomedBy`), and a restyle in place that moves it lays the text out again (`FONT_FIELDS`).
And the value holds every face the text is set in, not the first alone, as all three engines have it: a run carries the metric (`DocumentRun.adjustBy`), and below the layout cache `adjustedByFace` cuts it where a later family of the list draws a character, the first whose file has it, and sets that piece at the size that makes its face's metric the first available font's at `textSize`.
A face is measured as `match` measures one, its rule's `size-adjust` in it, so the descriptor is undone where the property is said (CSS Fonts 5, 4.11).
So **anything new that makes a run of the document's text outside `runFor` carries `adjustBy` too**, or its fallback characters come out at the first face's aspect.
A run is shaped in an OpenType language system too (`DocumentRun.language`, CSS Fonts 4, 6.13): the one `font-language-override` names, else that of the element's language (`openTypeLanguage`, HarfBuzz's table, which a canvas's text asks as well), and ntk hands it to fontkit, whose `locl` forms go by it: Turkish keeps its dotted i out of an `fi` ligature.
A `lang` changed builds the boxes (`STYLE_ONLY_ATTRIBUTE` leaves it out), so a run is made again in its new language; **anything new that makes a run outside `runFor` carries `language` as well.**

**Whether a face has a feature is what its file lists, not what the engine set** (`hasSmallCaps`, `gsubLists`).
Blink and Gecko make small capitals up only for a primary font whose GSUB has no `smcp`, whatever it substitutes for a letter, and `font-synthesis-small-caps: none` makes none at all.
Asked of the engine's result, a face whose small capitals are as wide as its lower case, one whose `smcp` maps no lower-case letter, and one whose `smcp` fontkit does not apply (Exo's) each had them made up over its own.
So **anything new that decides from a feature whether to synthesize asks the primary face's file first**, and the engine's widths only where it hands over no file, as CoreText and DirectWrite hand over none.

**A probe of an unbounded width places nothing at infinity.** A
shrink-to-fit probe lays a subtree out in infinite room, where sharing room
out — auto margins, a table's columns — comes to `Infinity`; the pass after
moved the box from there by a finite amount, `NaN`, and one `NaN` in the ink
bounds culls every ancestor from paint. Wikipedia's navboxes in a flex item
did it, and its whole article drew nothing. `placeBlock` shares no infinite
slack and `moveTo` refuses a non-finite destination. The same pass found
that `translate` moves an inline box's `x`/`y`, which are never laid out,
with the rest — they add up across passes — so nothing may read an inline
box's rect: `computePaintBounds` read it as the box's reach and measured a
card grid three times its height. A sticky inline box is the one exception,
and only because its place is set from its lines at every layout
(`setStickyRect`): read before it was, it stood at the page's corner, and
where the box stuck turned on how many layouts had run. **Its `width` and
`height` stay 0**, its size kept beside it (`STICKY_SIZES`): a box of any
size paints as a rectangle, and one was filled over its own text, which no
comparison of two paints or of the boxes showed. A test of what is drawn
holds it to the same text unpositioned.

**A level of nesting costs every frame on the way down, and an interpreted
frame is whole.** A table in a cell is measured and laid out from inside
its table's layout, and a box is painted from inside its parent's paint,
so a document nested deep holds every level's frames at once — and V8's
interpreter, which runs code until it is hot, gives a function a frame
with a register for every local it has, whichever branch it is in.
No one change did it: as table fixes added locals to `layoutTable`, its
frame grew to a kilobyte, and a level of nested tables to 4 KB, until 254
of them ran out of the 984 KB V8 gives the main thread and the document
came out blank. So a function that recurses into what it holds is its
phases and the few values passed between them, with the arithmetic before
and after the recursion in functions of its own (`layoutTable`, its frame
a sixth of what it was). And `MAX_DEPTH` in the box builder bounds boxes, not
elements: the anonymous boxes the fix-up will add count as they are built
(`wrappersAround`), since painting a box takes some 800 bytes of stack
whoever made it.

Measure it under a test runner. On macOS, importing `react-x11` outside
one relaunches the process onto a worker with a 4 MB stack (core's
`src/cocoa/relaunch.js`), so a probe script has four times the room the
suite has; `NODE_ENV=test` keeps it on the main thread, as Linux, CI and
an X11 app are. A binary search over `--stack-size` says what a document
needs, and `node --print-bytecode --print-bytecode-filter=<name>` a
function's frame.

**A context lent to code that is not ours comes back as it was lent.** The
window's 2D context outlives the frame: core keeps one per window, and a
save a paint leaves open keeps its clip and its transform on it for every
frame after. ntk's `SvgView` saves as it draws and restores in no
`finally`, so a drawing it throws on halfway — nextjs.org's icons,
`fill="var(--accents-3)"` — left its saves open, `SvgDrawing.draw`'s one
restore took the last of them for its own, and the clip to a sixteen-pixel
icon stayed on the window. Everything painted after it, and every frame
after that, drew nothing, with no error anywhere: no X request failed, and
the document was laid out and painted as it should have been. `lend`
(`svg.ts`) hands the drawing the same context through a proxy that counts
its saves, restores what it left open, and makes none of the restores it
makes past its own. **Anything else that hands the context to code that
may throw — a callback, a library's painter — lends it the same way.**
The proxy keeps the alpha it was lent at as well: `SvgView` sets
`globalAlpha` to each mark's own, from 1 at its root, so where an element
is faded a thing at a time rather than as a group on a surface — macOS —
a drawing came out whole. reactmelbourne.com's grain, a full-window rect at
`opacity: .025`, drew the window black there and nothing on X11, where a
group took the fade. Every alpha the drawing sets is a fraction of the one
it was lent at, and what it reads back is what it set.

**`:active` is the pointer's state as `:hover` is** (`setActive`,
`HOVER_STATE`): what a press of any button, or Space held on a button or a
box, is activating, every element around it in the flat tree, and a label's
control with what is around that. **The press's target is found once**, before
`:active` moves, since a rule may hide what it went down on
(`#wrapper:active { display: none }`), and the page hears the press there all
the same. The menu a secondary press opens takes the pointer and its release,
so the press is let go as it opens (`menuTakes`): `:active` goes and the page's
pointer is cancelled, or the page holds a button nobody holds. Its compounds are found, and reach, as `:hover`'s
do, and its rules are in the pointer's index, so a press restyles in place
what the chain's change reaches and a hover that presses nothing restyles
nothing for it. **Anything that hands the cascade the pointer's state builds
it with `_pointerState`**, which carries the active chain: one written with
an empty set of its own takes `:active` off at the next hover. A page's
query asks the handle (`isActive`, `isHovered`), since the query adapter is
the host's: css-select answers `:hover` false where its adapter has no
`isHovered`, and `isHovered` looks for what is drawn under the pointer where
no rule tests it, since no chain is kept for the cascade there. **The chains
of `:hover`, `:active` and `:focus-within` stop at an element in the top
layer** (`userActionParentOf`), as Chrome and WebKit stop them: anything new
that builds one walks up through it, and a page's query works its answer
out as it is asked, since an element goes into the top layer under a still
pointer.

**A pointer move costs what it changed, and a scroll costs no hover at
all.** Three things, and each is a rule for whatever is added to the
cascade or the box tree next. A hover is restyled where it happened
(`HtmlViewNode._hoverInPlace`): the boxes keep their identity and take new
styles, so **a cache keyed on a `Box` that holds something a style decides
goes stale under it** — `DECORATED` in `paint.ts` did — and **a box whose
style is derived from an element's has to be derivable again**, which is
why the tree keeps its anonymous-style function and a pseudo-element's box
its `pseudo`. Where a hover has to build the boxes again, the build is
handed the elements the move reached and keeps every other element's style
(`Cascade.beginSharing(kept)`), since matching is most of a build:
**anything new that makes a computed style depend on more than the cascade,
the DOM and the pointer has to clear `_restyleOnly`**, as the viewport
units and a face's arrival do. And core's hover-follows-content
(react-x11#793) arrives as a move to the point the pointer is already at,
every frame of a scroll: the document holds it until the content has been
still a tenth of a second (`hoverClock`), because a page whose hover
rebuilt scrolled at 4 frames a second under a parked pointer. That is a
hold and not a throttle on purpose, and it is the document's and not
core's: a `:hover` on a node is a flag, and only a drawn element knows what
answering costs it. What a page's script puts under a still pointer is
hovered after the paint that draws it, once nothing has scrolled for
`UNDER_REST_MS` (`ScriptRunner._askUnder`, `DomHost.askUnder`), whether or
not the page listens for pointer events, as a browser's fake move follows
a layout: a move to the point the pointer is at is no motion to the X
server, and nothing else asks. A move over what the document draws moves
`:hover` in `<Html>`'s capture phase, before the page hears it
(`pointerMoved`), and its default action finds it done: a browser's hover
state is new by the time it dispatches `mouseover`, and a page's listener
read the style of before. `pointerCompounds` is where a selector is read for what
a hover in it can reach; Tailwind 4 writes `:hover` inside `:is()` and
`:where()` as a matter of course, so "nested" there means a function it
cannot read a selector list in, and nothing more. A compound that leads
below to a subject (`PointerCompounds.below`) reaches the elements in it
the subject names, not all that is in it: Bootstrap's `:hover >
.anchor-link` names every element the pointer crosses, and reached the
whole page. The subject is read without its functional pseudo-classes
(`subjectOf`), each of which only narrows what the rest of it names, so
Angular's `*:hover > kbd:not(:has(kbd))` reaches keys and not all of every
hovered element. A compound that is its selector's subject, at its top,
reaches its element alone (`HOVER_SELF`, `PointerCompounds.subjects`), and
the restyle follows down from it only where a style comes out other than it
was (`StateReach.follows`, `_restyleInPlace`'s `from`): a webmail page's
banner, `:hover` a background, holds a hidden strip of ten thousand
elements, past what a hover restyles in place, and each move across it
built them all. A compound a sibling combinator follows reaches, of what
comes after its element, what its rule's subject names there and in it
(`PointerCompounds.later`, `Cascade.hoverLater`), and in its own element
only what its other rules restyle there (`later`'s `own`): another
webmail page styles `:hover ~ .tag`, whose compound every element is,
and each row the pointer crossed restyled and built every row after it,
while the pointer coming in from outside reached all of the page from its
root. **A touch that reaches less than an element's subtree says
how the restyle reaches what inherits from it**, or what it hands down is
left as it was. **Anything that draws an element some other box's way has to
bring that box into the reach** — a shape in an inline `<svg>` brings the
drawing (`_stateReach`'s `subject`), since only an `<svg>` in the reach
has its shapes asked for again. And a rule at a shadow tree's edge is in
no index a restyle in place asks, so a move that flips a host, an element
in a tree or a slotted one (`HOVER_EDGE`, `StateRules.edge`) styles again
every element it reaches, the subtree and later siblings the reach already
holds, as the build would (`_restyleHover`); only one where an edge rule
styles a pseudo-element (`pseudoAtEdges`) builds the boxes. MDN's custom
elements built them at every other move of the pointer.

**What an element is, the parser says, and nothing else can** (`namespaceIn`,
`isForeign`). HTML's parser makes a `<link>` or a `<base>` in a drawing an SVG
element, and in a `<math>` a MathML one: no sheet and no base, and all three
engines keep it so wherever a script moves or copies it. One a script makes
with `createElement` and puts in the same `<g>` is a sheet. So no walk of the
tree can say, and neither could the element: the parser's and a script's
carried nothing, and a host's `createElement` is the same. The parser now writes
`Element.namespace` on the names in `MARKED`, which is what `createElementNS`
wrote already and what `cloneNode` keeps, and what reads those names asks
`isForeign`, one property an element: the scan, `changesCascade`,
`cascadeHeld`, the `sheets` and `title` ops, a frame, a window's names, a form's
controls and the two `<base target>` readers. Chromium's Network panel asks for
a `<link>` in a drawing all the same: that is its preload scanner, which goes
with `doHtmlPreloadScanning=false`, and nothing comes of it. Seven things are
load-bearing.

- **Only what `MARKED` names says.** All else in a drawing is told by its name,
  as it was. Marking everything is no small change: `wrap` picks another class,
  and `sheet` is on the facade's `HTMLStyleElement` alone. **Anything new that
  reads an HTML element by a name a drawing can hold asks `isForeign`, and the
  parser marks the name.** An `<img>` and an `<embed>` need no mark, since they
  end the drawing. What is left reads an element as HTML's where no engine does:
  a form owns a `<button>`, a `<select>` or a `<textarea>` in a drawing, an
  `<iframe>` there loads, `:disabled` and `:checked` match an `<input>` there and
  a `<label>` finds one, and `<math><input>` draws a widget where all three
  draw nothing. `<math><style>` stays `display: none`: Chromium and WebKit draw
  nothing of it, and Firefox its text.
- **SVG has a `<style>` and a `<script>` of its own, so those are not foreign**
  (`isStyleOrScript`). The parser marks them in MathML alone: one in a drawing
  says nothing, is a sheet or runs, and is an `HTMLStyleElement` to a page. So
  `document.scripts` lists a drawing's, which no engine does. Its source is its
  `href`, as all three read it, and never its `src`: **anything that asks where a
  script's source is asks `scriptUrlOf`**, never `attribs.src`, since it
  goes by where the element stands (`namespaceOf`). A `<style>` or a `<script>` is asked
  `isStyleOrScript` and never `isForeign`, or a sheet a script makes with
  `createElementNS` is none.
- **A title is the first of HTML's, wherever it stands**, and a drawing's only
  where the drawing is the document's element (`titleOf`, HTML 3.1.3): the
  `title` op and `setTitle` go through it, and a setter writes a drawing's own.
- **`namespaceIn` goes by HTML's integration points, not by htmlparser2's
  `foreignContext`**, which has one list for both languages and takes any
  `annotation-xml`: `<math><title>` and `<svg><mi>` are no points, and an
  `annotation-xml` is one only with an HTML `encoding`, in any case. And an
  `<svg>` or a `<math>` starts its language only outside the other's
  (`rootNamespace`): `<math><svg><script>` runs in no engine, and `<svg><math>`
  is the same way round. An `<annotation-xml>` takes an `<svg>` as one.
- **The tree breaks out as HTML's does** (`BREAKS_OUT`, `_breakOut`), or a mark
  would turn `<svg><p></p><link>`, a sheet in every engine, into none. The list
  is the engines', and `<table>` is on it. What only attributes can say is
  known at the end of a tag (`_tag`): a `<font>` with a `color`, a `face` or
  a `size` ends the drawing, and an `<annotation-xml>` with an HTML `encoding`
  is a point.
- **In foreign content the parser goes by an element's language, where
  htmlparser2 goes by its name** (`_foreign`, `frameOf`, `_closedBy`). A foreign
  tag is opened by no insertion mode, which would close a `<td>` with a `<td>` and
  take a `<math>` in a drawing for MathML, and with a frame of `foreignContext`
  in that element's language. An end tag from a foreign element closes the nearest
  of its name back to the first HTML element, and from there it is HTML's: it
  closes HTML elements alone, and stops at what HTML's scopes stop at, a point
  of the element's own language or any `<annotation-xml>`. A table's own end tags
  do not stop there, since their scope has no such stop, which a reading of "in
  scope" gets wrong and the engines do not. So **anything new that opens a
  foreign element goes through `_foreign`**, since `popElement` takes a frame
  off by the name alone (`FRAMED`), and what decides a frame is `frameOf`, which
  `_reframe` asks again where the stack is taken apart. Every chain to
  depth 5 of foreign and HTML elements, with each end tag after it, is read as
  the engines read it (788,922 documents). A generator for this holds HTML well
  nested, or HTML's rules drown what foreign content's do. Left, and nobody
  writes it: an `<mglyph>` under a point holds what it holds as HTML (its `/>`
  does end it), and at the top of a fragment what breaks out leaves the tokenizer
  in HTML until the next tag's name is read, so a `<title>` there is RCDATA.
- **A fragment is read in its context** (`parseFragment`'s `context`, `readIn`,
  `_parseIn`). Read as HTML, `svg.innerHTML = '<path/><path/>'` nested the second
  path in the first, and a `clipPath` lost its capital. **Anything new that
  parses markup for an element hands the element over.** What breaks out of the
  context is HTML's until it closes, and the context is there again after it.

**HTML's tree is built mode by mode, as the spec builds it** (`DocumentParser`:
`_htmlStart`, `_htmlEnd`, `_characters`, `_inBody`, `_inTable`, `_adoption`,
`_reconstruct`, `_fosterPlace`, `_resetMode`). It keeps htmlparser2's tokenizer
and nothing of its tree construction: the insertion modes, the list of active
formatting elements and the adoption agency, foster parenting, a template's
modes, framesets, and the quirks mode `<p><table>` asks about. Every chain of
tags to depth 5 from three vocabularies, formatting and blocks (813,616),
tables (579,195, and 111,151 in quirks mode) and a document's own tags
(1,118,481), is read as all three engines read it where they agree, through
`DOMParser`. Eight things are load-bearing.

- **A start tag is acted on once its attributes are read** (`_tag`): an `<input
type=hidden>` in a table, a `<font color>` in a drawing and an
  `<annotation-xml encoding>` turn on them. The tokenizer decides raw text as it
  reads a tag's name, so where the tree builder makes no element of such a tag,
  a `<textarea>` in a frameset, it is told the text is HTML (`NO_SEQUENCE`); and
  there is no "text" mode, so a raw element's end tag closes it in any mode
  (`onclosetag`), and the end of the input does.
- **The two stacks are one, in step**: htmlparser2's names, top first, with its
  frames of the language each holds (`frameOf`), and the handler's nodes, the
  root under all of them, so `openNodes.length - 1 === stack.length`. Nothing
  stands on either for a tag HTML ignores. **Anything new that takes an element
  out of the middle goes through `_dropFromStack`**, which reframes where it has
  to: the adoption agency does, `</form>` (`_leaveOpen`), and head content after
  the head (`_inHeadAfterIt`).
- **Anything new the parser does to the tree is recorded or marks the record
  unknown**, for a stream's chunks and the scripts a parse yields to: what is
  foster parented goes in front of a table (`place`), what the adoption agency
  moves (`moved`), a frameset that takes the body out.
- **A source is a document or a fragment** (`HtmlSource.setDocument`). A page
  whose scripts run is a document, as a frame's, a written one and `DOMParser`'s
  are: an `<html>` with its head and its body from the first token on, so a
  head script finds `document.head`, and in quirks mode where it has no doctype
  or an old one. Any other source is a fragment until a doctype, an `<html>` or a
  `<head>` at its start makes it a document: read as a body's content, the root
  standing in for the body, and a `<body>` written in it takes in what came
  before it (`adopt`). A fragment read as an element's content (`readIn`) is
  none of that. **A source parses with its own scripting** (`setScripting`,
  which reaches the parser before it reads anything): where scripts run, a
  `<noscript>` holds its content as text, which the tokenizer is set to read
  as it reads a `<noembed>`'s (`NOSCRIPT_END`), and where they do not, markup,
  of which a head keeps what is head content. Parsed as markup in a page whose
  scripts run, a `<noscript>` in the head put its tracking pixel in the body.
- **Every document pays for this, so the cost is kept off the path of a page with
  no mistakes.** A start tag "in body" has no rule of its own for asks one `Set`
  (`BODY_RULES`); a formatting element's end tag that closes the current node,
  the last on the list, pops it with no adoption agency, which is all the agency
  would do; `Handler.paragraphs` saves each block a walk of the stack to find no
  `<p>`; and an end tag that closes what is current goes no further than
  `onclosetag`. A 3 MB document of plain HTML parses at master's time (110 ms
  against 114 at best, 121 and 121 at the median, the two alternated in one
  process), and 20,000 unclosed `<span>`s and 4,000 unclosed `<div>`s at it or
  below. **And no walk with nothing foreign open goes past `MAX_DEPTH`**
  (`_walked`), since a page of unclosed elements and a tag for each that closes
  nothing would otherwise cost the square of them.
- **What a test expects of a tree is the engines'**: `documentShape` in
  `test/html/document.test.ts` writes a tree as the engines' `DOMParser` is
  written for the differential, and each row is copied from them. Generate for
  one rule at a time: whole trees from a loose vocabulary drown in what the
  engines split on.
- **The form pointer outlives the stack** (`Handler.form`). A `<form>` closed by
  what held it still turns the next away, and in a table one closes as it opens,
  so the rows are not in it and each control after it has the form through
  `PARSED_FORMS`. `formOwner` and a page's `form` both end there, after what is
  around the control, so **anything new that asks a control's form asks
  `parsedForm` last**.
- **A comment after the body goes in the `<html>`, and after the `<html>` in the
  document** (`_comment`), which is the one thing "after body" and "after after
  body" do differently: anything else after them goes back in the body.

What is left, each against the engines or html5lib's tests: what htmlparser2's
tokenizer reads otherwise than HTML's, the script data escape states above all
(`<script><!--<script></script>`), a doctype's ids written with nothing between
them, a `</b` at the end of the input; processing instructions, which Chrome alone keeps; SVG's and MathML's
attribute names in their case (`viewBox`), which are lower-cased; what a
`<selectedcontent>` copies of its option; a fragment's tokenizer state from its
context, as `innerHTML` on a `<textarea>` reads; and scripts run as the parser
meets them in a frame's document, which is parsed whole before they run.

**A document served as XML is read by XML's rules, and being one is a fact
about the document** (`contentType`, `HtmlSource.setXml`, `XML_DOCUMENTS`,
`xml-prolog.ts`). `xmlTree` is the one XML reader in the package, for a top-level
document, a frame's and `DOMParser`'s alike, and it is in `dom.ts` because a
document with scripts off reads XML too. There is no `<tbody>`, no implied
`<body>` and no `<head>` a document did not write, so what is true of the HTML
parser's trees is not true here. Nine things are load-bearing.

- **`tagOf` answers `''` for an element in no language this draws**, and an
  element's local name, under any prefix, in HTML's, SVG's and MathML's. A
  `<div>` in no namespace is no `<div>`, and nothing that goes by `tagOf` takes it
  for one. So **anything new that asks what an element is asks `tagOf`, not
  `el.name`**, which holds a prefix, and a rule's bucket asks `bucketTag`, since
  a rule for a name reaches an element `tagOf` knows nothing of.
- **What is the root is `isRootElement`, and never a name.** An XML document's
  root is whatever it says, an `<svg>` or a `<feed>`. A check for `html` at the top
  of a tree is a check for that, and it has to ask `isRootElement` or a drawing's
  `rem`, canvas, overflow and stacking are nobody's. It asks `isXmlDocument`
  only where the parent is the document, so it costs a box a string compare.
- **The user agent's rules are for what it knows** (`_matchInto`'s `unknown`). An
  author's `div {}` reaches a `<div>` in no namespace, as in a browser with no
  `@namespace`, and the user agent's does not. A sharing key tells such a name
  from a known one (`\u0002`).
- **A selector's case is the document's.** `Cascade`'s `xml` compiles every
  selector with `xmlMode`, whose `getName` is `localNameOf`, and a page's own
  queries do the same (`XML_QUERY`, kept apart in `_xmlQueries`). Anything new
  that compiles a selector for a document passes it through, or `DIV` is a `<div>`.
- **Read whole, and read again where a script blocks** (`setXml`). What is wrong
  with an XML document decides what it is, and that may be its last byte, so
  nothing of one is read until `partial` is false, which is its default. Where a
  host runs scripts and one blocks the parser, the text is parsed a second time,
  and the parser pauses itself at each script (`XmlHandler.stops`,
  `_readOnXml`), self-closed or not: `<script src="a.js"/>` has no end tag for
  `pieceEnd` to cut at. What it makes is recorded as a stream's chunk is, so
  it restyles what it reaches.
- **A script is `isStyleOrScript`'s and its source `scriptUrlOf`'s.** XHTML's and
  SVG's run, by `src` and by `href` or `xlink:href`. Anything new that hands over a
  script reads those.
- **A document that is not well-formed is one element**, `parserError()`, and runs
  nothing: a script before the mistake does not run either, where a browser has
  run it by then. A page in XML is rare and a half-run one is worse, and it is what
  a frame's already did.
- **`wellFormedSyntax` walks tags, and is the first thing a real document meets.**
  An attribute's value is no name: `ATTRIBUTE` scanned one for `name =`, and a
  CSS 2.1 test's `<meta content="… paragraph = 50px … paragraph = 50px …">` read as
  a repeated attribute, which took the page. Anything new it refuses is tried on
  the CSS 2.1 suite first, since a wrong refusal is an empty document. What
  starts with `<!` is a comment, a CDATA section or the doctype, its internal
  subset and all (`DOCTYPE_DECL`), and anything else is refused: `<!CDATA[`
  passed, which `responseXML` reads now (WPT's
  `xhr/responsexml-non-well-formed`). None of CSS 2.1's 10,501 `.xht` files
  has any other.
- **A drawing at the top is drawn in its window.** `svg:root` fills it, and
  `drawingCut` cuts it to its box, since the overflow went to the viewport
  (`propagateOverflow`). `SvgView` takes the viewport from `naturalWidth`, 300 by
  150 where a root says nothing, and what a clip or a mask draws through is
  cut to that, so `draw` sets it to the box: that is an old bug inline, and passed
  a reftest only while both pages stopped at 150.

**A sheet's prefixes end at its parse, and everything after that reads a name
it knows** (`qualifiedSelector`, in `parse.ts`). css-select refuses a bar in a
type and in an attribute, and every scan of a rule reads the selector as text,
so a rule's selector is written with what its `@namespace`s say the first time
it is final, in `emit`: `svg|rect` is `rect:-rx-ns(2)`, `*|p` is `p`, `|p` is
`p:-rx-ns(0)`, a compound under a default namespace has the mark though it names
no type, and `[svg|a=b]` is `[-rx-2|a=b]`. The number is the namespace's place in
`NAMESPACE_URLS`, since a URL is any text and a selector is scanned for dots and
colons by a dozen readers that know nothing of one. Nothing carries a sheet's
declarations past that point, so a compound `pointerCompounds` or `stableCompound`
cuts out of a rule compiles on its own, and filing is `compoundKey`'s as it was:
the type's bucket for `rect:-rx-ns(2)`, the universal one for `*:-rx-ns(2)`. Eight
things are load-bearing.

- **It runs once, on a rule's final text.** A second pass would give `p`, which
  is what `*|p` came to, the default namespace, so a nested rule's `&` is
  expanded on selectors as written, and `emit` qualifies what comes of that. `walk`
  asks first only so that an undeclared prefix takes what is nested with it.
- **`-rx-ns` is no specificity** (`specificityOf`): anything that adds such a
  pseudo-class says so there, or a type counts as a class.
- **What reads an attribute selector's name goes through `attributeBar`.** A
  namespaced one stays in its brackets so that `stableCompound`, `compoundKey` and
  `scanCompoundChanges` read it as what it is, and only `compileHoisted` turns it
  into a `:-rx-hoisted()`, a test of each attribute by `attributeName`, one at a
  time, with css-select's own operators (`namespacedAttribute`). `compileHoisted`
  is why **anything new that hands css-select a selector goes through it** holds
  for this too.
- **A change is told by the name an attribute is kept under, and a selector by its
  local name**, and neither says the other. So a namespaced test is filed under
  `|name` (`MutationRules.namespacedTests`), and any change of that local name is
  one: an element made up with the attribute, as `_flips` asks, says nothing of
  what is declared around it. `refresh.test.ts`'s namespaced sheet fails without it.
- **An element's namespace is `namespaceOf`, and an attribute's `attributeName`**,
  in `dom.ts`, since the cascade asks both and `scripts/` is a chunk of its own.
  The first is a walk up, which only a sheet with namespaces pays: `-rx-ns` is in
  no selector of any other. `MADE_AS_HTML` is there for it. **What a script can
  say of an attribute reaches the host through `attrSpace`**, or a selector asks
  a tree that keeps a written name and no namespace.
- **A sharing key holds an element's namespace** where it says one, and so does
  what `:nth-of-type()` counts by in an XML document (`expandedNameOf`), so
  `nthKept` turns `:first-of-type` and its kin into the pseudo-classes `placeOf`
  answers. A page's own query cannot use `placeOf`, which goes by `treeGeneration`,
  and a page's script is ahead of that: the docs' "Not here" has what that leaves.
- **A default namespace stops at what the text says it stops at**
  (`qualifiedCompound`'s `resists`): the subject of each entry of an `:is()`, a
  `:where()`, a `:not()` or a `:has()`, where it names no type and no `*`, and not
  `:nth-child(… of S)`, nor a `:host()`'s or a `::slotted()`'s compound. The second
  half is what all three engines do, read off them. `:has()`'s is in no text and
  all three do it. A list is where they part: Chromium and WebKit let only the last
  entry stand clear, and this is Firefox's and the text's. Ask the engines before
  changing any of it (`test/html/namespaces.test.ts`'s tables are their answers).
- **`:host` is no compound a default namespace can reach**, since nothing else
  may stand in one (`hostCompound`).

**`<?xml-stylesheet?>` is a `<link>`** (`instructionSheets`): one element a
processing instruction, in no children and with the document for its parent, so
`compareDocumentPosition` has it before everything, and all that holds a script
for a parser's sheet holds it for this one. `document.styleSheets` lists it.
A page reads it as the instruction's: the instruction's `sheet` is the
`<link>`'s, and that sheet's `ownerNode` the instruction (`instructionSheet`,
`sheetInstruction`). Its `href` is parsed in UTF-8 whatever the document is in
(CSSOM 6.4.2), so it is percent-encoded as UTF-8 as the `<link>` is made
(`utf8Escaped`), which the document's encoding leaves as it is.
An HTML document's is one too, where a script put it before the root, as
Chromium and Firefox apply it: HTML's parser reads `<?…?>` as a comment, so
only a script makes one there, and it holds no script, as a script's `<link>`
holds none (`PARSER_SHEETS` is an XML document's alone). **Anything new that
reads the prolog's instructions reads an HTML document's as well**, and
`holdsFacts` counts one put in or taken out, or the scan never sees it.

**A script asks a drawing where things are, and the attributes answer.**
Nothing here lays out what an `<svg>` holds, so `getBBox`, `getCTM`,
`getScreenCTM`, `getBoundingClientRect` and a shape's lengths are worked out by
`src/html/scripts/svg-geometry.ts` over the DOM, with `SvgMeasure` the only
thing asked of `<Html>`: a run of text, an `<svg>`'s box and whether a style
hides an element. It reads `transform` and never a CSS transform, and each
curve is cut a fixed number of times, so a box is a fraction of a pixel from
the drawing's. mermaid measures every label with `getBBox`. **Anything new a
drawing is asked goes through `svgAnswer`**, whose answer is numbers, as a
bridge's has to be. `SvgView`'s private `_bbox` is not reached for, as nothing
of it is here.

**An SVG element's attributes are objects that reflect them, and nothing
else holds what they say** (`src/html/scripts/svg-dom.ts`, SVG 2, 4).
`rect.x.baseVal`, `g.transform.baseVal`, `svg.viewBox.baseVal` and their kin
read the attribute each time the count `svgEpoch` has moved, which it does
at every op that is not a read, every attribute set among them, and at every
task; and parse it again only where its text changed. A write through one
sets the attribute, so the tree is the only copy. Five things are
load-bearing. **An attribute is read by the name the tree keeps it under**
(`getAttr`): HTML's parser leaves SVG's camel case in lower case, and an
element it nests in a drawing is still SVG's, so `viewBox` is looked for as
written and then as `viewbox`. **A list keeps its items across a change of
its attribute** (`syncList`, 4.5.4): a held item takes the value at its
index and only one past the new end is detached, so an item's getter asks
its list first, and anything new that holds a list's item goes through
`fresh`. **`SVGPoint`, `SVGRect` and `SVGMatrix` are interfaces of their
own**, with `float` numbers a non-finite value is a `TypeError` for, as every
engine ships them and svgwg#706 resolved, and not the geometry interfaces'
other names: `getBBox` answers an `SVGRect` and `getCTM` an `SVGMatrix`.
**Whatever an element interface reflects is in the tables at the end of
`svg-dom.ts`**, a mixin copied onto each interface it is in, and every
member brand-checked and enumerable (`webIdl`). And **SVG's properties are
in no computed style**: `getComputedStyle` asks for them as a group the
first time a page reads one (`computedSvg`, the `svg` group of `computed`),
which `HtmlViewNode.svgComputed` works out from the rules, the `style` and
the presentation attributes up the flat tree, and `el.style` keeps each in
the form `src/html/css/svg-properties.ts` gives it. A property added there is
in both.
What an animation sets of one is gathered as the cascade works the style out
(`SvgStep`, by the style, which is the element's alone): the frames around
its progress as written, which `svgComputed` computes against the parent and
the units as they are then and runs by the property's `kind`
(`animateSvgValue`), so a frame of `inherit` or in `em` follows a change it
reads.
**A property added there says how it runs**, or it goes over at the
half-way point, and anything that reads one of them for a page goes through
`svgComputed`, which brings the element to the time a page sought
(`_styledNow`).

**What is inside an inline `<svg>` has no boxes, and a cascade of its
own.** An `<svg>` is one replaced box, so the builder never reaches a
`<path>` and no `ComputedStyle` is made for one — a style for each would
be a few hundred properties for the dozen a shape has, on a page of
hundreds of icons. What the rules give a drawing's elements is `Cascade.shapeStyles`
(`css/shapes.ts`): the rules that declare one of a shape's properties, in
an index of their own, down to the strings `SvgView` reads from a `style`
attribute, which the drawing's copy of its tree carries (`svg.ts`). It is
asked as a drawing is first painted (`BoxTree.shapeStyler`, as
`::selection`'s style is) and kept by the box — the cache keyed on a `Box`
the paragraph above warns of, so `_hoverInPlace` asks again for each
drawing a move reached: `a:hover svg path` changes no box's style. A
change inside a drawing a page's script tells is the same: the drawing is
drawn again, and a `:has()` that asks what it holds restyles what its
anchors find from the drawing up (`_scopeOf`), as for a change anywhere —
it had been a restyle of everything wherever a sheet had a `:has()`, and
joshwcomeau.com's sparkles, a path at a time, restyled its 6,000 elements
three times a second. A change told outside a drawing reaches what a
rule's subject names in one, `.dark .logo path`, and those shapes are taken
out of what it restyles (`_shapesReached`): a restyle finds no style of
theirs, and a build took each for a seed and built the block around the
drawing. Each drawing they are in, and a root the change reached, asks
again, and is drawn again only for another answer (`_askShapes`): most of
what a subject can reach comes to what it was. **What a drawing names by a
`url(#…)` is drawn by whichever names it** (`NAMED_TAGS`), which no selector
says, so a reach into one asks every drawing. A rule a sheet adds or a
breakpoint turns on is told of by no record, so it reaches a drawing by what
the drawing last read (`Named`): what is at or in what it names (`namersOf`),
and asked after the build, whose cascade and copies are what a kept box is
asked of. `addedReach` and `crossed` ask what is named as a `<use>` copies it
too (`namedBy`, `_reachInCopy`), since `symbol:first-child rect` matches a
copy where it misses the element. **Anything new that brings a rule into
force without styling every element does the same**, or a sprite's icons go
on drawing what the last cascade gave them, while the sprite's block is built
beside them. Two
things keep a page of icons from paying for it, and both are easy to
undo. A rule asked of every `<path>`, or of every element, names the
ancestor it is for by a class or an id, which is looked for once around
the drawing rather than matched from each of its elements
(`ancestorKeys`), and looked for whichever bucket a rule is in: `live`
passes over a rule whose names were not found, and `.scope .st0` gave its
fill to the first `.st0` and no other. And the root's paint is its box's
already, so an icon set's `.icon { fill }` is not matched a second time.
GitHub's repository
page, a hundred drawings and no rule for any shape in them, went from a
tenth of a millisecond a drawing to a few microseconds. A property added to
`shapes.ts` has to be one `SvgView` reads, or a shorthand the cascade
writes out as some (`shapeFont`). **A length `SvgView` reads otherwise
than CSS is worked out in the drawing's copy** (`geometryLength`,
`fontSizeOf`): a percentage, a math function, a length in any unit but
`px` — it read `x2="2.5em"` as 2.5 and a `rem` as 16 — in user units,
which are CSS pixels unzoomed, since a zoom is the scale the drawing is
drawn at; a rule's lengths are read at the drawing's zoom and come to the
same (`DrawingUnits`). **The geometry properties are written as the
attributes they stand for** (`placeBy`): `x`, `width`, `cx`, `r`, `d` and
their kin, each only on the elements `GEOMETRY_OF` names, over the
attribute, which is their presentation hint. A percentage among them is
left for the copy's lengths, so a drawing a rule gives one is copied
with its viewport (`placesByPercent`). A `<foreignObject>`'s place is
its attribute's, since its HTML is laid out from that. **A rule that gives a
drawing nothing but geometry is filed apart** (`_geometry`, made the first
time a drawing asks), and asked only of the elements a geometry property
applies to (`GEOMETRY_TAGS`), matched whole: a framework's `width` and
`height` rules are thousands, and in `_shapes` every element of every
drawing would be asked them and `live` would look for all they name. An SVG _image_ is the same
cascade over a document of its own: `SvgDrawing.drawImage` builds a
`Cascade` over the image's `<style>` sheets alone, one per colour scheme,
tells it the image's `<svg>` is `:root` (the cascade's own `:root` is
`<html>`), and gives the root its `fill`, `stroke` and `color` from
`styleFor`, as an inline root has them from its box. So `svg.ts` imports
the cascade, and the cascade must not import `svg.ts` back — which is why
`svgSizeHint` lives in `cascade.ts`.

**A drawing's elements run their CSS animations on a clock of their own**
(`css/shape-animations.ts`, `ShapeAnimations`). The document's timeline
restyles boxes, and an element in a drawing has none, so an `.fx {
opacity: 0 }` that an animation filling forwards takes to 1 stayed at 0:
sshhole.com's diagrams, built up a group at a time, were empty. So
`shapeStyles` reads the animation lists, `transform`, `transform-origin`
and `transform-box` with the shape properties (`isShapeMotion`, which files
a rule in `_shapes`), samples them where it resolves an element, and writes
a transform into the copy's `transform`, where `SvgView` reads one. Three
things are load-bearing. **The clock outlives a cascade**: it is the
element's (`HtmlViewNode._shapeMotion`), handed to each cascade it makes or
keeps, or every build would start each animation again. **A drawing with
one under way says when it next changes**, and is asked again then
(`_shapeFrame`, through `_askShapes`), which is what repaints it: no frame
of the document's reaches it. And **the root's animations are its box's**,
which the document runs, so the root is never sampled here. Anything new a
drawing's animation sets joins `mix`, or goes from frame to frame half way.
An element no rule reaches is resolved where its `style` says how it moves
(`INLINE_MOTION`), an `animation` among it: **anything new a shape's
`style` can set that `SvgView` does not draw joins `INLINE_MOTION`**, or it
is read only where a rule happens to reach the element too.

**A `transform` attribute is the cascade's where `SvgView` would draw it
otherwise** (`presentedMotion`, `underAttributes`). SvgView reads no
`transform-origin`, and reads the numbers out of a list that is none of
SVG's — `translate(10px 10px)`, `rotate(90 20)` — where the three browsers
drop it. So an element with a `transform-origin` attribute, or a list
`svgTransformCss` refuses, is resolved like one a rule reaches, and so is
one with a `transform` in its `style`; the attribute's list is under every
rule, as a presentation attribute is, and is read in SVG's own grammar,
which has no units. One with a list SvgView reads right and nothing to
place it by is left to SvgView, which keeps a page of icons as cheap as it
was. **Anything new that places a drawing's element by its transform joins
`presentedMotion` and `drawingVars`' check**, or a drawing no rule reaches
draws it at its origin. Its `translate`, `rotate` and `scale` are written
before its `transform` as one list (`staticTransform`), so anything new that
moves a drawing's element without an animation goes through it.
An outermost `<svg>`'s `transform` is no drawing's: it is a presentation
hint for its CSS box's `transform` (`presentationHints`), and the drawing is
handed a root without it (`withoutTransform`), or it is drawn twice over.

**A basic-shape `clip-path` on a drawing's element is a `<clipPath>` of
the copy's** (`drawingClipPath` in the cascade, `clipCopies` in `svg.ts`).
SvgView clips to a `<clipPath>` alone, so the cascade lays the shape down
in the element's reference box with `shapePolygons`, in user units, and the
copy makes a `<clipPath>` of the path under an id no document can name. An
element whose `style` or `clip-path` attribute holds a shape is resolved
whether a rule reaches it or not (`clipsToShape`). A circle's edge in the
harness differs from a filled circle's, since ntk's clip mask is the in-process
server's trapezoids; that is the harness, not this. **A presentation
attribute's bare number is a length** (`svgAttributeLengths`), as Chromium's
SVG attribute mode and Gecko's unitless lengths take one wherever a length
goes: read as CSS, `clip-path="inset(0 50 0 0)"` was no value and clipped
nothing. Anything new that reads a length-taking presentation attribute as a
declaration goes through it, as the `clip-path` attribute and
`SVG_LENGTH_HINTS` do, and never one whose numbers are numbers.

**A colour no context reads is worked out in the drawing's copy**
(`coloursToWorkOut`, `workOutColours`). `SvgView` hands a paint to the context as
it is written, and a context reads what `rgb()`, `hsl()` and a hex say, so
`color()`, `oklch()`, `color-mix()` and `light-dark()` in an attribute or a
`style` painted nothing, where a rule's reach it worked out already
(`css/shapes.ts`). Figma writes each colour twice,
`style="fill:#2E2E2E;fill:color(display-p3 …)"`, so a browser with no P3 keeps
the first: tldraw's logo is a mask of such a drawing and was not there. What
comes to no colour is dropped, as CSS drops it, and the earlier one stands.
**Anything new a drawing can paint with joins `COLOUR_PROPERTIES`**, and the scheme
a `light-dark()` picks by is in `keptAs`, since a raster is kept by what it was
drawn from.

**A CSS mask on a drawing's element is a `<mask>` of the copy's**
(`css/shape-masks.ts`, `maskCopied` in `svg.ts`). `SvgView` masks by a
`<mask>` alone, so the cascade lays the element's mask layers down in its
fill box, stroke box or viewport (`drawingMask`, through the clock's
`referenceBox`), each gradient layer's tiles placed and repeated as a
background's, and the copy makes a `<mask>` of `mask-type: alpha` of
them, a luminance layer's stops made white at their luminance. A single
`url(#id)` layer is the `mask` property itself. Four things are
load-bearing. **A gradient's stops are written as hex**: a stop colour
`SvgView` reads `rgb()` of draws no gradient, and the mask came out whole.
**A fetched image is the document's to draw**: a `<mask>` can hold no image
here, and its size is the store's, not the cascade's, so the copy stands a
`<foreignObject>` for the layer in its `<mask>` (`MASK_IMAGES`) and
`SvgView` hands it to `maskImagePainter`, which lays the tiles down from
the image's own size and asks for an image not in yet (`askImage`, a late
request, or its arrival is told to nobody). Such a drawing keeps no raster
(`shapesMaskImage`): the image lands after the paint that asked for it.
An image that comes to nothing is told as an arrival is (`_fail`'s `told`,
for what a paint asked for), and the copy leaves its layer out
(`MaskImagePainter.failed`), a mask of that one layer being none: every
engine draws the element whole there, and none at all under two such layers.
**The boxes are of the geometry a rule gives** (`placedBox`): a rectangle
`rect { width: 100px }` sizes has no size by its attributes, and its fill
box was the viewport, so every tile was placed in the wrong area. And
**layers are added whatever `mask-composite` says**.

**A `<use>`'s copy is matched in a tree of its own.** A selector sees
nothing above the element the `<use>` names and nothing beside it, and the
copy inherits from the `<use>` (SVG 2, 5.5.3). So one element can have two
styles, where it stands (`ShapeStyles.of`) and in each copy (`used`), and
`copyTree` draws every `<use>` itself once a rule reaches the drawing. The
matchers for a copy are compiled apart, over `_copyAdapter`, with nothing
kept between calls: css-select remembers what it found above an element
for as long as the matcher lives, and above an element is not the same in
a copy. What a copy matched is the same whichever `<use>` makes it, so it
is kept for the build with the document's id index (`ShapeCopies`), and a
page of hundreds of sprite icons matches each symbol once. Blink used to
style a copy as its original where the original stands
(`CorrespondingElement()`), and that is still how it is remembered. Chrome
154 does not: `.sprite .line` misses a sprite's line. Settle a claim like
that with a test page in Chrome, not with the recollection. **A `<use>` in
a `<clipPath>` is not copied**: a copy is a group, and a clipPath takes
nothing from a group (CSS Masking 1, 6.3), so the clip came out empty and
hid what it cut. It stays a use, and an element it names outside the root
is copied into a `<defs>` at the end of the tree (`bring`), since `SvgView`
looks a reference up in the tree it is given. **Nor is one whose copy paints
with `context-fill` or `context-stroke`** (`paintsWithContext`): the
`<use>` is the context element they paint with, and a group is none, so it
stays a use of a copy put in that `<defs>`, under an id with a space in it,
which no `url()` of the document's can name (`CONTEXT_COPY`). **Anything new
that draws a `<use>` as a group asks `paintsWithContext` first.** What the
keywords come to, a marker's and a use's, gradients in the context's space
among them, is `SvgView`'s; `<Html>`'s part is to keep them: `svgPaint`
takes them from a rule, and nothing between the cascade and the copy turns
one into a colour.

**A `url()` into a `data:image/svg+xml` document is one of the copy's own**
(`dataRefs`, `dataElement`): the document is parsed once, the element its
fragment names is brought into the copy's `<defs>` under an id no page
writes (`-rx-data-`), and the reference rewritten to it, since `SvgView`
looks a reference up in the tree it is given alone. A drawing that holds
one is copied (`refersOutside`).

**A `<use>` into a document of its own URL draws what the store has of it**
(`externalHref`, `noteExternalDocument`, `externalSprites` in `paint.ts`): a
paint asks for the URL before the fragment as an image, and once the store
holds its `SvgDrawing` notes it for the drawing's document, which moves
`externalGeneration` and makes every inline drawing new. `copyTree` copies the
element the fragment names, finding what it names by a `url(#…)` or a `<use>`
among that document's ids first (`foreign`), and `drawnFrom` reads it into the
raster's key, refusing a raster while it is not in. Two things are
load-bearing. **Anything new that looks an id up while copying asks `foreign`
first**, or a sprite's gradient is no paint server. And **an `askImage` whose
image landed between the paint and its microtask repaints its box**: another
box's ask answered at once tells only the boxes it knew of, and the second
icon a sprite draws stayed empty.

**A percentage in the copy is of the viewport it is drawn in** (`viewport`
in `copyTree`): `SvgView` reads one in a shape as the number before it, so
the copy works each out, and a nested `<svg>`, and a symbol's or an
`<svg>`'s viewport a `<use>` makes, is the viewport for what it holds while
it is copied (`nestedViewport`). A `<symbol>` has no viewport where it
stands, only where a `<use>` draws it, so its percentages are left as they
are there (`inSymbol`), and a `<use>` of one that holds any is drawn from a
copy at the `<use>` (`holdsPercent`). An `<svg>` a `<use>` sizes is copied
at the `<use>`'s size and without its id (`resizing`), or `SvgView` finds the
copy in place of the original for the next `<use>`. **Anything new that
copies an element with a viewport sets `viewport` for what it holds**, or a
`width="100%"` in it is the outermost drawing's width.

**What a `<foreignObject>` holds is a document of its own, which the
drawing paints.** Its HTML is a `BoxTree` of its own (`ForeignObject`,
`BoxTree.foreign`, by the object): built by a builder of its own inside
the document's build, so it is matched under the document's sharing and
rules, styled through the drawing's elements from the `<svg>`'s box down
(`_foreignObjects`); laid out by `layoutDocument` at the object's size in
device pixels, at the end of the document's layout (`layoutForeign`); and
painted by `paintDocument` from inside `SvgView`, where the drawing
reaches the object in its order, its transforms, opacity, mask and clip
already on the context (`ForeignPainter`, `paintForeign`). Five things are
load-bearing:

- **A page reads an element in an object through its object**
  (`foreignRect`, `drawnWithin`): where it was laid out, from the object's
  corner, through the matrix `svg-geometry.ts` works out for the object.
  So an object of no size is laid out all the same: mermaid and d3 size one
  from what it holds, which read as nothing, so every label came to 0 by 0
  and hid its text. It goes by a walk of the object's tree, since
  `_firstBoxesOf` keeps one tree's index and would be made again at each
  read. `offsetWidth` and its kin are not there yet.
- **`tree.foreign` is absent where the document has none, and every path
  asks it first** — the layout, the paint, the restyle, the scope of a
  change. A document with none takes the paths it took: keep any new
  work for objects behind it.
- **No walk of the document's boxes reaches an object's**, and that is
  the design rather than a gap: what it holds is laid out against the
  object and nothing else (it is the containing block of all of it, fixed
  boxes among them), and it has no place in the document's flow. So
  anything that finds what it acts on from `tree.root` — the hit test,
  the selection, the widgets, the stops, the text — knows nothing of it
  yet, and a change in it, or in the drawing around it, builds the boxes
  (`_scopeOf`, and `_restyleInPlace` refusing): nothing restyles it in
  place. What the document asks of a build for its images and faces is
  handed up (the backgrounds, the generated images, `textStyles`, and an
  `<img>` built before its image arrived as `awaitingKind`, since nothing
  lays an object out again in place), and its text joins the document's
  for the faces it loads (`textOfTree`). **Anything new that a build
  collects for the host joins that list**, or an object never asks for it.
- **An object is painted with options of its own** (`foreignOptions`): the
  images, surfaces and rasters the document paints with, and none of what
  the document keeps by its own boxes — kept surfaces, filters' reads,
  lifted and captured boxes, the drag — nor its selection. **Anything new
  on `PaintOptions` keyed by a box is left out of them**, and anything a
  paint needs from the host goes in. Its tree's palette scheme is the
  object's own, so no opaque canvas is drawn under it (`paintDocument`):
  an object is transparent.
- **Where the matrix to the context is a move and no more, it is painted
  with none** (`setTransform`, the move in its origin), so its text is set
  on the pixel grid and the damage culls it. Otherwise it is drawn through
  the matrix where the context sets text through one or it is paths
  (`scalesText`, `drawnAsPaths`), and on a surface drawn through the
  matrix elsewhere, as `paintRaster` draws a transformed box; on a surface
  too wherever the drawing fades it, as the group it is. A picture of it
  scaled up is soft: laying it out at the drawing's scale would be a zoom
  on the object, which the box tree it is built in does not know yet.
- **The seam is ntk's, upstream, and asked for at run time.** `SvgView`
  hands an object to `draw()`'s `opts.foreignObject(element, ctx, box)`
  where the drawing reaches it — its transforms, clip paths, masks and
  opacity on the context, `box` its rectangle and that opacity — and
  measures it as its rectangle for `objectBoundingBox` units, and holds
  SVG 1.1's `Extensibility` in a `<switch>` where it is handed one
  (sidorares/ntk#549). An ntk from before it ignores the option, so
  whether it draws one is asked of the view itself, by drawing an object
  on a context that draws nothing (`drawsForeignObjects`): where it does
  not, no object is built, laid out or drawn, as before, and a `<switch>`
  draws its fallback. **Nothing here reaches into `SvgView`'s privates**;
  the tests stand in for the hook on an ntk without it
  (`withForeignObjects` in `test/html/harness.ts`, as #972's
  `withFieldSelection` stands in for core's), and that stand-in goes when
  the floor's ntk carries it. A copy of the tree the view is handed
  (`copyTree`) holds none of an object's HTML and maps each copy to its
  element (`FOREIGN_COPIES`), which the hook is handed.

And one finding it made: **a type selector matches no element with a
capital in its name.** The parser keeps SVG's camelCase (`foreignObject`,
`clipPath`, `linearGradient`), css-select lowercases the selector, and
`getName` hands it the name as parsed. So SVG's UA rule for an object,
`overflow: hidden`, is a presentation hint (`presentationHints`), under
its own `overflow` attribute and every rule, where it is in no worse
place. Both a sheet's rule and a page's query fold the name (`typeNameOf`), as
d3 finds an object with `select('foreignObject')`, and the rule index's type
buckets are folded already (`compoundKey`, `bucketTag`).

**An SVG `<image>` is an image of the document's, and is drawn into an
object the copy stands for it** (`IMAGE_STANDS`, `PicturePainter`, SVG 2,
12.3). `SvgView` draws no `<image>`, and none was asked for: every one in a
drawing drew nothing and heard nothing. `imageUrlOf` answers for one, its
`href` or its `xlink:href`, so the scan asks for it (`facts.resources`), a
script's change asks again (`isImage` in the host) and `load` and `error`
are told as an `<img>`'s are: **anything that asks what an image element
shows asks `imageUrlOf`**, never `src`. The copy stands a `<foreignObject>`
with the element's place, transform, clip, mask and opacity
(`imageStand`), and the document draws the picture into it as `SvgView`
hands it over, fitted by the element's `preserveAspectRatio`
(`svgImagePlace`), an SVG picture drawn with that in place of its root's
(`drawImage`'s `fit`). Two things are load-bearing. **An `auto` length is
the picture's**, which only the paint knows: the stand is a user unit there,
to be drawn at all, and `svgImagePlace` sizes it. And **a drawing with an
`<image>` keeps no raster** (`drawnFrom`): the picture lands after the paint
that asked for it. A canvas draws one as it draws an `<img>`, through the
host's `image` op, its taint included (`originClean`, `drawnPixels`,
`patternSource`, `createImageBitmap`): **anything new that takes a canvas's
image source takes `HTMLOrSVGImageElement` whole**, and its address from
`imageAddress`, never `src`.

**A transform is two halves, and inside one every number is the box's
own.** Its translation is layout's — `applyRelativeOffsets` moves the box
and what it holds, so everything that reads a box finds it moved — and what
is left, a turn, a scale or a skew, is paint's: `paintTransformed` draws
the box through `placedMatrix`, about its origin where the translation put
it (`css/transform.ts` has why the two are one matrix). So under a box that
turns, the `x`, `y` and ink bounds of everything it holds are in the
coordinates it was laid out in, and only the box's own `boundsX`… are where
it is drawn. **A rectangle taken out of such a box goes through
`throughTransforms`, and a point taken into one through the inverse**
(`deepestAt`, `nearestText`): without the first, a link hovered in a turned
box was repainted where it was laid out. Once, and from where layout put
it: `collectBands` from the root has every matrix in it already, so **an
element's fragments come from its block's own lines** (`inlineBands`, a
`<br>`'s and a text's as much as an inline box's), or `throughTransforms`
turns them a second time, as it did a `<br>` in every vertical flow. It is
the 1x-display trap with a
matrix for the scale, and has the same answer: a test of a transformed box
that reads geometry back turns the box, and does not only move it. What a
matrix reaches is the context's: ntk draws a glyph as it was shaped, where
the matrix puts it, and says so by having no `scalesText`, and it draws an
image through a picture transform in 16.16 fixed point, in the window's
coordinates — a photograph at a fortieth of its size 2,200 pixels across
threw from the request's encoder, which blanks the document. So there only
a box that is paths and flat colour is drawn through the matrix
(`drawnAsPaths`), and any other on a surface, the surface through the
matrix (`paintRaster`). **Anything new a box can draw that is not a path
goes on `drawnAsPaths`' list**, and the stress that found this is worth
rerunning after: hostile values (`scale(1e30)`, `skewX(90deg)`), and an
image far across a window wider than any test's. **A shadow cast from a
drawing moved clear of the window is moved by `aside`**: a context takes a
shadow's offset and blur in the window's coordinates whatever matrix it
draws through, so a shape moved `dx` aside in the box's own coordinates and
offset back by `dx` in the window's lands `(a − 1)·dx` off — the Zen
Garden's design list, a card hovered to `scale(1.01)`, cast its glow 20px
left of itself on macOS, where every box is drawn through its matrix.
`PaintOptions.matrix` is the matrix the context draws through, and a box
painted on a surface as it was laid out (`onSurface`) has none.

**A transform's percentages and origin are of its reference box**
(`transformFrame`, CSS Transforms 1, 4): a CSS box's content box for
`transform-box: content-box` and `fill-box`, its border box for the rest, and
an SVG element's fill box for `content-box` and stroke box for `border-box`
(`referenceBox` in `css/shape-animations.ts`). So **anything new that resolves a
box's `transform-origin`, or sizes its matrix for a percentage, asks
`transformFrame`** rather than `box.width` and `box.height`, as layout's
translation, `placedMatrix` and the computed `transform` do; a layer is not
offered for such a box (`liftableBox`), whose frames are sampled against its
border box.

**A motion path is one of a box's transforms, and only layout can say what
it is** (`css/motion.ts`, CSS Motion Path 1). `offset-path` and the
properties with it place the box's anchor point on a path and turn it the
way the path goes there, after `translate`, `rotate` and `scale` and before
`transform`, about the same origin. Where that is turns on where the box is
in its containing block, so the cascade only reads the properties
(`style.motion`), and layout works the transform out as it moves each box by
its transforms (`placeOnPath`, in `applyRelativeOffsets`) and keeps it by the
box (`setOffsetMatrix`): a matrix of the plane in the coordinates centred on
the origin, the form `matrixOf` multiplies the rest in. So **anything that
reads a box's transform hands `matrixOf`, `matrix4Of` and `linearOf` the
box's `offsetMatrixOf`**, or it reads the box as though it had no path: a
style alone cannot say, and `linearOf` keeps nothing by a style that has one.
A `path()` is laid down from the box's own corner, as all three engines lay
it down, and every other path in the containing block's reference box,
moved into the box's coordinates; each is lines and cubic curves, an arc a
quarter turn at most, whose direction is the curve's own and not a chord's,
since a turn a tenth of a degree out moves a box's far corner a pixel.

**Out of the plane, `placedMatrix` is a projection, and only one context
draws through one.** A style out of the plane — by a function of its list,
`translate`'s or `scale`'s depth, or `rotate` about an axis in the page —
is a 4×4 (`css/transform3d.ts`). **Ask `outOfPlane`, and `drawnThrough`
for whether a box is painted through a matrix at all, never the fields**:
`translate: 0 0 100px` leaves `transform`, `rotate` and `scale` all
`null`, which three tests of just those took for a box that only moves.
Layout still takes its translation across and down
(`translation4`), and what is left is seen in the `perspective` of the
element the box is a child of (`perspectiveFor`): a grandchild's, wherever it
is positioned, is none of it, which is CSS Transforms 2's and every browser's
by now. Blink hung a transform under the nearest perspective through any box
that was not transformed, and WPT's `perspective-children-only-*` is what
changed it. What the box's plane comes to is a 3×3 `Projection`, or the matrix
of the plane it is where all of the box is as far from the viewer as any of
it, so `placedMatrix` answers a `Placed` and **anything that reads geometry
through it asks `invert`, `mapPoint` and `mapRect`, which take either**, and
never indexes it as a matrix: `paintTransformed` sends a projection to
`paintProjected`, and that paints the box on a surface and draws the
surface a tile of whole device pixels at a time, each tile through the
matrix nearest the projection over it and clipped to it (`drawProjected`).
Whole pixels are the point: clips cut through a pixel leave it half covered
twice over, which shows as a seam, and tiles that overlap draw a fade
twice. A tile is cut until its matrix is within a quarter of a logical
pixel of the projection at its corners, across the way it bends; 219's
panel at 35° is some 440 tiles, and they cost a repaint a few
milliseconds. The tiles are cut from all of the box, whatever the damage,
and those the damage misses are passed over before they are cut again, so
a repaint of part of it draws the tiles a paint of all of it does there:
cut from the damage, a repaint drew it a level or a few apart from what
was around it. Behind the viewer is nothing (`inFront`). Where the context
has `drawImageProjected` — react-x11's Wayland one, a quad interpolated in
perspective on the GPU — the surface is handed to it once instead, clipped
to the pixels the tiles would cover, and tiled only where it answers false
for a corner behind the viewer: a tile there is a GL batch of its own,
since each is clipped, and 219's sidebar ran at 12 frames a second in tiles
and 25 drawn whole. **Anything new that draws a surface through a
projection goes through `drawProjected`**, so it gets both. The tiles are drawn
at `imageSmoothingQuality = 'low'`, bilinear, where the context has the
setting: each tile's matrix is within a fraction of a pixel of the plane's,
and on macOS a context's own `'medium'` resamples the whole surface for
each tile whatever its clip, 200 ms for 784 tiles of a 1400 by 1120
surface where `'low'` takes 27 (windowkit/appkit#109, react-x11#861). On
macOS the box goes on a layer instead where it can, whose matrix is the
whole 4×4 and which the render server draws on the GPU (see "A box out of
the plane is lifted" below): the perspective is `perspectiveAround`, one
copy of it for both.

**A 3D rendering context is painted by its root, sorted by depth**
(`paint3d`, CSS Transforms 2, 4 and 5). A box whose parent in the flat tree
preserves 3D as used (`preserves3d`: no grouping property flattens it) and
that is transformed, preserves 3D itself or hides its back is sorted by
the context
(`threeDParent`): it is drawn through its accumulated transform, every box
of the context's own about its origin with each one's `perspective` between
(`accumulated4`, `placed3d`), not through the box it is in, which may be
edge on and draw nothing. The root paints itself and each such box, the
furthest at its centre first (`depth3d`), and each leaves the others out
where they stand (`PaintOptions.hoisted`), so **anything new that paints a
stacking context's layers honours `hoisted`**. A box of the context with no
transform out of the plane and a back it shows is in its parent's plane, and is
painted where it stands, in its parent's order (`sortsApart`), while what it
holds is sorted still. A back hidden is hidden by the paint alone: bounds and
hit tests take the box as drawn, its back or not, as a browser's hit test
does. `placedMatrix` answers such a
box relative to its parent through where both are drawn (`placedIn3d`), so
bounds, hit tests and `elementRect` that walk up through the boxes find it
where it is drawn; where the parent is edge on that has no inverse, and they
fall back to the box's own flattened transform. Two planes that cross are
drawn one over the other, where a browser splits them.
The root paints a sorted box past the boxes it is in, so their overflow
clips are pushed for it first, each in its own plane (`pushContextClips`):
`overflow: clip` and paint containment are no grouping properties, and a
root that clips still sorts what it holds. **Anything new that cuts what a
box holds, and that leaves a context whole, is pushed there too**, or a box
moved out of the plane is drawn past it.

**An animation is a style that changes as time passes, and runs as one.**
`css/timeline.ts` keeps when each element's animations started — by
element, so a document built again finds them — and the cascade asks it
for each animation's progress as it styles the element, interpolates the
computed values between the frames around it (`css/interpolate.ts`) and
applies them at the animation origin, as declarations that carry their
computed fields (`Declaration.computed`). Three things are load-bearing. A
style an animation runs in is that element's alone, since its animations
started when it did, so `sharedStyleFor` shares none. A frame restyles
the animated elements through the hover's path (`_restyleInPlace`) — which
is why an opacity and a visibility are changes it makes in place — and
builds the boxes again around kept styles where layout reads what changed;
`test/html/animations.test.ts` holds a frame made in place to the pixels a
build of the whole document draws, which is how the `::before` a frame
never reached was found. And a transform keeps what each of its functions
was (`Primitive`): a matrix cannot tell a full turn from none. Layout's
per-box caches assume a box's style never changes (only the `vw` path
drops them yet, through `forgetSizes`), so a frame that changes a length
builds the subtrees it reached rather than restyling them and laying out
again, keeping every other box (`_rebuildFrame`, `_buildSeeds`) — at once,
so that where everything it changed is positioned out of the flow, or is
inside a box that is, and no other box moved, it repaints only those
boxes' ink. Compare where a box is laid out there, not how far it
draws: an ancestor's ink bounds take in the marquee scrolling inside it.
**The boxes a frame's build kept are the same boxes after it**, which its
layout moves, so where each was laid out, and what the boxes out of the
flow around what the frame reached drew, are taken before the build
(`placed`, `KeptInk`): compared after it, a box is always where it is. A
sparkle on joshwcomeau.com turns a drawing in a span placed absolutely,
and the start and the end of each turn built the whole article, laid it
out and repainted all of it. And **a box that draws nothing reaches
nowhere** (`inkBottom`): its ink's bounds are at infinity, which a
restyle in place took for past the document's end, and the document was
laid out at every frame a sparkle was scaled to nothing.
**A frame repaints a box where it is drawn now** (`_inkOf`): a box fixed
to the viewport, or in one, is laid out at the document's top and drawn
where the pane's scroll has the viewport, so its ink is moved by that
scroll, as the paint and the hit test move it; and a `::before` or an
`::after` has no element in `styles`, so `_changedOutOfFlow` compares its
own box. Zen Garden 215's starburst turns and its robot rises, both fixed
pseudo-elements, and neither showed a frame until a scroll repainted them.
**A frame waits for the window once it is two frames behind.** The clock
asks for a frame every 16 ms; a server slower than that painted 219's
every sixth, and the document built its boxes for the five between, which
nobody saw. So a frame that asked for a repaint notes when
(`_owedSince`, counted through an `invalidate` override), the frame after
it is made anyway, one ahead being a pipeline, and the next waits for the
paint, which asks for it, or a quarter of a second, for a document nothing
paints. Made only after each paint, 219 lost a third of its frames on a
Wayland window that kept up; one ahead, it lost none and built half as
often on the slow one. **Anything new that a frame claims damage through
goes through `invalidate`**, which it does unless it reaches past the
node. `animate={false}` draws each animation at rest, which is how the Zen
Garden bench runs `<Html>`.

**An end of an interpolation is not always the end as written**
(`MIXED_AT_ENDS`). Web Animations interpolates at an interval distance of 0
and 1 as at any other, and for most fields that comes to the end itself, so
`interpolateField` hands an end back unworked. For a transform it does not:
`none` run to `rotate(90deg)` is `rotate(0deg)` at its start, which reads
`matrix(1, 0, 0, 1, 0, 0)`; a length run to a percentage is
`calc(0% + 10px)` at its start; a turn about an axis of its own reads its
axis at length one. **A field whose interpolation can read otherwise than
its end joins `MIXED_AT_ENDS`**, or a page reads the end as written for the
first and last frames of every animation and transition of it.

**A frame waits for a change anyone sees.** An animation under way asks for
its next frame when what it draws next changes by the least anyone sees —
an eighth of a device pixel in where something is drawn (`SEEN_PX`), a
level of 255 in a colour or an opacity — and not a frame from now
(`AnimationTimeline.pace`). The cascade knows the values a span of the
animation's frames runs between (`visibleSpan`), the timeline its duration,
its direction and how long it goes on, and the easing bounds how fast it
moves at its steepest (`steepest`): a span that holds its values waits for
its end, and no wait outlasts the span or the animation. Zen Garden 214's
enso scales from 1 to 3 in ten hours, and had a frame forty times a second
that moved its edge a hundred-millionth of a pixel; it has one every half
second, and the page at rest went from more than a core to 4% of one.
Three things are load-bearing. **A field `visibleSpan` cannot measure is a
frame from now**, as every one was — a length, a shadow, a filter, a step,
a curve as steep as a step — so measuring a new one is a decision about
what counts as seen, not a default. **A transform is measured by what it
does, not by its matrix**: a turn of ten whole turns between two frames
has the same matrix at both ends, so turns are counted by their angles,
scales by their factors and moves by their lengths, as
`interpolateTransforms` runs them, each scaled by how far from where it
turns the box reaches (`reach`); a list it interpolates as matrices is a
frame from now. And **only an animation in its active phase is paced**: one
paused, in its delay or filling holds its value, and the delay's end is
the timeline's own to wake for. **Its events come of its frames**, so the
end of the iteration it is in is due whatever it draws (`iterationEdge`),
and one that started at a paint with no frame due has one at once
(`startPending`): an animation of empty keyframes, which `pace` answers no
frame for, told no `animationstart` or `animationend` at all. So does one
paced to the end of its iteration, where a page hears what it tells
(`eventsHeard`): an animation that hides its element from end to end told
its start a second late.
A `display`, a `content-visibility` and an `overlay` an animation runs are
the end that is not `none`, `hidden` or `none` from its first moment to its
last (`visibilityLike`, as `discreteField` is for a transition), and an
animation that makes its `::before` `display: none` is the page's still
(`_unboxedPseudo`): **anything that lists a pseudo-element's animations
finds its style where it has no box**.

**An animation in what draws nothing runs no frame** (`_drawsNothing`,
through `_skipLifted`): one whose box and every box in it are `visibility`
other than `visible`, and that cannot show one (`setsVisibility`: it sets
`visibility`, or a custom property a `var()` may read). A slide deck keeps
every slide but one hidden, and the loops on those were a restyle at every
frame, half a core with nothing moving that anyone could see. A read
samples it where it is now, as one on the clock is (`_styledNow`), and a
change that shows it restyles what it holds there. Two things are
load-bearing. **Where a page hears CSS events, nothing is skipped**
(`cssEventsHeard`, told by the realm as a listener for one is added and as
a page asks for its animations): the events come of the frames. So **an event
told where nothing listened makes its animation object only as the page
reads `animation`** (`_animationLater`, in `dispatchCssEvents`): making one
asks the host for the element's animations, as a page that reads them does,
and a frame updates every object made, asking again — a deck with no script
of its own, run with scripts on, ran its hidden slides' loops at every
frame. A handler the markup gives notes itself heard as it is compiled,
and a listener of a legacy name counts (`CSS_EVENTS`). And **only
a box with a rectangle is asked**: an inline box, which lines cut into
pieces, runs its frames as it did.

**A `::before` or an `::after` an animation turns, scales or fades is
restyled where it is**, as an element's box is (`_restyleInPlace`): its new
translation moved in (`retranslate`), how far it reaches and the order its
layer paints in worked out again, and what it drew before and draws after
repainted. It had been refused, and each frame of one built the document
again and repainted all of it, since a box in the flow is not one a
frame's build can repaint apart (`_changedOutOfFlow`): the enso's frames
were 4.2 megapixels at 2x, and are its tenth of one.

**And what an animation sets acts as though `will-change` named it**,
from the start of its delay to its end, or for good where it fills
forwards (Web Animations 1, 5.6): the timeline keeps each element's bits
as it samples it (`animatedWillChange`) and the cascade ORs them into the
style. So a fade is a stacking context on the frames at an opacity of 1
too — before, it changed its place in the paint order each time it got
there — and a transform holds what is fixed in it through its delay. A
phase that changes the bits, an animation starting or ending, changes
`willChange`, which a restyle in place takes where nothing the bits decide
changes for the box (`takesInPlace`): a stacking context gained or lost is
an order, as a `z-index` is, and the layers are gathered again; a
containing block that changes for a box positioned in it
(`containerMoves`), or an inline box, whose laid-apart boxes the bits
paint, builds the boxes. A slide deck's cards built theirs at the start
and the end of every slide's fade, and a `z-index` that went from `auto` to
1 with them did too, which is a move among the layers where the box is a
stacking context both times; and so did the end of each button's lift, a
transform and its bits going together, which `movable` now asks the same
of. A background fixed to the viewport is the paint's to read
(`fixedGround`), and the box's ink is repainted with what it holds.
**Anything new that reads `willChange` is asked in `takesInPlace`**, or a
restyle in place leaves what it decides as the bits before had it. And **a box a restyle in place
takes out of being a stacking context drops the lists it had as one**
(`gatherLayers`, `hoistFrom`): paint reads `STACKED` and `NEGATIVE` of any
box, and kept, they drew its layers a second time, which an opacity's
crossing of 1 had done in place since it went in place. The frame an
opacity first leaves 1 is not one more, since the bits name the opacity on
both sides of it, and the paint order is what it was. **The bits are what
makes an animated element one of its context's layers on every frame**,
which the sprites' paint-order test below stands on.

**A new animation starts at the paint that first shows it, and one that
runs out waits at its end for the page to hear of it.** The document's
timeline holds a CSS animation it has not drawn yet at its start
(`Running.pending`, `startsAtPaint`) and starts it at the next paint
(`startPending`), as a browser holds one until the frame that renders it
(Web Animations 1, 4.4.2): Radix reads a menu's `getComputedStyle` as it
mounts it, the paint came 240 ms after, and a fade of 100 ms was over
before the menu was drawn. It is paced as one that plays, so frames keep
coming while it waits, and one no paint shows for `PAINT_WAIT_MS` starts
at a frame. Where nothing waits to be painted it starts at once
(`_claimsPainted`, in `_scheduleFrame`): one whose first frame is what the
window shows already — a colour from the element's own, on a hover —
changes nothing a paint would draw, and waited for a paint that was not
coming. A transition waits the same way (`Transit.pending`, a
`CSSTransition` being an animation): it is made again at the clock's time
each time it is sampled while it waits (`beginAt`), its delay with it, so
whatever reads its times — the lifts, `getAnimations()` — finds one only
just begun, and the paint makes it once more and lets it go. And where a
page listens (`holdsEnds`), a run that ends is
drawn at its end, as though it filled forwards, until its `animationend`
is taken (`releaseEnds`, in `takeCssEvents`, which the page's rendering
update calls and dispatches what it takes in the same task): a
browser tells it before the frame that draws the element as the animation
leaves it, and Radix keeps a menu that faded out at its end from the
listener, so told a frame late the menu was drawn whole between its fade
and its unmounting. Two things are load-bearing. **A run on the
document's clock is made in `sample`, and a transition in `transition`
through `_made`**, or it starts as its style is worked out. And **no
page code runs from a frame**: `_frame` is also called from core's
`spritesLifted`, inside the presenter's pass, which is why an end is held
until the page's rendering update takes its event rather than told before
the frame. A transition owes its `transitionrun` while it waits for its
paint, as one that goes from idle to pending does (CSS Transitions 2, 5.1,
`_seenPending`), and nothing more until it begins.

**A transition runs on the same timeline, from the style the document
draws.** `AnimationTimeline.transition` is asked of every style the cascade
computes, after its animations (`Cascade._computeStyle`), and keeps an
element's transitions under way, and a pseudo-element's, by the field of
the computed style each runs on. What a change starts one from is the
style the document has for the element (`Cascade.previous`,
`HtmlViewNode._previousStyle`), asked only where the style's list names a
property that could start one — so a document with no transition pays a
map lookup a style — and none where the tree was styled by other sheets: a
stylesheet arriving is no change a browser, which waits for it, shows.
Three things are load-bearing. **A style its transitions run in is the
element's alone** (`_running` asks `transiting(el)`), or a sibling under
the same key takes it and never starts its own. **The lists draw
nothing**, as the animation lists do (`hoverChange`, `spriteChange`). And
a transition starting or ending changes `willChange`, as an animation
does, which its first and last frames take in place as an animation's do
(`takesInPlace`). **A field an animation sets is the
animation's**: the drawn style holds the frame before, and compared with
this frame's it started a transition every frame, so the fields the
element's animations set now (`fieldsAnimatedBy`), and those its drawn
style's set (`noteAnimated`, by the style), start none and turn none
back, and one under way on them runs on beneath. A transition on what a
layer carries goes on one as an animation does (`liftOf`): one iteration
from where it starts to where it ends, held at its start through its
delay.
A page's `CSSTransition` is a run by its key, and its effect asks the host
for the run's two ends as `getComputedStyle` reads them
(`cssTransitionFramesOf`), once: a run is never changed, only replaced, so
**anything new a page reads of a transition's effect is read by the key**,
and a target the page took away changes none of it. The object follows its
run as the cascade has it (`followTransition`): pending while the run waits
for its paint, or since the task that made it, started at a frame alone,
and cancelled once no run has its key. **A transition the page cancelled is
kept by its key** (`_cancelledTransits`), which its `play()` takes up
through `seekTransition`. A run in its delay has no frame of its own before
its start, so `_scheduleFrame` arms one for the paint that does not come
(`transitPending`), where it had stayed pending for good.

**A logical property runs on the physical ones it stands for, by the
element's writing mode and direction** (CSS Logical Properties 1, 4). A
`@keyframes` and a script's effect are tracked by physical name for the
element (`tracksFor`), so `block-size` at 0 and `height` at 1 are one track
of `height`, and a transition's list is read for its fields the same way
(`transitionFields`, kept by the writing mode only where the list names a
logical property). A frame's values are its style's, which its
declarations come to in order, so in a script's keyframe a longhand goes
after a shorthand and a physical property after a logical one
(`precedence`, Web Animations 1, 5.3.4): `margin` wins over
`margin-inline`. **Anything new that reads a rule's tracks for an element
reads `tracksFor`**, never `tracksOf`, which keeps the names as written.

**A colour runs in Oklab where either end is no legacy sRGB colour, and
comes to an `oklab()`** (CSS Color 4, 12.4; `mixInOklab`, `inOklab`). A
colour field holds sRGB and keeps the colour as written beside it
(`COLOR_SOURCES`), so an animation and a transition read each end through
`colorEnd`, which hands one that is no legacy colour over as an `oklab()` —
the source while it is the field's, a mix waiting for `currentColor` worked
out with the style's colour — and what comes of it goes back in both fields
through `colorFieldsOf`, the `oklab()` as the source. An interpolation runs
in Oklab only where an end is an `oklab()`, which no field holds of itself:
an additive animation's sum is a `color(srgb …)`, and taken for a modern
colour it ran every composition in Oklab. Two legacy colours run in sRGB as
before. **Anything new that runs
a colour field reads its ends through `colorEnd` and writes it through
`colorFieldsOf`**, or a `color-mix()` runs as the `rgb()` it draws as and
reads back as one. A transition a page sought with its effect filling
forwards holds its end (`Transit.holds`) until a change of the style
replaces it, where it had gone with its duration and read the after-change
style's.

**An `aspect-ratio` runs by the logarithm of its ratio, in both its
fields** (`interpolateRatios`, CSS Values 4, 5.9.1): `aspectRatio`, which
layout reads, and `aspectRatioWritten`, which a page does, each come to a
number over 1, at either end as well, `auto` kept where both have it; a
degenerate ratio, or `auto` on one side alone, goes over at the half-way
point, and nothing adds to a ratio (`addField` keeps what is under it). Run
number by number, `0.5` to `2` read `-0.25 / 1` past its start, which nothing
showed while `getComputedStyle` had no `aspect-ratio` to read. **Anything new
that keeps a property in two fields runs both the same way**, or what is
drawn and what a page reads come apart.

**A custom property a transition runs on is a field named for it**
(`isCustom`, `fieldOf`), read from the style's `custom` and run as its
registered syntax mixes it (`registered-mix.ts`): an unregistered one, or
a syntax that does not mix, goes over at once, or half-way under
`allow-discrete`. What it comes to is no field anything draws, so the
cascade computes the style again with each such value at the animation
origin (`transitionedCustom`), and lays the other fields in transition over
that: a `width: var(--w)` runs as `--w` does. **Anything new the timeline
notes by a style is carried to that second style in
`transferTransitioned`**, or it is noted of a style nothing keeps. A
`font-size` in transition is computed again the same way, as a computed
declaration there, since every `em`, `ex` and `lh` of the element, and a
`rem` of the root's, measures the size drawn: `width: 1em` read the size the
transition ran to. **Anything new a transition runs that other declarations
measure in joins that second pass**, or what reads it reads its end.
What it runs between may be attr()-tainted, and a value made from a tainted
one is tainted (CSS Values 5, 8.7.2), so a transition notes whether an end
of it is (`Transit.tainted`), and its value goes to that second pass as a
declaration that says so (`Declaration.tainted`), which `customProperties`
taints: written as the number it came to, it had no `attr()` left in it to
say, and a URL an `if()` chose by it was fetched. **Anything new that hands
the cascade a value an animation made carries the taint of what it was
made from.**

**What an animation changes reaches the children that take it as
`inherit`**, whether the property is inherited or not
(`INHERITS_EXPLICITLY`, noted as a declaration of `inherit` is applied,
read by `_animationReach`): a frame restyles what holds an animated element
only where the property inherits, so `height: inherit` under a parent whose
height ran kept the height it started at, after the end too. A frame
restyles in place up to an eighth of the document, as a viewport restyle
does (`_makeFrame`): a scroll-driven custom property on a list of 320
reached every child, and 300 was a rebuild of every box of the page. One
whose ink is out of the pane and that hands nothing on waits until a
scroll brings it back. **Out of the pane, not of no area in it**: an empty
`<div>`'s ink has none, and taken for out, no frame sampled it and its
transition never told `transitionend`. And **where a page hears CSS events
nothing is skipped**, as `_drawsNothing` skips nothing there: its events
come of its frames.

**An element taken out of the document has no transition and no
animation left** (`_takenOut`, from the change records a refresh is told,
CSS Transitions 1, 3; CSS Animations 1, 3): each of it and of all it holds
is cancelled, and one put back, in the same place or under another parent,
starts from no style, as one new to the document does, so a transition of a
moved element goes straight to its end. The mark is the style the tree had
for it (`_movedOut`), which is gone once it is styled again. A move's records
(`isMove`, `moveBefore`) take out nothing of the kind, and every
`dom/nodes/moveBefore` test that keeps an animation running fails where they
do. And a
`::before` or an `::after` that comes to generate no box, `content: none`,
has its transitions cancelled, as one of an element not displayed does.

**A starting style stands for the style an element had where the
document drew none of it** (CSS Transitions 2, 3.1; `_startingStyle`,
`UNRENDERED`). `Cascade.previous` answers `UNRENDERED` for the first
build, an element new to the tree whatever the sheets did, and a
pseudo-element with no box, and a style of `display: none` counts as none;
the `@starting-style` rules are in an index of their own (`_starting`),
asked only there, so no other style reads them. Two things are
load-bearing. **What is not rendered takes none**: a style worked out for
what a `display: none` element holds, for a page's `getComputedStyle`, is
worked out under `Cascade.unrendered`, and a pseudo-element of an element
not displayed starts no transition. And **a child's after-change style is
from its parent's after-change style** (`settledOf`, `noteSettled`): a
style drawn with an inherited property in transition notes the style it
runs to, and a child under it runs to what that one would give it, while
what it draws of a field none runs on inherits the parent's value as
drawn. Anything new that hands a child a parent's style for a transition
to read hands the settled one through `settledOf`.

**A dragged width lays out what can be seen, and sets the rest aside.**
While the width keeps moving, `_stopAt` hands `layoutDocument` an `until`,
and `layoutChildren` lays out no child that starts below it: the rest of
that box's children are set aside (`setAside`) — the box's `children` is
the part laid out until the next layout puts the whole list back
(`putBack`), so the paint, the hit test and every walk from the root miss
them — and the box is as tall as they last were. The whole document is laid
out once the width rests (`resizeClock`). Four things are load-bearing.
**Anything that reaches boxes from a list of the tree's rather than from
the root asks `heldBack`**, as `controlRectsOf` and `mediaRectsOf` do: a
box set aside is where it was a width ago, which may be over what is laid
out there now. **And a restyle in place leaves what is set aside to a
build** (`_asideOwed`): it walks down `children`, which pass it, and where
it passed some, the boxes are built again, keeping every element's style it
gave, before the next layout that puts them back whole. A step that took a
`vw` in place had left the text below the fold in the last width's style,
and the layout at rest set it there; restyled at every step instead, the
set-aside half of a page in fluid type was restyled each time, and its
icons sized in `em` built the boxes for it. **Anything new that changes a
box's style outside a build does the same**, and the index of boxes by
element goes down what `asideOf` keeps, so it holds what is set aside whenever
it is made. **A layout that cannot set a box aside leaves it laid out**:
a multicol container's content is one strip its columns balance
(`multicolAround`), and the boxes that hold a fixed box, or an absolute one
placed against something outside them, are laid out where they would be set
aside (`escapingHolders`, `LayoutContext.holders`), with all but what holds
it set aside in each, so the box is placed at the new width and the paint
reaches it; the span set aside leaves their heights out, since the flow adds
them again. The Guardian's banner, fixed to the bottom, laid its whole tree
out at every step. A tree that sets such a box aside anyway — a holder the
cache missed — is laid out whole from then on (`escapes`). **An absolute
box that draws nothing waits for the layout at rest** (`unseenWhileStopped`):
hidden or faded to nothing all through, placed by a layout before and holding
no widget, it is set aside from its parent with all it holds, where it was a
width ago, since where it is matters to nothing a reader sees. GitHub keeps
its menus so, shrink-to-fit, and they were a third of every step of a drag.
A restyle in place restyles such a box where it is (`unseenIn`,
`unseenHeld`), and lays the document out where the box now draws
(`showsUnseen`): **anything new that can show a box without a layout asks
`showsUnseen` too**, or a menu a script opens during a drag is drawn only
once the drag ends. And **a partial
layout stands on intrinsic sizes the
tree's first, whole layout found**, which a box keeps for its lifetime: one
no whole layout has laid out is laid out whole (`_wholeTree`), since a
measure taken after a descendant was set aside would see less than is
there — but for a tree a drag built, a breakpoint's or a `vw`'s, which a
layout that stops sizes from all a box holds (`probeWhole`), and which is
laid out whole at once where the tree before it escaped (`laidWhole`):
built at every step, such a tree was laid out twice a step, once stopped
and once whole. **Anything new that builds the boxes while the width moves
says whether its tree may stop**, through `crossing` in `_update`, or a
long page is laid out whole at every step of the drag.

**A step of a drag styles what can be seen, and takes what it can in
place.** A `vw` in a box's lengths and a `translate` in `vw` on the same
box are one step's change, and `hoverChange` takes both: where a layout
follows it is told which `lengths` it may take beside what only inks
(`HoverChange.lengths`), since a change that was neither lengths alone nor
ink alone built the boxes. Apple's gallery draws a slide's `::after` so, and
every step built 40 subtrees for 24 boxes. Three things are load-bearing.
**What a drag set aside is styled last** (`_heldBackOf`, `_stylesOwed`): a
reader of the viewport no walk would reach is left out of a step, and
`tree.styles` holds what it was, so **anything that reads an element's
style goes through `_styleOf`**, which works out an owed one
(`_owedStyle`), and **anything that keeps styles across a build keeps them
through `_withOwed`**, or an element is left in the styles of a width ago
once the drag rests. A build of the whole document pays them all, and a
build of subtrees leaves them owed. **No walk says what a box set aside
has**: `generated` is of what was walked, so the test for a new `::before`
or `::after` passes over an element set aside, or one whose `::after`
alone was, which the build it is owed makes. And **a layout that follows
sets text at its new size**: `reinked` lets such a run go (`lengths`), since
a box inked beside it sends every run of the block through there.

**A page that writes while the width is dragged is laid out and built as
the step is.** A page's resize handlers write at every step and read back
at once: Apple's set classes on a gallery's slides and put a probe of the
viewport after the `<body>`. A layout at the width the drag is on, while
the rest the step armed waits (`_stopAt`'s `again`), stops where the
step's did, and arms no rest of its own, or a page writing at every frame
would put off the layout at rest for good. A build of subtrees puts back
what the drag set aside before it splices (`putBack` in `_subtreeBuild`),
leaves what a restyle in place owed it owed (`_asideOwed`), and its tree
stops where a breakpoint's does (`crossing`). And what a step restyles
itself — what a breakpoint turns rules on or off for, the elements that
read a `vw`, an image that shows another source — is the build's seeds
(`seedWith`), so that only their subtrees are built. Each had laid out,
and built, the whole of Apple's page: a drag of 80 steps over it in the
harness went from 113 builds of the whole document to 10, and from 47 s of
processor time to 27, and in a window on a Mac from 264 to 6, and from 87
seconds to 14. Two things are load-bearing. **Anything new that
builds the boxes for what a step changed hands its elements to
`seedWith`**, or the step builds the whole document. And **every path of a
restyle in place that passes what is set aside sets `_asideOwed`**, the
one that restyles no box as much as the rest: a write that changed only
the lengths of a box below the fold left it in its old style once the drag
rested. `a page that writes while a window edge is dragged comes to rest…`
in `test/html/subtree-build.test.ts` found that, and holds the rest to a
restyle, a build and a layout of the whole document, over generated pages,
writes and breakpoints; `DRAG_SEEDS` sweeps more of them, and `DRAG_FROM`
starts at the one that failed.

**A grid stops at a row, where its rows' sizes are their own.** A layout
that stops keeps the rows of a grid whose last layout started below where
it stops at the sizes they had, and sets their items aside (`cutAt`,
`setAsideOf`), from what the grid's last layout that was not a probe made
of them (`KEPT_ROWS`): the same items in the same areas, or nothing is
kept. A row's size is its items' alone but where something shares the
grid's height out among its rows — a share (`fr`), a percentage, a
percentage gap, a height of its own or a least one — or an item spans the
cut, or one is a subgrid; any of those lays the grid out whole. Where the
rows above come out shorter and the first row kept starts above where the
layout stops, it is laid out after all, as a block's child would be.
Next.js's blog is a grid of cards, and a step of a drag laid out every
card. **Anything new that sets a box's children aside takes them back with
`wholeAgain` where the box's layout starts**, or a layout of it later in
the same pass — a probe, a flex item measured — finds them cut short.

**A table stops at a row in the same way** (`rowCut`, `KEPT_TABLES`): the
rows whose last layout started below the line keep their heights, their
cells keep the content heights they came to (`natural`) and are not laid
out, and the rows are set aside in their groups. The columns are sized from
every cell as before, from what each kept of its widths. A table that
shares a height out among its rows — one of its own, one a flex or grid
layout gave it, a least one — or has a cell spanning the cut, or a row past
it that holds a box placed against something outside it, is laid out whole.
`clampHeight` never comes to less than a box's borders and padding, so a
least height is one past `verticalExtra`: compared with 0, every bordered
table was taken for one with a `min-height`, and Wikipedia's list of
countries, a bordered `wikitable`, was laid out whole.

**What is above the viewport is kept as well, and the viewport holds
still.** A pane that can follow what it shows (`anchorScrollBy`, react-x11
2.45.0, CSS Scroll Anchoring 1) keeps the block at the top of its viewport
where it is on screen: `anchorAt` finds the block as the document is drawn
(`_shown`), and after a layout at another width `_keepAnchor` asks the pane
to move its offset by as far as the layout moved the block, in the same
pass. So a drag keeps the blocks that ended above the viewport as they were
(`keepAbove`, by the place each child of a flow was last laid out at,
`FLOW_PLACE`) and lays out from there. The text above a paragraph half way
down an article comes to more lines or fewer at every step, and laying it
out was most of the step. Three things are load-bearing. **A layout at a
fraction of the width the document is drawn at is a question about its
size**, core's content floors asking, so it is laid out whole, and so is
the layout after it: the places a question leaves belong to no layout that
is drawn (`_questioned`). With no room on offer, a document drawn at a width
lays nothing out at all (`_sizeAt`): what it answers is cut to the room, and
what is left is a height a pass that measures widths does not read. Laid out
a pixel wide, it crossed every breakpoint down and back, twice a question on
Apple's product page, some 900 ms each. One in a box that really is no wider
goes on, since what its scripts are told is told from a layout. **A frame may
lay the document out more than
once**, so the anchor is the one drawn last and the pane is asked only for
what it has not been asked yet (`_frameAnchor.asked`). And **a breakpoint's
fresh tree has no places to keep**, so it is laid out from the top down to
where the anchor lands, and as far past it as the layout would have gone
(`LayoutContext.reach`). The whole layout a drag owes waits for the drag to
end where the window says one is under way (`liveResizing`, which a
`<Frame>`'s pane hears from its host, react-x11 2.45.0): a hand that pauses
is still dragging, and a long document laid out whole at each pause held
the next frame 60 to 100 ms.

**A layout a change asks for keeps each scroll anchor where it is in its
scrollport** (CSS Scroll Anchoring 1; `_takeAnchors`, `_keepAnchors`). At
the start of a layout the viewport and each scroll container scrolled away
from its start select an anchor node from where the last layout placed the
boxes (2.2): the first in tree order wholly in the scrollport less its
`scroll-padding`, looked in where it is partly there, a scroll container
nested in it as much as any box, passing over `overflow-anchor: none`, fixed
and sticky boxes, an absolute box placed against something outside the
scroller, and a box that takes no room, its overflow and all (`_anchorIn`,
as Blink's "occupies space"). An empty block's edge moves with everything above it, so kept,
it anchored the very margin an `overflow-anchor: none` box was taken out to
leave alone. Only the block axis is anchored, and not at its start; in a
vertical writing mode that is across the page (`_blockAxis`), the viewport's
by the principal writing mode, and the anchor's place is its block-start
edge, on the page through every frame around it (`anchorOnPage`). Where
the anchor is is kept from the scrollport's own corner, not from what its
padding leaves (`_anchorPort`'s `startY`): the padding chooses the anchor and
moves it nowhere, and kept from the padded corner, a change of
`scroll-padding` alone was taken for a move of it. After the layout each scroller is scrolled by as far as its
anchor moved — a scroll container through `_scrollBox`, the viewport
through the pane's `anchorScrollBy` inside core's pass and as a held scroll
outside one, which is where a page's script reads it straight after its
change. Six things are load-bearing. **The innermost scroller is adjusted
first, and the viewport last** (`_keepAnchors`' sort): an outer one's anchor
may be in an inner one, whose own adjustment puts it back, and adjusted
first the outer one took the same move as well. **The anchors are taken as a change
is told** (`touchDocument`), before a restyle in place puts the new styles
on the boxes and before a build, whose boxes have no place yet, and taken
again at the layout where anything scrolled since (`_anchorsAt`): a text
anchor is found again as its element's nth text box, anything else by its
element. **A snap container, and a scroll container only a layout scrolled
— to its `scroll-initial-target` — take no anchor**: the layout puts them
where they are to be (`_resnap`, `_toInitialTargets`), and anchoring would
undo it. **What moves the
anchor itself is no anchoring's** (2.4, `suppressionKeys`): a change to the
position, offsets, margins, padding, size or transform of a box from the
anchor up to its scroller, or to how many of the elements beside one are out
of the flow, keeps the scroll where it is. **A block's place is its border
box, and its overflow only says whether it is seen** (`_anchorCorner`,
`_anchorRect`), both read on the page: **anything new that reads an
anchor's place in a vertical writing mode goes through `anchorOnPage`**,
since a frame lays its boxes out in axes it turns, and a frame's own rect
is in those axes too. A scroll container inside a frame takes no anchor
yet: its scrollport is measured in the page's axes and what it holds in
the frame's. And **the width-drag path stays the viewport's while it
runs** (`_frameAnchor`), so a frame is never shifted twice; a layout that
answers a question about size takes no anchors.

**A drag the document cannot keep up with is drawn cheaper while it
moves, and as at rest when it does not.** Where the window says its edge is
being dragged (`liveResizing`), the element times its own work between
paints (`_counted`, on `frameClock`): a layout, a build, a frame of its
animations, the sprites it offers and the paint. Two of the last three
frames of the drag past `FRAME_BUDGET_MS` draw the next one cheaper
(`_behind`): a background whose size moves with the drag on a step of
sizes 4% apart (`steppedTile`), the document's clock making no frame of
its animations, and a box a paused animation turns or scales from the
surface kept for it (`DragPaint`). A hand that holds still for
`DRAG_REST_MS`, or lets go, has the page drawn as at rest. Four things
are load-bearing. **A frame drawn cheaper decides nothing**: it is cheap
because it is drawn so, and counted it would draw the next one as at rest,
and the one after cheaper, one way and the other at alternate frames — so
`_overBudget` holds frames drawn as at rest alone, and a drag that fell
behind is drawn cheaper from the first step after a pause. **Only a size
that moved in the drag steps** (`DragPaint.moved`, by the layer's style):
an avatar's photograph that covers a box of its own size gains nothing
from a step, and would be drawn 4% off for nothing. **Anything new drawn
cheaper calls `DragPaint.drawn`**, or the paint at rest leaves it as the
drag drew it; and that paint clears every surface kept for a box, since a
frame of the drag may have drawn something cheaper on one. And **anything
new that asks for an animation frame honours `_cheap`** as it honours
`_skipLifted`, and anything that does a frame's work from a timer or a
core hook times itself with `_counted`, or a drag behind its edge is not
seen to be.

**What a page hears of a drag that fell behind waits, and what it reads
does not** (`viewportHeld`, over `_cheap` and `_dragSlow`). A page's `resize` and its
`ResizeObserver`s are a second cycle at each width — a webmail page's two
each ask for the same animation frame, whose render, build and paint came
to more than the width's own layout — and either alone starts it, which is
why slowing one did nothing and holding the other did nothing. So
`_viewportHeld` (`DomHost`) answers both: `rendering` hands the rendering
steps what they last saw, and a look at the observers (`geometry`) finds
what the last one found. Six things are load-bearing. **Nothing a page
reads is held**: a stale `innerWidth` works too, and tells a page reading
it nothing true, where a late `resize` is a thing a browser's frame does as
well. **Anything new that tells a page of its viewport asks
`_viewportHeld`**, or it starts the cycle by itself. **A page holds only what it cannot afford**: it goes on
hearing while its scripts are under `SCRIPT_SHARE` of the time since it
last did (`ScriptEngine.busy`), so a small reaction stays at every width.
**It holds from a drag's first slow frame** (`_dragSlow`), where drawing
cheaper waits for two of three, **and a page it held in one drag it holds
from the first slow frame of each drag after**, whatever its scripts have
spent since (`_viewportDear`): what a reaction costs is known only once it
has run. A webmail page heard a drag's first width and reacted for some
250 ms in the middle of it — a frame callback that sized its panes and read
them back, and the timers it armed — and held, its later drags drew 16 to
18 widths a second where they drew 11 to 14. That is learnt as the drag
ends and not at a rest of the hand, so after a rest a page that has spent
nothing hears the next step, as before. **A rest wakes it itself**:
`_tellPage` calls `onPaint`, from `_drawAtRest` and from the rest of a drag
that held the page and drew nothing cheaper, since a rest may paint nothing
and the hold's end would go unheard. And **a timer that comes late is no rest of the hand**
(`_armSettle`): the page's reaction held the thread past `DRAG_REST_MS`,
the settle timer ran before the step waiting behind it, and that took the
hold off, which told the page, which held the thread. An
`IntersectionObserver` stays out of it: `renderingMoved` wakes the frame as
it did, whose rendering steps find nothing moved and whose intersection
steps measure what left the view, since that is what a page loads and
unloads by. So does a target observed in a hold, which is all a look that
finds nothing moved measures (`_fresh`). Each `<Html>` goes by its own
element and its own scripts, and a worker has no viewport to hold.

**A box drawn on a surface of its own keeps the surface, keyed on its
`Box`.** X11 draws a turned box with text in it on a surface
(`paintRaster`), and X11 and Wayland draw an element an opacity fades as a
group on one (`paintGroup`). The surface is kept (`SpriteStore`) while the
box animates, or something inside it does (`animatesWithin`), or while it
is no larger than a card's, and each paint draws
it through the matrix and at the opacity it has then — the Box-keyed
cache the hover paragraph warns of, on a still page as much as a moving
one, so it is forgotten wherever what a box draws can change. A layout at
another width or under another viewport keeps a surface **whose box laid
out as it did when the surface was drawn** — the place, size and ink of
everything in it and every line and piece of text, relative to the box's
corner (`layoutShape`, `src/html/layout/shape.ts`), taken as the surface is
made and compared after the layout (`relaid`) — and forgets the rest. A
card of a fixed width that a narrower column only moves draws what it
drew: Zen Garden 101's eleven faded panels were each drawn again at every
step of a drag, which went from 29 seconds to 8.5 on Wayland. The record
reads no inline box's rect, which no layout sets (see "A probe of an
unbounded width"): what an inline box holds is in its block's lines.
**Anything new a layout can change in what a box draws joins
`layoutShape`'s record**, or a surface kept across a width draws it as it
was. Two records are compared to a millionth of a pixel (`SAME_PLACE`): a
box a drag moves a fraction of a pixel at a time has the places from its
corner of all it holds worked out in other last bits at each step, and
Zen Garden 214's enso was drawn again at every one. A surface given up is kept, by its size, until the paint ends, for a
box that asks for one that size to be drawn on again rather than one made
(`release`, `reuse`, `trim`). A build clears the store — **but for a
frame's build that changed only what is out of the flow** (`_rebuildFrame`): each
surface moves to the box that draws its element now, where that box is
where the old one was and styled as it was, with the ink of what changed
inside it marked to be cleared and painted again on it (`_carrySprites`,
`repaintStale`), and the rest of it left as it is. Zen Garden 219's sidebar,
turned in a perspective with eight marquees in it, was painted whole at
every frame; where the context draws it as one quad (`drawImageProjected`),
keeping it took 219 from 25 frames a second on Wayland to 35, and where it
is drawn in tiles, the tiles are most of the frame and it gains little. Such a
build lays a new tree out at the width the one before was laid out at
(`_carryingFrom`), which the check for another width has to be told.
**Anything new that a frame's build can change inside a box joins what
`_carrySprites` marks stale**, or a kept surface shows it as it was.
`_restyleInPlace` drops
the surface of a box that draws something else now, and leaves a box its
own where only its transform, opacity or `z-index` changed; on the surfaces
around it, it marks what the box drew before and draws after stale, as a
frame's build does (`_restyledSprites`, `_staleAround`), where the box has a
rectangle and no box between turns, and drops them where not. A deck's
slide sliding in holds a progress bar that grows as it comes, and each of
the bar's frames painted all of the slide again on X11. The fraction of a
pixel its corner falls on and the selection's part in its text are a
surface's key. **Anything new that
changes what a box draws without a restyle, a build or a layout drops the
surfaces around it** (`_dropSprites`), as the shapes a hover recolours in
a drawing do. Every frame in `test/html/animations.test.ts` is held to a
build and to a surface made for that paint alone: a frame and a build can
both be wrong the same way, and only the second check sees it.

**An SVG image is kept as a raster by its drawing and its size, not by a
box.** A background, a list marker or an `<img>` that is an SVG is copied
from a raster of the drawing at that size (`drawSvg`), made the second
time it is drawn there (`_drawingKept`), wherever the context draws in
whole pixels of its own: no `PaintOptions.matrix`, and a corner on the
pixel grid, where the copy is the drawing set from its paths, pixel for
pixel. Elsewhere — a macOS context drawing through a transform — it is set
from its paths as before. Keyed by the drawing and not by a `Box`, it
outlives a build, which clears every surface kept for a box: on a page
whose every frame builds, under an animation of a `top` or a
`text-indent`, it is the part of the paint a frame does not do again.
**A key holds everything the drawing is set from** — the drawing, its
device size, the scale and the colour scheme — and a drawing that came to
depend on anything else, the page's fonts or its rules, would have to
join it.

A raster image drawn at another size than its own is kept the same way
(`drawRaster`), by the image and its device size: CoreGraphics reads all of
a source for a draw that scales it, whatever the clip, so a preview drawn
at a third of its size cost its whole size at every paint that reached it.
**While the width moves, a raster is made only of a size the paint before
drew as well** (`_drawnLast`): each width of a drag draws whatever is sized
from it at a size of its own, and one drawn a second time later in the
drag — a hand going back over the widths it came through — was made into a
raster that nothing copied. Zen Garden 214's photographs were 278 of them
in a drag of the bench's, and a frame's paint went from 17 ms to 10.

**A replaced element's picture is cut by its `overflow`, which the sheet
makes `clip` at the content box** (`img, video, canvas, iframe, embed,
object`, as Blink's and WebKit's sheets have it; CSS Overflow 4, 3.1). A
page's `overflow: visible` lets `object-fit` and `object-position` draw past
the box (`showsReplacedOverflow`), border radius and all, and the ink goes
as far (`replacedOverflow`, in `boundsOf`). So **anything new that draws a
replaced box's picture asks `showsReplacedOverflow` before it cuts it**, or
a page's `overflow: visible` is cut all the same.
Paint containment cuts the picture whatever its `overflow` (CSS Containment
2, 3.4), so `showsReplacedOverflow` asks it, and a view transition's image
asks `showsReplacedOverflow` as an `<img>` does.

**An image is drawn through `draw-image.ts`, which cuts a draw X cannot
carry.** A request has sixteen bits for a place and for a size, and ntk
hands `drawImage` both as they are where no transform is on the context, so
`background-size: 70000px` threw out of the paint and left the document
blank. **Anything new that draws an image, or a surface kept of one, at a
size or a place the page decides calls `drawImageSized`, `drawImageAt` or
`drawImagePart`**, never `ctx.drawImage`: each hands a draw a request
carries to the context as it came, and cuts any other to the surface it is
drawn on, what it reads of the image cut to match. A surface or an upload
has a longest side too (`PIXMAP_SIDE`), past which none is kept, and an
image longer than that is uploaded a piece at a time.

**An inline `<svg>` is kept the same way, by what it says and not by the
drawing** (`paintSvg`, `SvgDrawing.keptAs`). `SvgView` parses every path of
a drawing at every draw, whatever it was handed, so a webmail page's sixty
icons, which only moved, were a seventh of each frame of a drag. A
`refresh()` that says what it changed makes the drawings it reached again
and one that does not makes them all (`inlineDrawing`), so a raster kept by
the drawing, as an image's is, would go with it however little changed. The
key is the text
of its elements and of each element outside it that it names (`drawnFrom`),
with everything `draw` is handed besides, so nothing drops a raster: a
drawing that changes has another key, and the old one ages out of the cache.
It is also why the same icon on every row of a list is one raster. Four
things are load-bearing. **Anything new `draw` reads joins `keptAs`**, or a
raster outlives what it was set from. **`drawnFrom` finds what a drawing
names as `copyTree` does**, or a change to a sprite's symbol draws the old
one, and a chunk it ends in is one of its `ends`. **What the key cannot hold
is refused, and draws as it did**: text, whose face arriving changes no
key; a `<foreignObject>`'s HTML; a name the document does not have, which a
stream may bring; and a `url()` a rule gives a shape, of which the key has
only the name. And **only a drawing cut to its box is kept**, since a raster
is its box's size, and only with no `PaintOptions.matrix`, as an image.

**What a drawing names is told of whatever it is in, so a drawing says what
it read** (`Named`, `drawingsNaming`). A told `fill` on a shape in a hidden
sprite is a change to the sprite's `<svg>`, which was drawn again, and the
icons that `<use>` it moved no pixel until some other paint reached them; a
drawing set in a box that turns kept its surface for as long. Each read of a
drawing notes what every id it looked for outside its root came to, and a
told list reaches it where a change was at what was found or in it, where
that went and is out of the document or back under another id, or where
something came to go by a name it looked for. A page with nothing named pays
a lookup a drawing, and of a thousand icons only those that name what changed
are drawn again, so this is no reason to widen the reach. Five things are
load-bearing. **Anything new that looks an id up for a drawing notes it**
(`noteNamed`): `copyTree`, `drawnFrom` and `drawingReach` each do, since a
raster's key is all a paint of a copied icon asks and how far it reaches is
all that is asked of one no paint has reached. **What is noted is the
element's and not the `SvgDrawing`'s**, which a refresh told of anything makes
again where it reads outside itself: what is shown of it was read before that.
**A drawing reached gives up what it noted**: it is owed a paint, and the read
that pays it notes what it reads now. Kept, what went would reach it at every
change after it while nothing draws it, off screen for one. **The names are
asked before `forgetDrawings` drops them**, or a list that changes a drawing's
root and what it names does neither. And **a drawing that shows its overflow
works out how far it reaches as it is drawn again** (`_drawAgain`, through
`inkAfterMove`, its rules asked first), or what grew is cut at the damage. A
`<use>`'s copy goes with any drawing changed or reached, and `idIndex` looks
again once the tree has moved, for a drawing nothing could have reached: one
that is yet to be read, or that gave up what it noted and changed again. An
`<svg>` in a `<foreignObject>`'s HTML is in no `facts().drawings`, and is not
reached this way.

**An animated image is the document's to play, and a frame is a repaint
of the boxes that drew the one before** (`animated.ts`, `_gifFrame`). It is
here and not in core's `<image>` because `<Html>` draws its own images, so
nothing core's element did would reach a document. The frames are read
here too: `gif.ts` because core's decoder ladder reads no GIF under Node
and only a first frame under Bun, and `webp.ts` because the ladder answers
a WebP's first frame. A WebP frame's pixels are image-in-browser's,
handed each frame as a still of its own (`stillOf`), and the compositing is
`WebPCanvas`'s: image-in-browser's own blends every frame and clears the
whole canvas before a frame whose dispose flag is set, where the flags say
to replace and to clear the frame's rectangle after it shows. `apng.ts` is
the same for an animated PNG, of which the ladder answers the default image:
each frame is made a still PNG (`stillOf`, CRCs and all, since
image-in-browser checks them) for image-in-browser's PNG decoder, and
`ApngCanvas` composites, a frame disposed to `previous` putting back what
its rectangle held. Should core's
`<image>` come to play animations, the frames belong on the ladder, and the
rule in "Vendored from core" applies: delete the copy, import the export.
Two things are load-bearing. **A paint that draws an image for a box names
the box** (`painting` in `paint.ts`): `paintBox` does, and so do a block's
background and marker, which its parent's flow pass paints; drawn under the
wrong box, a frame repaints the parent's whole ink. And **nothing ticks for
what no paint reached**: a frame is waited for only by a box a paint drew,
so an image scrolled out of view stops until a paint draws it again, where
it shows the frame its clock has come to.
**An SVG image's SMIL plays on the same timer** (`SmilImage` in
`svg-smil.ts`, through `_svgFrameOf` and the `FrameClock` it shares with a
GIF): `scripts/smil.ts`, which closes over nothing, runs over a stand-in of
the image's tree, and what it sets goes in `ANIMATED`, which the image's copy
writes over its attributes (`animatedAttribs`). An inline drawing's SMIL is
the page's scripts', and is still drawn at rest. **Anything new that hands
an SVG image to paint passes it through `_svgFrameOf`**, or it is drawn as
written; and a drawing that animates keeps no raster.

**On macOS a clip that is not a rectangle of whole pixels is a mask**, and
CoreGraphics draws through one at some four times the cost of a
rectangle, over everything the draw covers: a rounded box cut out of a
shadow's reach made a card's 200px glow 16 ms where it is 4.5. An edge a
fraction of a pixel in counts, so a rectangle under a box's matrix is one
too. So an outer shadow is cut away from a box that shows what is behind
it by bands of whole pixels of the surface round the box, laid with the
matrix set aside, and only over the box by its outline (`castOutside`).
**Anything new that clips a large draw does the same**: rectangles of whole
pixels for what is large, and the path only where it is small.

**A rounded clip is pushed as its rectangle where nothing under it reaches a
corner** (`squaredFor`), the only pixels the two differ on: the box's ink,
cut by the damage. Every positioned box in a clipping box has its clip pushed
around it (`CLIPS_BETWEEN`), and each push of a rounded one makes the mask: a
mail page's pane made one of 3,000,000 pixels 375 times a paint, and 132 runs
of text took 67 ms where they take 3. It cost the page's whole repaint and
every step of a drag, and a clip pushed once with a hundred draws under it
shows none of it. **Count how often a clip is pushed before timing what is
under one**, and **anything new that pushes a box's clip goes through
`squaredFor`**.

**A shaped corner moved in or out keeps its curve's thickness, not its
shape at smaller radii** (`CornerEdge`, `offsetEdge`, CSS Borders 4, 3.9).
A padding edge inside a border, a shadow's spread and an overflow clip's
margin are the box's edge moved, and a `corner-shape` curve is moved along
its own normals: a notch's padding edge is the notch moved in by the
border, its radius no smaller. So a shaped `Corners` that `insetCorners`,
`spreadCorners` or `grownCorners` made keeps the radii it was moved from
and how far each corner moved (`edge`), and is drawn as the rectangle less
each corner's region outside its curve, worked out as WPT's
`render-corner-shape.js` works it out (`offsetCorner`); its `x` and `y` are
then only near what is drawn. **Anything new that moves a shaped edge goes
through `movedEdge`**, or it is drawn as the same shape at smaller radii,
which every corner but a round one is not.
An edge that is not moved is drawn by `shapedCorner`: one cubic where that
stays within a quarter pixel of the superellipse at the corner's radius
(`cubicStray`), which round and scoop do at any size and a squircle only
below some 20px, and chords of the curve elsewhere. **A run of chords ends
on the corner's far point itself**, never on the last one worked out: at a
quarter turn `cos` is 6e-17, which a shape near square or near a notch
raises to 1, and the path cut across to the next corner.

**A large gradient straight down or across is a strip copied**
(`gradientStrip`): shaded 64 pixels wide on a scratch surface, copied along
the axis it does not change on, only where the context draws in whole
pixels of its own. CoreGraphics shades a gradient at some 3.6 ns a pixel
and copies at a tenth of that; on X11 it measured even. A copy is the
pixels the shading made, so an opaque gradient is drawn as it was and a
translucent one may be a level apart, the store-and-composite rounding a
kept raster has. **And one whose stops hold a colour over a run is filled a
run at a time** (`gradientRuns`): an opaque run filled with its one
colour, a transparent one not drawn, and what runs between two colours —
or is translucent — shaded as before, cut to its run. Zen Garden 214's
sidebar is `linear-gradient(to right, #fff 66%, #e5ede8 66%)`, two fills
where it was a strip shaded and copied down the window at every frame of
a resize. A pixel takes the colour at its centre, as ntk's shading has it,
pixel for pixel, and a gradient with a stop on a pixel's centre, which the
floating point of the two gives either run, is left to the shading; CoreGraphics puts a hard stop a column either side of a
pixel's centre, as the rectangle and the clip it shades through have it —
a repaint of part of such a gradient could move its stop a column there
before — so on macOS a stop between two runs filled holds where its
centre is. **Shade a run as the whole is shaded, cut to the run**: shaded
on its own, a narrower rectangle put a stop in another column.

**A small gradient repeated is shaded once** (`gradientBlocks`): past
`BLOCK_FROM` tiles in a paint, one tile is shaded on a raster kept by its
key (`tilesKept`) and copied from a block of them (`tileBlock`), as a
small image's tiles are, where the context draws in whole pixels of its
own. Tailwind's docs hatch their gutters with a repeating gradient ten
pixels a side, and every tile a frame of a scroll reached was its stops
laid down again, their colours read again and the tile shaded again: 22 MB
and half of each frame on a Mac. **The key is everything the tile is
shaded from** — the gradient, the current colour and the tile's device
size — and a gradient that came to read anything else would have to join
it.

**But one that is lines is filled as lines** (`gradientLines`): a
gradient straight across or down that is runs of one colour, opaque or
none, repeated edge to edge, has each opaque run filled once a period, as
long as the paint reaches the other way. microsoft.github.io/FreeHand lays a
grid of 1px lines every 26px under its page, and each strip a scroll
exposed was a megapixel of copies from blocks of its tiles, nearly all
transparent: 571 ms of a scroll on a Mac, where the lines are 35. The runs
are `gradientRuns`' own (`runsAlong`), so each pixel is the one a tile it
fills has, which is what a block is copied from; a run it would shade sends
the gradient to the blocks. A test turns the lines off
(`gradientLinesOn`) to hold them, and the blocks, to the tiles.

**The canvas is in the root element group** (CSS Compositing 1, 9.1.1;
`paintDocument`, `paintFadedCanvas`). The root element's opacity fades
the canvas's background with the rest of it, on a surface of the canvas's
size, and where something blends at the root (`blendsAtRoot`) the canvas
and the root are painted on one surface and that drawn over the ground,
so a blend meets a body's background and never the window's or a frame's
ground under the document. **Anything new that paints the canvas goes
through `paintRoot`**, inside that group, and anything that asks whether
the canvas is opaque asks `rootOpacity` too, since a faded canvas is not.

**A group goes only to a context where it pays** (`groupsOnSurfaces`):
ntk's, and a native one that says a faded surface is cheap
(`fadesSurfacesCheaply`). CoreGraphics draws an image under an alpha below
1 at some fifteen times its cost at 1, so on macOS a faded card's group
cost twice what drawing the card again did, until react-x11 drew a surface
there from its pixels scaled by the alpha (react-x11#810). A native context
that does not say so fades each thing an element draws. And ntk's glyphs
take no alpha of the context's — a text layout is drawn in its runs'
colours — so on X11 and Wayland text is grouped even alone (`fadesGlyphs`):
nothing on ntk fades text through `globalAlpha`. Which side of a
trade like that is cheap differs by backend and was the opposite of the
in-process server's here, and the first guess at why — the image path, a
flip, the interpolation — was wrong too: measure a new surface on macOS,
in a benchmark that varies one thing at a time, before taking a composite
for the cheap side or a cause for the cost.

**A group drawn through a matrix is kept while the matrix holds**
(`groupKept`): painted whole on a surface kept for its box, by the matrix
and where it puts the box's corner from the surface's, and drawn again from
there — the surface a paint of the group would make, made once. A box that
draws nothing over itself, faded a thing at a time before, is drawn as a
group so too where it has no text in it, and comes out a level or two of
255 apart on the edges of what it draws: Zen Garden 214's enso, an image
an animation scales and fades, was set from its paths at every paint, and
a frame of a resize of the page's wide layout went from 24 ms of paint to 20. Two things are load-bearing. **The box is drawn from the pixel its
corner is snapped to** (`paintTransformed`), so its place on the surface
and the surface's own are worked out from there, and a move of a fraction
of a pixel finds the surface it drew; from the box as laid out, a drag
moving it 0.8 of a pixel a step found none. And **what a frame's build
changed inside it** (`SpriteSource.stale`) **has the group painted again
whole**, as a surface kept for a box takes it.

**A filter's colour functions are run over pixels read back, and what
lags is the content, never the filter** (`paintFiltered`,
`src/html/filters.ts`). A filtered box's group is painted on a surface
kept by element. Where the context runs a filter itself — react-x11's
native one takes the colour functions as canvas's `filter` — the group is
drawn through it onto a second kept surface (`through`), again only as the
group or the filter changes, and nothing lags. Everywhere else none runs a
filter and none hands a surface's pixels over as it is asked — ntk's are
the X server's, a round trip away — so the group is read back, and every
paint runs the matrices the box has now over the newest pixels read for
it. A context whose `filter` does not stick for a list sends every box to
the read from then on (`unfiltered`), and is asked with `in` first, since
assigning an unknown property sticks on any object. Five things about the
read are load-bearing, and one about what a filter reaches past the box.
**A blur is ink, and the surface is as large**: `filterOutsets` grows a
box's bounds by three deviations a `blur()`, before its clip path and its
transform cut and move them, so the damage of the strip a glow falls in
reaches the box and the group is painted on a surface that holds the
glow; the blur is canvas's `filter` where a context runs one and
`blurPixels` over the read elsewhere. A list with a `drop-shadow()` is
run in its steps, in the order written (`ColourFilter.steps`): a shadow
is cast from what the functions before it made, and the ones after run
over it, so its matrices and its blur no longer say what it does. **Anything new a filter draws past
the box joins `filterOutsets`**, or it is cut at the box's ink.
**The box's own `clip`, `clip-path` and mask cut what the filter made**
(`drawFiltered`, CSS Masking 1's filter, clip, mask, opacity): the group
it runs over is painted without them (`paintFilterGroup`), over the ink
the path has not cut (`FILTERED_INK`), and its own overflow clip stays in
the group. Cut first, a `drop-shadow()` reached past them.
**A read is made stale, never dropped** (`stale`, through
`_dropSprites`): a page whose animations build the document every frame
— ekazinich.com's — dropped the read at each build, and those frames drew
what was filtered last, at the amount it had then, between frames at the
amount they had, so its hover flashed between grey and colour. **The
surface is the box's size and a pixel, wherever the box's corner falls**:
sized from its edges it was one height and the next alternately as a
hover lifted the card a fraction at a time, and a read of the other
height drew nothing. **A move a fraction of a pixel at a time reads
nothing**: where the box's corner falls within a pixel is out of the
read's key, the read is drawn with its corner where the box's is now,
resampled, and a read arriving while the box moves paints nothing of its
own; once it has been still for `SETTLE_MS` it is read where it is
(`placed`). Read at each frame, ekazinich.com's turning phones were drawn
crisp by reads landing between frames and resampled at the frames, and
shimmered. **Anything new that changes what a box draws makes
the reads around it stale**, as it drops the surfaces kept around it —
`_dropSprites` does both. And **a context from ntk's `getContext` is the
caller's to destroy**: a surface kept and written each frame keeps the
one it was made with. A filtered element is neither lifted onto a layer
nor in one, and no video is mounted in one: neither runs the matrices.
The core seam that lifts the round trip — `ctx.filter` — is planned in
`docs/prd-filter.md`.

**An SVG `<filter>` is a graph this package runs over pixels read back**
(`src/html/css/svg-filter.ts`): no context here runs one, ntk's least of
all, and `SvgView` draws nothing of a filtered element. `compileFilter`
reads a `<filter>` for one element as it is drawn — the region and each
primitive's subregion in device pixels, from the units, the element's
bounding box and the matrix its user space is drawn through — and
`runFilter` runs the primitives over premultiplied planes, each in its
`color-interpolation-filters` space. Both are pure, and held with no
display. An HTML box's `url()` is a step of its `filter` list
(`FilterStep`'s `svg`, compiled for the box into a `graph` by
`graphStepsFor`), run over the read the colour functions are run over, so
everything above holds for it. A drawing's element goes another way, since
`SvgView` hands nothing over but a `<foreignObject>`: the copy stands an
object for it (`DrawingFilter`), in a group with what comes after the
filter — its transform, clip, mask and opacity — and the document draws it
when `SvgView` hands the object over (`drawingFilterPainter`): the element
alone on a surface the region's size, from a tree of the copy's ids undrawn
and the element in what it inherits (`solo`), read back, filtered and drawn
in place. Four things are load-bearing. **A `url()` that names no `<filter>`
has the whole list ignored** (Filter Effects 1, 4), so a list is compiled
before anything is read, and null from `compileFor` paints the box as it
is, where `'none'` — a region of no area, a filter of no primitive — paints
nothing. **A region is ink**: a box's bounds take its filters' regions in
(`filterGraphsOf` in `boundsOf`), or a flood past the box is cut at it.
**What an `feImage` names is read with the source**, drawn below it a
region's height apart on the one surface (`CompiledFilter.stacked`), since
a second read would land a round trip apart from the first; one that names
an image file is no element, and its pixels are fitted into its subregion as
the graph is compiled for a box (`namedImages`, `feImagePixels`), asked for
late where they are not in (`askImage`), with whether they are in the step's
key, or a filter run before the image came is the one kept. And **a drawing
with a filter in it keeps no raster, and is asked so before it is drawn**
(`filteredWith`): what it shows arrives after the paint that asked for it, and
a paint asks before the first draw has read the tree. Worked out in that draw,
a drawing made again after a page's change was painted as one with no filter,
and its filtered elements drew nothing; asked of the attributes alone, so was
one whose filter a rule gives. **Anything new that decides how a drawing is
drawn asks `filteredWith(shapes)`**, never `hasFilters`.

**Where the context runs the graph itself, nothing is read**
(`drawGraphed`, `docs/prd-svg-filters-gpu.md`): react-x11's
`drawFilterGraph`, over @windowkit/appkit's Metal kernels. `filterGraphOf`
makes the compiled filter data with no DOM in it — lengths in region pixels
as `run` scales them, colours premultiplied, and a displacement whose map
is tainted at `scale: 0`, which no context can tell — and the element's
group and what the graph made of it are kept on two surfaces
(`FilterStore.group`, `throughGraph`), the graph run again only where
either changed. All of a graph or none: a primitive the context does not
list (`runsGraph`, asked before the group is painted), an `feImage`, or a
`false` from the verb, which is remembered by the graph, goes to the read.
Only an element whose list is one `url()` goes this way, and only a
drawing's yet: a box's `url()` is compiled into a surface the box's size,
which is no region's. **What is kept is kept by what the element draws, not
by where it is or what else changed**: the graph, which is in the region's
own pixels and says the same wherever a scroll moved the region by whole
pixels, and the element's tree alone, as text (`soloSaid`) — the element
and what in the drawing it names, not the rest of the drawing, which its
tree's `<defs>` hold too — so a page that changes anything else, the
drawing included, runs nothing, nor does a build or a scroll that makes
every kept surface stale. FreeHand's script changes its page at every step
of a scroll, and each step ran two graphs of 5 megapixels again. An element
that draws what can arrive late (`DRAWS_LATE`: an image, text) goes by
`treeGeneration()`, as before, and so does its bounding box, which is
otherwise worked out once a copy (`drawingBox`). Four things are
load-bearing. **What `run` scales or
rounds, `filterGraphOf` scales or rounds the same**, or the two paths draw
apart, and a test reads its numbers. **A slot the read path uses is never
the graph's** (`'drawing filter graph'`): `group` marks a slot fresh, which
the read path takes for a read under way. **Anything new the element's
drawing reads that its tree does not say joins `DRAWS_LATE`**, or a change
to it is drawn from the graph's last run. And **anything new `runFilter`
learns about taint, `filterGraphOf` learns too.**

**A drawing's element that blends is a filter job with no list**
(`DrawingFilter`'s `blend`, `drawnAlone`, CSS Compositing 1, 3.3).
`SvgView` draws every element over what is under it, whatever its
`mix-blend-mode`, so the copy stands an object for it as for a filter, and
the document draws it alone on a surface around its box and lays the surface
over what the drawing drew under it with the mode, at the opacity of the
group around the object.
A `<g>` with `isolation: isolate` and something in it that blends is a job
too, drawn alone over nothing, so what blends in it meets only the group.
The drawing's root isolates nothing of its own, and blends meet the page
under it, as a non-isolated group does, unless the root's box is grouped.
Two things are load-bearing.
**Where no painter is handed, a job with no list draws its element as it
is** (`handed` in `draw`), where a filter job without one draws nothing. An
SVG image is handed a filter painter of its own document's
(`drawingFilterPainter`'s `ownDocument`), which lands a paint later, so an
image a filter reaches keeps no raster (`filteredAsImage`): handed none, its
every filtered element was a hole the page showed through. And **what a
`<filter>`'s primitives take from the drawing's rules is written into a copy
of it** (`styledFilter`), since `compileFilter` reads attributes and a
`style`: anything new a primitive reads that a rule can set joins
`PRIMITIVE_PROPERTIES` and the shape cascade's `PROPS`.
And **`blendsUnder` asks the rules as well as the `style`**, since
`.layer { mix-blend-mode: plus-lighter }` is written into the copy's
`style` only as each element is copied, after its group was asked.

**A box drawn through a matrix takes the window's backdrop under it**
(`turnOf`): made for the window's rectangle around the turned border box,
blurred by the box's blur times its scale, since the filter runs in the
box's coordinates, and drawn back through the matrix's inverse inside the
border box's outline. A turned box is painted from `paintTurned` and never
reaches `paintOwnBox`, so **anything that paints a box by another door
stops at `BackdropPaint.until` there too**, or the paint of its own
backdrop paints the box again and makes it again without end.

**A backdrop is painted again, not read** (`paintBackdrop`,
`makeBackdrop`): `backdrop-filter` draws the document behind a box — from
its canvas up to the box, over the box's border box, at a scale that keeps
the blur's deviation two pixels across, its edges mirrored out — through a
surface's `filter`, `blur()` and all, which react-x11's native context runs.
Where it runs none — ntk's — the padded surface is read back through the
`FilterStore` and the colour functions and the blur run over the pixels
(`readBackdrop`), keyed by `treeGeneration()`, so a change anywhere asks
for a new read, and the surface it is drawn from is the store's, which the
paint does not destroy (`Backdrop.kept`): destroyed, the next paint drew
another surface's pixels. **The canvas is painted into the backdrop**
(`groundCanvas`): the window's ground is under the document and in no
surface of it, so a page's white under `brightness(50%)` came out white.
Three more things are load-bearing. **A paint that makes a
backdrop stops at its box**: `paintBox` returns there, and `stoppingAt`
drops every draw after it, so a thing painted after the box from outside
`paintBox` — the root box's outline is one — stays out. **A backdrop is
made once a paint** (`BackdropPaint.made`) and a later box's draws it
again, or each box would paint every earlier one's, twice over. And **a
large draw on macOS is clipped by whole-pixel rectangles where it can be**
(`inBorderBox`, `castOutside`'s rule): through its rounded outline alone,
a glass card's backdrop cost a quarter of a frame. Anything new that
gives a box a filtered surface of what is under it starts from here.

**A backdrop is read from the nearest backdrop root around the box**
(`backdropRootOf`, Filter Effects 2, 3.1): an opacity under 1, a filter, a
mask, a clip path, a backdrop filter, a blend, a view transition name, or
a `will-change` naming one. Where there is one, only what it holds is
painted (`paintBackdropRoot`), as its group has it and without its own
effects, which apply to the backdrop with the rest; the whole document,
canvas and all, is the root element's. So **anything new that makes a box
an isolated group of what is under it joins `backdropRootOf`**, or a card
under a fade inverts the page around the fade.

**What blends meets the stacking context it is in, and nothing behind it**
(`isolatesBlending`, CSS Compositing 1, 3.2). Every stacking context is an
isolated group, not only one with `isolation: isolate`, so one that holds a
box that blends is painted on a surface of its own and drawn over what is
behind it, whichever way it is painted: `paintGroup`, and
`paintGroupThrough` for one drawn through a matrix. A box that blends is a
stacking context itself, so it is in its context's layer lists, and those
are all the check reads. **Anything new that paints a stacking context
other than through those two asks `isolatesBlending` too**, or what blends
in it reaches through to the page. The root box is left out: its group is
the root element group, which holds the canvas's background.

**A gradient's stops are handed over as CSS mixes them** (`addStops`):
premultiplied, where canvas — and CoreGraphics — mixes them straight, and
a stop of no alpha faded a colour through grey. Anything new that adds
colour stops to a context's gradient goes through it.

**A gradient mixed in another space is made of many stops as it is parsed**
(`parseStops`, `expandStops`, CSS Images 4, 3.5.2). The space its
interpolation method names, or oklab where a stop is no legacy colour, and
the hints between stops, are worked into `MIX_STEPS` straight runs per
transition, their positions kept as a percentage and a length so no box is
needed. Every way a gradient is drawn then draws ordinary sRGB stops, so
**anything new that reads a gradient's stops reads them as many**, and a
gradient in sRGB with no hints keeps the stops it was written with, which is
what keeps the common case as cheap as it was. A run is halved where the
steps either side of it say the mix bends, as far as each run's colours are
within a level of the mix (`bent`, `offRun`), at most `MIX_STOPS_MOST` stops
a gradient: a mix clipped to sRGB bends sharply, and a run straight across
the bend was tens of levels off. Stop colours are sRGB strings
clipped as they are read, so a transition outside the gamut is drawn through
the clipped colours; keeping them unclipped is the follow-up.

**A conic gradient is a picture of its box** (`conicFill`, CSS Images 4,
3.3). No context has one of its own, so each pixel's angle round the centre
is looked up in a table a turn long (`conicTable`), and the picture, kept by
what it was made from, is filled as a pattern from the box's corner.
`shape-outside` reads the same table (`float-shape.ts`). **Anything new that
draws a gradient handles `kind: 'conic'` before it reads a line or a
radius**, as `unrolled` and `gradientFill` do.

**A repeating gradient is unrolled where its box is known** (`unrolled`):
its stops laid down again along a linear one's line or out to a radial
one's farthest corner, as the gradient that draws the same there, which
every path a gradient is painted along — runs, a strip, a raster, a fill —
then takes as it is. `gradientTile` and `gradientFill` unroll it, and
**anything new that reads a gradient's stops reads them after
`unrolled`**: one period of stops leaves out the hard edge at each period's
end, which is why `smoothScale` declines a repeating one.

**Mask layers are composited one at a time** (`compositeMask`): a layer
that is not `add` is painted on a surface of its own and drawn whole over
the layers below with its operator, since an operator reaches only what a
draw covers on every backend (react-x11's `globalCompositeOperation`), and
a layer's shapes drawn straight on the mask left what an `intersect`
empties as it was. A card outlined by a ring, its border box less its
content box with `exclude`, was tinted all over.

**A mask's boxes are kept by the names they were written with**
(`MaskLayers.origins`, `clips`): `fill-box`, `stroke-box`, `view-box` and
`no-clip` are values a page reads back, and are other boxes to a drawing's
element than to an HTML one, so what one is to an HTML element is worked
out where the layer is painted (`htmlMaskBox`). Read as the HTML box at
parse time, `no-clip` came to `border-box`, and a child past the border box
was cut. **Anything new that paints a mask layer asks `htmlMaskBox`**, and a
layer that clips nothing (`UNCLIPPED_LAYERS`) is laid down over the box's
ink, placed in its origin box all the same (`unclippedFrame`).

**An animation a layer can carry is handed to core as a sprite**
(`src/html/sprites.ts`; react-x11's `sprites()`, sidorares/react-x11#819).
On macOS the surface presenter lifts it onto a layer of its own and the
render server runs it: a fade and a turn on a page paint no frame. Five
things are load-bearing.

- **A lifted element is a hole and no frame of the clock's.**
  `PaintOptions.lifted` is checked at `paintBox` and `paintTransformed`,
  the two doors a box is painted through. `_skipLifted` is handed to the
  timeline's `live` and `nextFrame`. **Anything new that paints a box, or
  asks for an animation frame, honours both.** What is lifted is an
  element's own animations or a pseudo-element's (`_lifted`, keyed by
  both), and a `::before`'s box has no element of its own
  (`GENERATED_FROM`), so the lifted set is read as boxes
  (`_liftedBoxes`) and the skip asks of a target, the element and the
  pseudo-element, never of the element alone.
- **A part is made once and kept by a stamp of what it is made from.** Its
  frames are sampled on a fork of the timeline (`AnimationTimeline.fork`),
  which leaves the document's as it was, sixty styles a second of cycle.
  **Anything new that changes what a lifted box draws without a build
  bumps `_spriteGen` and asks for a frame (`spritesChanged()`)**, as a
  restyle in place inside one does: a lifted box's hole claims no damage, so
  nothing else would bring the frame in which its layer is painted again.
  The part is made again then, and its frames are kept apart, by its
  style, the style it inherits from — compared by value where a build made
  the root box's again — and its animations, with its box's size
  (`Sampled`): a spinner turning in a lifted card paints the card's layer
  again at each of its frames, and sampled the card's whole cycle at each
  as well until the frames were kept so. Not by the box, since a build
  that keeps the element's style makes new boxes: Zen Garden 219's
  marquees build the document at every frame, and every lifted part
  sampled its cycle again at each.
- **A point is hit where the layer has the element.** A lifted element's
  style stops at the lift, so every hit test first restyles the lifted
  elements whose animation moves them to now (`_followLifted`), but for
  those the point is outside everywhere they can be (`Part.extent`): a
  wheel asks twice a notch, and a spinner is under few of them. That
  restyle repaints nothing, makes no part again and lays nothing out: their
  pixels are their layers'. **Anything new that hit-tests the document
  follows them first**, as `elementAtPoint`, `cursorAt` and `textIndexAt`
  do.
- **What is handed over is made fresh every frame from the kept part.**
  Core reads an animation's `delay` when it attaches it, counted from that
  frame, and a document that scrolled has moved every rect.
- **What a layer may cover is decided in the order the document paints.**
  A layer is drawn over the whole document, so it is right where nothing
  painted after the element reaches anywhere the element can be, and
  whatever is painted before it may: `paintedAfter` (`paint.ts`) walks
  `paintContent`'s order — the layers after it in its stacking context's
  list, that context's outline, and the same up to the root. **Anything
  new that paints after a stacking context's layers, or reorders them,
  is in `paintedAfter` as well**, or a layer covers what is drawn over it.
  A box fixed to the viewport is asked about every frame instead
  (`fixedWithin`), since a scroll moves it over the document; and where
  the element is in no list — under its flow, in an inline box that is a
  stacking context — the old test stands, no ink but its own and its
  ancestors' within reach (`crowded`). An element fixed to the viewport,
  or in one that is (`drawnAtViewport`), is the other way round: its
  layer is placed from the viewport's corner (`Part.atViewport`) and
  painted there (`paintLiftedBox`), the fixed boxes painted after it are
  asked about once, where it is, and everything else painted after it
  over the whole document a pane scrolls under it. The boxes that clip
  the element cut its layer to a rectangle (`clipFor`, the sprite's
  `clip`, react-x11#827), or to one with round corners where the element
  reaches a rounded box's (`clipRadius`, react-x11#838) — one circle's at
  all four corners, held by every other clip, since one box takes one
  shape — and what shows through it is all any of this is asked of.
  **Anything new that clips a box joins `clipFor`**, or a layer shows
  what the document cuts away. A part offered with the element and painted
  after it is not what covers it: its layer stands over the element's,
  and the presenter takes the element off its layer in any frame it turns
  that part down where the two meet (react-x11#852). So the parts are
  listed in the order the document paints them and asked from the last
  painted down, each past the later ones that were kept (`coveredAfter`).

**A part inside another's box goes in that part's layer** (`parent`,
react-x11#842). `sprites()` offers the lifts an ancestor's first, and a
lift whose box is inside an offered part's is offered inside it: `partOf`
asks only about the boxes between the two (`liftableBox` and `clipFor`
stop at the parent's box), and places it in the space the parent's
raster is drawn in — layout moved every box inside a part by the part's
translation, so a part's `translation` is its own and its parents', and
a child's `rect` and `clip` are the document's less its parent's. The
presenter hands a parent's paint the keys of the parts it lifted inside
it, which it leaves out (`_holesOf`), and paints it again when they
change; the element hears which are lifted only after that paint, so
the knowledge has to be the presenter's. An element and its `::before`
are two lifts like any others: the pseudo-element's box is in the
element's, so it goes in the element's layer, where the two had gone one
at a time and a button that pulsed with a spinner in its `::before` kept
both on the document's clock.

**A box whose animation no layer carries, inside a part, is a part of its
own, which the document's clock repaints** (`clockedLiftOf`,
`Lift.clocked`). A deck's slide coming in grows a progress bar across its
top, a `background-size` in its `::before`, and each of the bar's frames
painted the slide's whole raster again: some 1.4 s of rasters over four
changes of slide in a pane, which is now 0.3 s. Such a part has no
animations, is offered only inside a part already made, a few at most
(`MAX_CLOCKED_PARTS`), and stays out of `_liftedTargets`, so its frames are
the clock's. Two things are load-bearing. **A restyle in place repaints the
nearest lifted part around what it restyled, and no other**
(`_liftedAround`, `_partGens`): a part around it leaves its box out of its
raster. `_spriteGen` stays for what can change any part — an image, a
layout, a scroll — so **anything new that changes what a lifted box draws
by a restyle bumps the part's generation**, and anything that can reach
past it bumps `_spriteGen`. And **a lifted box's own fade or turn is no
change to its raster** (`carriedChange`): a pseudo-element's frame restyles
its element, whose transitions come to where the document has them, and
counted, the bar's frames painted the slide again all the same. The part
is still made again (`_partMoves`, in its stamp and not its `version`),
since a part inside it is placed against where the document has it: kept,
the bar was placed against where the slide's part had been made, and
jumped about as the slide came in.

**A transition is lifted as an animation is.** Its frames are sampled
from its start to its end, a track for the opacity and one for the
transform's fields (`liftOf`), each on a fork of its own: a fork runs a
transition to its end and keeps it there, so a track that began earlier
would find it over. It is offered in its delay too, since the bridge fills
a delayed animation backwards and the layer holds where it starts, as the
transition does. A transition is never changed but replaced, and its
`serial` is the track's id, so one turned back is a new animation on the
layer from where the old one had come to. The restyle that turns it back
is in place: the opacity is named in `will-change` on both sides of 1, and
the paint order is what it was (`hoverChange`).

**A box's shadows in transition go on a layer of their own, and the box
stays the document's** (`shadowLiftOf`, `shadowPartOf`, react-x11's
`Sprite.shadows`). A card's hover changes its border colour and its shadows
together, so the box cannot be lifted, but its outer shadows can: they are
a part with no `paint`, sampled from the timeline as a transform is, and
the document leaves them out of its paint (`PaintOptions.shadowless`) and
out of a box's ink (`_inkOf` answers its border box). **Anything new that
reads a box's ink, or paints its outer shadows, asks `shadowless` first**,
or a frame repaints the whole glow the layer already shows. The keys are
apart from `_lifted` (`_offeredShadows`, `_shadowsLifted`): a box whose
shadows are lifted is no hole, and its clock runs.

**A box out of the plane is lifted with its whole 4×4, and one that is
still is lifted too.** A part's matrix is then each frame's `matrix3d()`
about the depth of the transform origin, seen in the perspective the
document sees the box in, about the point the layer turns about
(`solidFrames`); core takes it in device pixels and hands Core Animation
points (react-x11 2.39.0, react-x11#859). A box the document draws
through a projection and whose own animation is not under way is a part
with none (`stillLiftOf`), because on macOS the document draws it a tile
at a time, and CoreGraphics' medium interpolation resamples the whole
surface a tile is cut from for each one, at every paint that reaches it:
Zen Garden 219's tilted sidebar was most of every frame there, and a
browser gives every box with a 3D transform a layer anyway. One a scroll
or a view drives goes over the same way (`scrollLiftOf`): the document
restyles it, and the layer takes the matrix of that restyle; it stays out
of `_liftedTargets`, so its frames are the clock's. A part out of the
plane is cut to the pane, and to the side of a sticky header painted
over it (`_cutTiltedPart`): the header is as wide as the pane and meets
its scrollbar, which a part keeps clear of, so the presenter turns the
header down and with it every earlier part the header overlaps. Cut to
below the header, chrome.dev's teaser cards stay on a layer while they
pass under the site header. The cut leaves a few device pixels, so the
padded extents the presenter tests do not meet. A live
ancestor refuses a lift, but one whose animation a scroll drives does
not: the stack of those cards stays live for as long as a scroll can
still turn them. Three
things are load-bearing. A part out of the plane is a layer of the
window's alone (`liftableBox`'s `within`): in a parent's layer it would be
seen in the parent's plane, which a perspective outside the parent does not
move with. A box that shows its back under `backface-visibility: hidden` in
any frame stays the document's, since a layer draws the back the document
leaves undrawn. So does a box that holds a 3D rendering context or is
sorted in one (`preserves3d`, `threeDParent`): a layer is a flat picture of
the box turned whole, which sorts nothing by depth and hides no back its
turn shows, and a card whose `preserve-3d` box turned round on one showed
its front mirrored. And the boxes a tree turns out of the plane are found by a
walk, once a tree and only where the builder saw one (`BoxTree.tilted`);
a restyle in place that turns a box in or out sets the flag and drops what
was found (`_tiltedKept`). **Anything new that can turn a box out of the
plane without a build does the same**, or the box is drawn a tile at a
time with a layer to be had.

**What the document paints over a part out of the plane goes on a layer
too, and a part is painted again only where what it holds changed.** A box
painted after such a part and within its reach would keep it in the
document, so it is made a part of its own with no animation (`overLiftOf`)
and its layer stands over the other's, as Chrome gives an overlapping box
a layer: 219's preamble hangs over a corner of the sidebar
(`coverersAfter`, the walk `paintedAfter` shares). All of what is over it
or none, no more than `MAX_OVER_PARTS`, none larger than what shows the
document, which would be a raster as large, and never for a part in the plane,
which the document draws as cheaply as what is over it — the badge over a
fading card stays the document's — but for one a scroll drives (below). And a part's `version`, which a
presenter paints its raster again for, survives a build a frame made for
boxes laid out apart, where none of them is the part's element, inside it
or around it (`_quietBuild`, `repaints`): the marquees beside 219's
preamble repainted its layer at every frame before. A root of that build
inside a lifted part claims nothing of the document's — its ink is a hole
— and asks for the frame that paints the layer instead (`spritesChanged`).
**Anything new that builds the boxes again and can say what it changed
records it the same way**, or every part on a layer is painted again with
each build.

**A box a scroll drives in the plane goes on a layer too, where all a
scroll moves of it is what a layer carries** (`scrollLiftOf`'s `inPlane`).
Each frame of one restyles it and repaints its ink where it was and where
it is: chrome.dev's hero is a sticky stage of a dozen large pictures a view
timeline turns and moves apart, and its every step of a scroll repainted
the window, 50–120 ms on a Mac. On layers, the paint and the rasters come
to some 15 ms. Five things are load-bearing. **What a scroll drives is
found by `scrollDriven`, never `live`**: a scroll-driven target is live only
in the frame after a step, so asked by `live` its part was given back at
every other frame, a flash of the bitmap each time — and `scrollLiftOf`
asks `drivenByScroll` alone, for the same reason, of a 3D part as well. An
element with an animation on the clock beside it, or a transition under
way, is the document's (`clockMoves`). **Such a part is cut to the pane,
and to what an opaque band of a box painted after it hides, and to nothing
else** (`bandCut`, over `opaqueWithin`): left reaching past the pane, over
its scrollbar, the presenter turned it down and gave back the parts under
it, and asked for another frame to decide the same, a thousand frames in
ten seconds; cut to the largest piece beside a coverer (`cutAway`), what
the cut left out was shown by no one, and the page's red star went
missing. **A 3D part is not cut by such a part**, which is a layer over it
(`_cutTiltedPart`'s `layers`), or the tilted banner under the pictures was
cut to nothing. **A part's raster is painted again only where what it
draws changed**: a box inside it whose style is a new object field for
field the same keeps it (`spriteChange`), where an anonymous block took a
new style at each of its element's frames; and a sticky box the pane's
scroll moves makes the parts in it again where they are, raster kept
(`_partsMovedWith`), where it painted every part's raster again
(`_spriteGen`). **A part's cache key holds where its box is**, or one the
scroll held moved under a part kept from where it was. A layer is a raster
drawn at the box's size and transformed by the render server, a second
resampling, so edges and fine textures differ from the document's by a
level or so: check a change here against a run with `sprites()` turned off,
screenshot to screenshot, settled and mid-scroll.

**A sticky box the viewport holds, with a part in it, is a part of its own,
and the parts in it go in its layer** (`heldLiftOf`). Its pin made every
step a repaint of the window: chrome.dev's hero stage is held over the
whole viewport, and only once it is a layer does the scroll blit copy what
is under it (`_heldRects` leaves a lifted one out). Its raster is what the
viewport shows of it (`Lift.bound`, from the box's corner, so it is the
same while the box is held), since a held box's ink can reach far past the
pane. Five things are load-bearing. **The presenter lifts a part inside
another only where it stays in the other's raster**, so a part in a held
one is clipped to that raster and to what cuts it, the header's band
among them, or it is turned down. **The parts in a layer are asked from
the last painted down, as the top ones are** (`offer`'s `kids`): asked in
the order they were made, a picture painted under another kept neither on
a layer. **A part out of the plane may go in a held part's layer**, which
only moves flat with its box (`liftableBox`'s `flatWithin`), its
perspective conjugated about where its origin is in the document
(`solidFrames`' `px`, `py`). **The held boxes are placed against the pane
before the parts are made** (`_placeAgainstPane` in `_offerSprites`), and
**a part is placed from the element's corner for the offsets the pane has
now** (`_scrolledOrigin`), never `abs`: the presenter asks between a
scroll and the pass that moves `abs`, and between it and the paint that
places the held boxes, and either way a held layer was a step of the scroll
off and then put back, a stutter at every step. And **a restyle in a held
part that is no part of its own paints the held part's raster again**,
which is a viewport-sized raster: a filtered picture in chrome.dev's hero,
which no layer can carry, does so at every step.

**A custom highlight's style is worked out as it is painted, and on ntk
its text is drawn again, never cast.** `BoxTree.highlightStyler` asks the
cascade for an element's `::highlight()` when a paint first lights it, so
what that style reads — a container's size, a rule a told change turns on
— is no element's, and nothing restyles for it: the paint sizes every
container first (`Cascade.sizeContainers`), and both move
`highlightGeneration`, which drops what the styler kept. **Anything new a
highlight's style comes to read moves it too.** Its colour, and its
shadow, are drawn from a copy of ntk's layout whose runs are cut at the
highlight's characters (`cutRun`, `inColours`, `onlyOf`), since ntk's text
shadow sets each run on a whole pixel and a cast glyph came out a pixel
aside; other engines cast, clipped to the bands.
A highlight's background is handed to paint as a colour a context takes,
never `currentColor`: the cascade works it out with the highlight's own
colour, the originating element's where no highlight up the chain sets one
(`highlightBackground`), and keeps the colour as it computed
(`backgroundWaits`) for a highlight that inherits it to work out again with
its own. **Anything new a highlight hands paint in a colour goes through
the same**, or `ctx.fillStyle = 'currentColor'` throws and the document is
drawn blank.
The viewport is one of what a highlight's style reads: a `vw`, and a `cqw`
with no container around it, are its, so a move of `viewportWidth` or
`viewportHeight` moves `highlightGeneration` (their setters), or a frame
resized under a highlight drew its underline at the old size.
`::highlight(*)` is a set of rules every custom highlight takes beneath
its own (`UNIVERSAL_HIGHLIGHT`, `_matchHighlight`), filed at one type less
specificity than it is written with, since it counts none: a
`::highlight(foo)` before it in the sheet still wins. **Anything new that
asks for a custom highlight's rules goes through `_matchHighlight`**, or a
highlight no rule names is drawn as text with no look, where the universal
rule gives it one. `::highlight(\*)` is the highlight named `*`.
A highlight's band, the selection's as much as a custom one's, has each of
its four edges snapped to the pixel (`selectedIn`, `selectedBands`), as an
inline box's background has: a width rounded up from a rounded left ran a
column past the same text's background in a span, and every reftest that
draws a highlight's reference as one failed by that column.
A highlight's underline is the element's own in all but its style, so it
leaves out the glyphs it crosses by the text's `text-decoration-skip-ink`
(`paintHighlightRules` hands `paintRunRules` the gaps the element's rule
has): drawn unbroken, it ran through every descender, and every reftest
that draws a highlight's underline as an element's failed by them.
**Anything new that draws a highlight's rules draws them as
`paintTextRules` draws the element's.**
A `::selection` draws its `text-decoration` as a custom highlight does,
over them all (`selectionStyle` keeps a `decoration` as `highlightStyle`
does, and `paintHighlightRules` takes the selection last). A rule that sets
lines and no colour leaves the colours a paired default's (3.3.1): at the
root of its chain the style says `palette`, and `paintSelection` fills the
palette's band there, where a style with no background drew none. **Anything
that reads a selection's colours where its style is not null asks
`palette` first.**

**`::target-text` is a highlight like the page's, and the fragment
directive is nobody's URL.** The text a `#:~:text=…` names
(`text-fragments.ts`) is lit through the same `_litRanges` as a page's
`CSS.highlights`, its rules kept among theirs under `TARGET_TEXT`, a name
no `::highlight()` can write, and the UA sheet styles it — so
`Cascade.hasHighlights` holds in every document, and a gate that asks it
has to ask whether there is anything to light as well. And the directive
is taken off before anything reads the fragment: `_updateBase` splits it
(`splitFragment`) before it finds `:target`, and `DomHost` drops it from
the URL a page's `location` reads. **Anything new that reads `baseUrl`'s
fragment splits it the same way**, or `#sec:~:text=a` names an element
called `sec:~:text=a`.
The `baseUrl` prop is the URL the document was loaded at, and a host need
not follow its fragments: the conformance runner does not. So where the
page's script goes to a fragment of its own document (`location.hash`,
`location.href = '#…'`), the facade takes the directive off the URL it
commits and tells the host the fragment it went to, directive and all
(`fragmentShown`), and `_updateBase` goes by that over the prop's for as
long as the document is that one. **Anything new that moves the page's
document to a fragment of itself tells `fragmentShown`**, or `:target` and
`::target-text` stay at the fragment it was loaded with.
The UA sheet's `Mark` and `MarkText` are a paired default (CSS Pseudo 4,
3.3.1): where an author's rule sets the colour or the background, both of
the UA's go (`highlightStyle`, at the root of the chain), so a background
alone leaves the text in the colour of what is under it — a custom
highlight's, or the element's — where `MarkText` drew over it.
A host that follows its session hands back the address the session keeps,
which has no directive: `baseUrl` that is the one it was given with only
the directive taken out is that address, and the directive stands
(`_directiveUrl`). Taken for a new one, every directive a tab was opened
with was forgotten before its parse ended, and nothing scrolled.

**A text directive scrolls a document as it loads only where URL Fragment
Text Directives, 3.5.4, says it may** (`DomHost._textDirectiveScrolls`,
from the `textFragment` op): HTML or text, in no frame, behind a user's
activation, and sent by a document of its own origin or into a window
with no opener. What it goes by is seeded by the runner
(`DomHost.textDirective`): a navigation the session planned hands on what
its document had (`SessionPlan.textDirective`, `_sendTextDirective`), its
own activation or the one it arrived with and spent nothing of, which is
how a client-side redirect carries a gesture on once; a window's opener
hands on `popup.source`, and a tab the document it was opened from
(`HtmlScripts.sentBy`). None of those is the host's own navigation, which
may. So **anything new that sends a window somewhere hands the host its
source** (`tabSource` for a tab), **and anything new that plans a
navigation in the session carries `_sendTextDirective`**, or a page with no
gesture behind it scrolls another origin's document to the text it chose.
A window's making spends the activation, `noopener` or not, so the source
says what the page had before it was spent. `Document-Policy:
force-load-at-top` keeps the document at its top as it loads, its element
fragment's scroll too (3.5.5): the op answers -1.

**A highlight registry is its window's, and the host is told once a
task.** The page's `CSS.highlights` and each frame window's (`CSS` is in
`OWN_PER_WINDOW`, `registryFor`) are in `highlightRegistries`, and
`sendHighlights` tells the host each one's ranges with its document's id,
from a microtask `highlightsChanged` queues: a search that adds a thousand
matches one at a time sent every range a thousand times. The host keeps
them by document (`_highlightSpecs`) and hands each to the `<Html>` that
draws it, its ranges in another document left out. **Anything new that
changes a highlight or a registry calls `highlightsChanged`**, and nothing
reads them back from the host in the task that changed them: what a page
asks of them, `highlightsFromPoint`, is answered in its realm. A
highlight's `getComputedStyle` is not the painter's styler but
`Cascade.highlightPseudoStyle`, down the flat tree and with no UA rule in
it (the UA's look is a paired default, CSS Pseudo 4, 3.3.1): the two are
asked different questions, and one built on the other came out with
`::target-text`'s `Mark` on every element under the root.

**A `::before` or an `::after` of `display: contents` is an inline box
nobody can see** (`contentsStyle`): the inherited half of its style and its
`content`, which is what Blink and WebKit make of one. It is not nothing, for
three reasons, each found by a probe of all three engines. An empty one is an
item of a flex box and takes a cell of a grid, where text handed to the box
around it would be no item. A line is as tall as the inline box's font and
line height say: text handed on is what a `display: contents` _element's_ is,
and its `line-height: 50px` comes to 20 here where it is 50 in Chrome. And
everything that finds generated content finds it by its box (`GENERATED_FROM`,
`COUNTER_READS`). What the inherited half leaves out is what such a
pseudo-element has no box for: `position`, `float`, padding, a transform, its
opacity and, since a box is what counts (CSS Lists 3, 4.5), its counters.
`decorate` does nothing for `display: contents`, or its own decorations would
reach that half. **What a pseudo-element runs and starts reads
`generatedStyle`**, never `box.style`, which has less than it does: its
animations, and what a transition starts from.

**A `calc-size()` reads as it was written and is laid out from numbers**
(`css/calc-size.ts`). A style keeps each size's keyword and length as it
would for any size, and beside them a `SizeOf` (`widthSize`, `minWidthSize`,
`flexBasisSize` and their kin): `size` scaled and `plus` added, or the
calculation itself where a function has `size` in it (`sizeAt`), and always
its text, since a page reads the tree it wrote, which no two numbers say. A
form that needs no box has its length in the size's field, and the `SizeOf`
says only how it reads, so **anything that works a size out from a `SizeOf`
asks that the field is `auto`** (`sizedWidth`, `finishHeight`), and
**anything new that takes a size from a keyword does what `sizedBy` makes of
it**, or `min-width: calc-size(fit-content, size + 7px)` comes out as the
keyword alone. A check that a box's width is simple asks for the `SizeOf` as
well as the keyword (`hasWidths`, `exactContribution`, `readsPercentBase`):
`auto` beside a `SizeOf` is no `auto`. `test/html/calc-sizes.ts` is
Chromium's answers over one document; regenerate it, do not write it by
hand, and leave out of it a box that comes out right whatever the code
does. A height's limit of a keyword is the content's, which only
`finishHeight` has, so `clampHeight` is handed it there and answers without
that limit everywhere else.

**An inline element's opacity is in the colours its text is set in.**
What an inline box holds is drawn on its block's lines, and a paragraph's
text is one batch of glyphs, so the fade of the inline boxes around a run
goes into the run's colours where the run is made (`collect`, `fadeRun`).
**Anything that makes a run again folds the fade in again** —
`restyledRun` and `firstLineColour` for a first line, `reinked` for a
restyle in place, which compares a run with what its style makes, fade
and all, and re-inks every run under an inline box whose opacity changed
— or that text is drawn at full strength with nothing failing. What else
is on the lines is faded where it is painted (`inlineFade`), and none of
it may be text faded through the context's alpha, which ntk's glyphs do
not take (`fadesGlyphs`).

**An inline element's filter is lent to what stands outside its lines**
(`lendFilter`): a block that broke it and a float in it are painted by
their own boxes, so each takes a style of its own with the filters of the
inline boxes around it at the end of its list, as the boxes are built, the
way a broken block takes the opacity (`FADED_BLOCKS`). No restyle of the
inline box reaches them, so **a restyle in place that changes the filter
of an inline box that lent it builds the boxes** (`tookFrom`), as one that
changes the opacity of one a block broke does.
And **where the inline box places something positioned, nothing it holds is
lent its filter** (`placesOutside`): what it places is its own layer, and a
block or a float lent the filter is a stacking context of its own, a layer
of what is around the inline box, painted after it and over what it
places. A block lent one drew its red over the green fixed box the inline
box placed (WPT's css-break/out-of-flow-in-multicolumn-089), and was the
fixed box's containing block, where the inline box's first piece is.

**`reinked` compares each run with what its style makes, and refuses where
it is not**, which builds the boxes, so three runs are read for what they
are. A layout is made again once a layout and span map (`relaid`), never a
layout alone: the layout cache hands texts alike one layout, and the slides
of a deck each had a "← Back" set in the same transparent one, so the slide
shown took a hidden one's answer and its button was drawn transparent until
a build. A `<br>`'s run is its line feed and its face alone (`collect`),
compared by its face. And text set in the style of a box an anonymous one
is in, a grid or a flex `::before`'s generated text, takes that box's new
style. **Anything new that makes a run with fields its style does not give
it says so to `reinked`**, or every restyle of what holds it is a build.

**An inline box an inset moves is a layer, and its lines are painted a box
at a time.** A positioned box paints after the flow (CSS 2.1 Appendix E, step
8), and an inline box has no paint of its own: what it shows is on its block's
lines. A box with an inset has its text laid out apart from the text around
it (`collect`), and a line paints a batch a layout, so that much can be
lifted out: such a box is `layered`, on its context's list like any
(`paintsApart`), `LINES_APART` says what of a block's lines is whose, the
block's paint leaves that out through `LinePart.skip`, and the box paints it
at its turn (`paintApart`). The hit test walks the same lines the same way
(`walkLines`), so a word is under the pointer in the context of what paints
it. A span held at the top of a list had the paragraphs under it drawn over
it, and a label moved at all went under an absolute box before it. Four things
are load-bearing. **Anything new a line draws goes through `paintLinePart` and
honours `skip`**, and anything new on a line that is a box's goes in
`noteLinesOf`, or it is drawn with the flow, or twice. **A layer is culled by
its own ink**, and a box's text is on no walk of it, so `apartReach` says
where it is drawn: anything new a layer draws on its lines joins it, or a
repaint of that strip draws what is under it. **What a layer has on its lines
is painted ahead of its own paint, not in it**: the fade is in the colours of
its text (`inlineFade`), and a group would fade it twice. That is also why a
box in a faded inline box is no layer. And **`LINES_APART` is made as the
layers are gathered**, so anything new that turns a box into a layer or out of
one in place goes through `stackLayers`, as an opacity's `diff.order` does.
A `z-index` gates it as an inset does: at -1 a span was drawn over the
background it belongs under. What the gate leaves out is deliberate: a box with
every inset and its `z-index` `auto` is in its paragraph's one layout, and joshwcomeau.com has hundreds of them, each
holding an absolute box. Lifting those out takes laying them apart, a line at
a time, for a box that moves nowhere, so one still goes under an absolute box
before it, where all three engines draw it over.

**A template's content is one list with the template.** The parser and
`innerHTML` put what a template holds in its `children`, which no page walks,
and `content` is a fragment over that same array (`templateContent`), made the
first time a page asks. So the array is never replaced, only changed in place,
and what reads a template — its `innerHTML`, a serialization of what it is in, a
clone — reads what a page left in its content. Made as a copy, it was what the
template held the first time, and from the second time on Vue moved nothing out
of the one `<template>` it keeps for its static trees. **Anything new that puts
a template's children somewhere else takes `content` with it.**

**A node is written as HTML by HTML's own algorithm** (`serializeHtml`,
`scripts/serialize.ts`, HTML 13.3), for `innerHTML`, `outerHTML` and
`getHTML()`. dom-serializer, which this was, wrote an empty SVG or MathML
element `<svg/>`, left `<` and `>` in an attribute's value, wrote a
`<noscript>`'s text as it is wherever it was and a processing instruction
as `<data>`. A `<noscript>`'s text is raw only where scripting is on for its
document (`_htmlWriter`: the realm's own or one a frame shows, and never in
a template's content), and an SVG or MathML attribute the parser lower-cased
is written in its case (`ADJUSTED_FOREIGN_ATTRIBUTES`). **Anything new that
writes a node as HTML for a page goes through `serializeHtml`** with the
writer `_htmlWriter` makes of the node, never through `DomUtils`' HTML.

**A shadow tree is built where a browser's parser builds it, and drawn
through the flat tree.** The handler attaches a declarative shadow root as
the parser meets its template (`Handler._shadowRoot` in `dom.ts`), so the
DOM is a browser's: the host's `children` are its light children, the tree
hangs off it (`shadowRootOf`), and every walk by `children` — the scan, the
forms, `getElementById`, `:first-child` — stays in the tree it started in,
as the DOM's own walks do. What is drawn is `flatChildrenOf`. Three things
are load-bearing. **Anything that inherits, hovers or is within goes up by
`flatParentOf`, not `parent`** — the builder, a restyle in place's parent
style, the hover chain, `:focus-within`, the Tab order: from the top of a
shadow tree `parent` stops at its root, and from a slotted element it skips
the slot. **A rule is filed under its tree** (`IndexedRule.scope`) in the
one set of indexes, the trees whose sheets read alike sharing one set of
rules, and a sharing key says which tree an element is in and which it
hosts: a `<b>` assigned to a slot in one card and the `<b>` that slot falls
back to in another have parents of one key, and are styled by different
trees' rules. And **between trees,
context decides before specificity** (`byCascade`): a candidate carries its
tree's depth, which in a document with no shadow tree is 0 everywhere, so
that document orders as it always did. The rules at a tree's edges —
`:host`, `::slotted()`, `::part()` — are not in the indexes a restyle in
place asks, so one that tests the pointer or the focus builds the boxes
again on a change of it (`Cascade._noteEdge`); and they are compiled as the
sheets are read, so the cascade's css-select adapter exists before the
first sheet does. **What changes a slot's assignment and no node's place —
`assign()` — tells the view as a shadow tree attached does** (`assignSlot`),
or the flat tree drawn is the one before it, its fallback and all; and what
the parser puts in a host or a shadow tree goes through `_slotsMoved` as a
script's insertion does (`parserInserted`), or its slots hear no
`slotchange`.

**A `:has()` in a `:host` compound asks what the host's shadow tree holds**
(`_hostHas`, Selectors 4, 3.6): `:host:has(> .c)` is a child at the tree's
top, and no `:has()` alone matches the featureless host. So the walk up
from a change for the `:has()`s it answers goes on from a tree's top to its
host where an edge rule is in force (`spreadAnchors`' `crossing`), and an
edge rule's `:host-context(X)` is read for its keys as `:is(X *, X)`
(`hostContextAround`): read as `:is(X)`, its anchor asked the host for an X
an element around it has. **Anything new that walks up from a change for
an edge rule goes on to the host the same way.**

**A rule's text stands alone.** A `<style>`'s rules are kept as text and
written back as the element's text, one after another (`_writeSheets`), and a
constructed sheet's are joined the same way, where a browser keeps rules parsed
and what one leaves open ends with it. So `cssRulesOf` closes what a rule leaves
open in its text: a string, a comment, its brackets. **Anything new that keeps a
rule's text goes through `cssRulesOf`**, or a rule with a broken string holds
every rule after it with no error anywhere: emotion inserts Grafana's global
styles a rule at a time, one had a form feed in a string, and the 246 rules
after it were lost, `.grafana-app` among them, so no dashboard had a height.

**A rule's place is part of whether it is one** (`keptRules`,
`checkPlacement`). An `@import` stands only before every rule but other
imports and `@layer` statements, a `@namespace` only before every rule but
imports and namespaces, and neither inside another rule; one anywhere else
is in no `cssRules`, and `insertRule` refuses to put one there, as CSSOM
6.4.2 has it. **Anything that lists a sheet's rules, or maps a page's index
to the host's, asks `keptRules`**, never `droppedRule` alone, or an index a
page edits by lands on another rule.
What CSS Syntax 3 makes no rule of is in none either: a `<!--` or a `-->` where
a rule starts is nothing (`cssRulesOf`), a qualified rule that starts as a
custom property's declaration, `--x:hover {}`, is consumed and dropped
(`CUSTOM_RULE`), and in a style rule a nested rule whose selectors do not parse
relative to it, or a run of declarations none of which a property takes, is
not listed (`keptRules`' `inStyle`). At the top of a sheet a style rule whose
selectors the cascade's parser refuses is no rule either (`selectorTaken`, over
the host's `selectorValid`, which asks `selectorList`), and `insertRule` refuses
it as the host's `sheetInsert` does. So **what `cssRules` lists and what the
cascade styles by are one judgement**: anything new the parser takes or refuses
in a selector moves both. A name with a vendor's prefix is a pseudo only where a
browser has it (`knownPseudo`: `VENDOR_ELEMENTS`, `VENDOR_CLASSES`), but for a
`::-webkit-` pseudo-element, which is one whatever it names and matches nothing
(the Compat Standard), so a list with one in it stands and a page's query of one
answers nothing; `:-khtml-drag` takes its list with it.
**An `@page` block is read by the host's `page` kind** (`pageDeclarations`,
`withPageDeclaration`), never by `declarationsIn`: `size` is a property as well
as a descriptor, and as a property it takes no page size, so a block read as a
style rule's drops `size: a4`. An insert the sheet's `insertRule` hands to the
host checks its rule first (`oneRule`) only for the at-rules it names, `@page`
and the page-margin rules among them: **an at-rule `droppedRule` refuses joins
that list**, or `insertRule` takes what `cssRules` will not list.

**A rule list is kept, and its rules with it** (`syncRules`, `detachRule`).
Rules are their texts, made into objects as a page reads them, and a list
of rules is `[SameObject]`: a sheet's `cssRules` and a group rule's are the
same list after an edit, its items made again from the texts with each rule
whose text is still there kept as the same object, in order, and each that
is not let go of, its `parentStyleSheet` and `parentRule` null, and its own
rules' with it. **Anything new that changes a sheet's rules goes through
`syncRules`**, never `_list = null`, or a page holding the list reads the
old rules, and a rule it holds of the old ones still says it is the
sheet's. `replaceSync` makes every rule new, as CSSOM has it (`fresh`).

**A block CSS Nesting reads is a rule's own declarations, then its rules and
the runs of declarations after them** (`blockPartsOf`, over the parser's
`blockParts`; CSS Nesting 1, 3.2): a style rule's block, one nested in a
style rule, and an `@scope`'s, whose declarations are all runs. A run is a
`CSSNestedDeclarations`, its text marked with a `;` before it, which no rule
starts with, and a style rule's `style` is its own declarations alone.
Three things are load-bearing. **Anything that writes such a block back
writes the own declarations first and the items `unmarked`** (`setRules`,
`ruleStyleOf`), or a run comes out twice or as its mark. **A nested rule's
edit reaches its parent's text** (`replaceRule` through `putRule`), and a
rule put back in its sheet re-attaches what it holds (`reattachRules`): its
`deleteRule` let them go, and the next edit of one went nowhere. And **a
grouping rule serializes as CSSOM writes it** (`groupText`): its prelude,
and each rule it holds on a line of its own as written, which no engine
indents again; a style rule its own declarations on its line where it holds
no rule. A run first in a style rule cannot be told from its own
declarations in the text, so one inserted there reads back as them. And a
rule a style rule's block may not hold — a nested rule whose selectors do
not parse, an at-rule no group rule's — is dropped as it is read and splits
no declarations, so what follows it is the run before it still; an `@page`'s
declarations are read past its margin rules and any other at-rule the same
way (`pageDeclarations`).

**A `CSSCounterStyleRule` reads its descriptors by the OM's grammar, and
the cascade by the renderer's** (`counterStyleDescriptorText`,
`counterStyleRule`). The two differ on purpose: an image is a `<symbol>`, so
`symbols: url(a.png)` is a value a page reads back, and the cascade, which
draws no image in a counter, takes the descriptor for none. A setter writes
the rule again in its sheet (`replaceRule`), which is the restyle, and does
nothing where its grammar refuses the value, where `system` would change its
algorithm (`fixed 3` is `fixed`'s, `extends` any style's), or where a rule
that counted would count no more (`counterStyleDescriptorsWork`). **Anything
new a descriptor takes goes in both**, or a page reads back what nothing
draws by, or the other way round.

**A constructed sheet's `url()`s resolve against its own base URL**
(`CSSStyleSheet`'s `baseURL`, `_base`, `hostSheetText`): a CSS module's is its
response's URL after any redirect (`LoadedModule.url`), and the rules a page
reads back are as written, with only the text the cascade is handed resolved
(the `cssAbsolute` op). So **anything new that hands the host a constructed
sheet's rules goes through `hostSheetText`**, or its images are looked for
beside the page.

**A sheet a shadow root adopts is the tree's last sheet, and the host has it
once.** `root.adoptedStyleSheets` is the document's array (`adoptedArray`,
`setAdopted`), but where the document's reaches `<Html>` as the `stylesheet`
prop, a root's stays with its tree. The realm numbers a sheet as a root first
takes it and tells the host its text (`adoptedSheet`, once an edit, however
many roots hold it) and each root the numbers it holds (`adoptShadow`, only
where they moved), and `ShadowRoot.adopted` is one `AdoptedSheet` for all of
them. `facts()` reads them after the tree's own sheets, so from there they
are a `<style>` in the tree: trees that adopted one sheet are one set of
rules (`_sheetsKey`), a Lit element's second instance makes no cascade, and
what a change reaches is the host and what it holds (`_sheetsAdded`). Lit
looks for `adoptedStyleSheets` on `Document.prototype` alone and then sets it
on every root it renders, so a root that takes the sheets and does nothing
with them drops a component's styles with no error. Three things are
load-bearing. **Anything new that changes what a constructed sheet says ends
in `readopt`**, which is why `disabled` is an accessor, or the roots holding
it read what it was. **Anything that changes `adopted` tells a `shadowRoot`
record**: `touch` is what makes the next scan a whole one, and a scan
extended from the last (`_extendFacts`) keeps the text it read. And **an
adopted sheet's `source.element` is null** (`SheetRef.constructed`): its
ref's `element` is the host, since an import is asked for by an element, and
a developer's tools read a `<style>`'s text off the element they are given.

**A style worked out is kept by what it was worked out from, across builds**
(`Cascade._computedFor`): its parent's style, the rules it matched, its name
and its attributes, the scale and the page's scheme. A build's sharing starts
again at each build, and a list a script fills a row at a time — TodoMVC's,
new elements after every action — had each kind of element in a row worked
out at each: a fifth of building the rows. Four things are load-bearing.
**Only a style that read nothing else is kept**: none noted as reading the
viewport, the root's font, a face or a container, none that read an
attribute through an `attr()` (`_attributeRead`: one in a `style` attribute is
no rule's, so the `data-*` attribute it reads is in no key, and WPT's
attr-pseudo-elem-invalidation read a style from before its change), none that
animates, one with transitions only for an element new to the document under
no `@starting-style` rule, and of no element `_keepsNone` names, whose style
reads its state or what it holds. **Anything new a style's computation reads
of the element or the document joins the key or `_keepsNone`**, or a row
takes a style of another. **An element is handed a copy**
(`copyComputedStyle`), since what is kept by a style object —
`pseudoStyleFor`'s, whether a seed came out as it was — takes the same object
for the same element and moment, and a kept parent's copy is looked up by the
style it was copied from (`_copiedFrom`). And **what changes the tree's
styles where they are drops what is kept** (`facesChanged`), or a style
kept only here keeps what they changed.

**A read of an element's style or box from a page's script costs a
lookup.** `_boxOf` finds an element's first box by the tree's index of
first boxes (`_firstBoxesOf`), and a box a drag set aside, which the index
holds and no walk from the root reaches, by the walk; and `_styleOf` keeps
the style it works out for an element nothing draws (`_unboxedStyles`)
until the tree, the cascade, the document's nodes (`treeGeneration`) or
what the boxes were styled and laid out as (`_geometry`) moves. Apple's
product pages read `getComputedStyle` and `offsetTop` tens of thousands of
times a load, of their closed dialogs' contents a property at a time, and
the walk and the styling were a third of what their script took.
**Anything new that changes the style of what nothing draws without moving
one of those drops `_unboxed`.** And `_styleOf` asks the tree before it works
anything out, so a style a build would have dropped reads as though it still
held: **anything new that takes an element out of what a build styles takes
its style with it, and those of its shadow trees** (`forgetStyles`). A host
moved into a `<g>` kept the style of everything in its tree, and what a slot
took there inherited from it.

**A video is core's `<video>`, mounted over the box, and never drawn
here** (`media.ts`, `videos.ts`; core's `docs/architecture/video.md`, 8.2).
The control rule again — a drawn video is a picture of a video — and the
same seam a host answers everything else through: `onResource` is asked
for each source as `kind: 'video'`, and answers with a `src` the platform's
player opens or a `VideoFrames` sink it feeds. The document lays the box
out and paints its poster as before, and the player, transparent until it
has a frame, goes over it, so nothing in the paint changes but the frame a
mounted video with no poster is not drawn in. Four things are
load-bearing. **What the document paints after the video over its picture
is painted again over the player, or no player is mounted**, the sprite
test (`coverersOver`, `crowded`), because a sibling over the document hides
what is drawn over the video. Up to four such boxes, cut by a rectangle, go
on a `<canvas>` after the player (`coversOf`, `paintCovers`), a box in another
counting as part of it (`separateCovers`, `MAX_COVER_LAYERS`), as a sprite's
coverers go on layers of their own (`overLiftOf`): GitHub's hero has a play
button in its video's corner. Each is painted as the document paints a
layer (`paintCover`), through its own matrix, opacity and filter — not
`paintLiftedBox`, which leaves those to the layer — and nothing around it
may group it with the video: a cover is a layer of a context the video is
in, so a box around it that fades or filters it fades or filters both, as
one group, which a player and a paint over it are two of. The canvas takes
no opacity of the video's for the same reason. A video in a box's flow —
diabrowser.com's hero, under a sticky dock with a blurred, faded halo in
it — is under what is painted after the box it is painted with
(`flowLayerOf`), and under what that box's flow paints over it, in any pass
(`flowMeets`), which keeps its poster. **Anything new the paint draws a
layer through goes through `paintCover` as well**, or a cover over a
player is drawn without it. Nothing of a player wholly under an opaque
canvas shows, so it is hidden and nothing is painted over it (`hides`): at the
end of Apple's scrubbed clip a WebGL canvas fills the window over it, and
paint over the player was twice the cost of the rest of the frame. **A box
that hides what is under it as a canvas does joins `hides`**, and
`canvasOpaque` says what of a canvas lets nothing through.
A video under anything else keeps its poster,
by design — but for a stream's, whose frames are the page process's: one no
player is mounted over is painted by the document from its newest frame
(`_streamPictures`), under its filter as a canvas is, and reports its own
size, which no player is there to say. **Anything new that refuses a
stream's player leaves it to `_paintStreams`**, which asks only
`_mounted`. And a page's canvases draw a stream's `<video>` from a frame the
host holds for them (`mdKeep`, `mdPixels`), held only once the realm has a
canvas (`noteCanvas`), since a camera's frames cost a copy into JavaScript.
**The walk asks what a later layer draws over the picture, not
how far it reaches** (`inkMeets`, the rule the next paragraph states):
taking a layer at its ink bounds, GitHub's empty box over its hero's video
and its header's hidden mega menu each kept the video its poster. **A
video's sources are chosen once** (`_videoChoice`), by their `media` where
the video is first shown, and again only where its sources change, as
HTML's resource selection runs once: chosen at each layout, a window
dragged across a breakpoint would start the video again. And **a mounted
player is one React element for its element and source**, cut, rounded and
faded by the boxes around it (`renderVideo`'s three boxes): a new element
is a new player, and the video starts again. The boxes fixed to the
viewport are asked about at each paint (`_publishMedia`), since a scroll
brings a header over a player and lays nothing out — those the document
paints after the element alone (`fixedOver`, by `paintOrderOf`), worked
out as the rects are laid out: a fixed box before a frame in the paint
order is under it, and joshwcomeau.com's like button, fixed beside its
article, hid every playground's frame it was inside.

**A box fixed over a video is a cover like any, asked at each paint**
(`fixedCoversOf`, `_fixedOver`). `walkPaintedAfter` leaves fixed boxes out of
`coverersOver`, since a scroll moves them against the video, and they cut the
player instead (`cutByFixed`), which is right for a solid band, a header. It
is wrong for what lets the video show or stands in its middle: YouTube's
embed fixes `#player-controls` over the whole player, and as they faded in
the picture went black with the video playing on. So what is not a solid band
across a side goes on the canvas over the player, in the order the document
paints it (`inPaintOrder`), and only what cannot be a cover is left to cut or
to hide. Three things are load-bearing. **What covers a player changes with
nothing laid out**, so it is decided in `_publishMedia`, at each paint, and
never in `_reportMedia`. **The canvas draws again with any damage that
reaches it** (core's `onDraw` runs at each repaint), so a fade over the same
rect needs no telling: anything that changes a cover claims its damage as
anything else does. And **a cover's rect is where the scroll has the box**,
and `paintCovers` moves the viewport to the canvas's origin, which is what
`atViewport` places a fixed box from.

**A video in a fixed box plays at the viewport, and what covers it is laid
out with it** (`MediaRect.atViewport`, `keptMount`'s `AT_VIEWPORT`).
m.youtube.com keeps its player in a fixed box and lays its controls over it
there: refused for being fixed, the page played a video nobody saw, and
placed with no covers it was refused again as the controls drew. Nothing
fixed moves against it, so `coverersOver` asks of the fixed boxes in the
same terms (`fixedExtent`), and the covers are decided with the layout,
not at each paint (`_fixedOver` skips it). Three things are load-bearing.
**A cover's rect is in one of two places, and `Cover.atViewport` says
which**: at the document's top for a player at the viewport, where the
scroll has it for the rest, and `paintCovers` clips from the viewport or
from the element by it. **`paintCover` places what is drawn at the
viewport from the viewport** (`drawnAtViewport`, as `paintLiftedBox` does),
since a box in a fixed one is no box `atViewport` moves. And **a cover of
such a player is at the viewport, or there is none** (`coversOf`): a box
the document scrolls under it is in no place a cover laid out once could
say, so it keeps the poster. Its controls are one box painted as thirteen
layers, a progress bar a part at a time, so a cap on covers counts the boxes
that are in no other cover (`separateCovers`), and the room left for the
fixed boxes over an in-flow player does too.

**What is painted over a canvas that changes at every frame is kept on a
surface** (`retainedForeground`, `RetainRequest`, `paint.ts`). A page's WebGL
hero is repainted whole at every frame, and what a frame reached was every
box over it: humanai.au's glow, vignette and text were 20 ms of a 40 ms frame
(the page behind it 1.5 — measure which side of the canvas the cost is on
before keeping either). The paint of a frame whose damage is within the
canvas draws what is behind it, the canvas, and a surface of what is over it,
the draws after the canvas being dropped (`stoppingAt`, set when the canvas's
`paintBox` returns). Six things are load-bearing.

- **Only where nothing else changed twice running.** `HtmlViewNode` keeps a
  clock (`_retainGeneration`) that moves at every claim for a repaint that is
  not the canvas's own (`canvasChanged` sets `_canvasClaiming` around its
  repaint), and the paint compares it, the canvas's place and the tree; a
  claim for a part of the document is kept (`RetainedForeground.dirty`)
  and made again in the surface (`paintAfter`: cleared, cut to the part),
  anything else is all of it. **Anything new that repaints the document
  without going through `invalidate` has to bump the clock**, or the surface
  shows what it was.
- **The surface is made from the same walk**, over nothing, with what is
  before the canvas dropped and every box that does not hold the canvas left
  unpainted (`SkipUntil.path`), so its groups and kept surfaces are not made
  for nothing.
- **A box that reads what is under it is painted live** (`liveBoxes`: a
  backdrop filter, a blend, over the canvas): left out of the surface and
  painted at its turn, the surface drawn just before the first (`Hold.flush`).
  That is right only when nothing else is drawn after it, which the capture
  checks (`misordered`) and gives up on, and when nothing around it clips or
  moves it, which `liveBoxes` checks, since the surface is drawn unclipped.
- **Nothing around the canvas fades, filters, turns or masks it**
  (`retainable`): its paint would be a group on a surface of its own, which no
  context of ours drops.
- **An image reaching past the surface it is drawn on is cut to it**
  (`croppedTo`): a scaled draw costs its whole size whatever clip it is
  under, which made a patch of 65 rows of a gradient 6 ms, and the 5 ms of
  a canvas `makeBackdrop` drew whole for the strip a glass bar blurs. Where
  the matrix is a move and one scale, with a margin a clip cuts away.
- **The pixels are the paint of every box**, held by
  `test/html/retained-foreground.test.ts`, whose hover step is the one that
  fails without the patch (a restyle in place claims a rect and no layout),
  and by reading the window of the real page back with and without the
  surface, which differ in no pixel.

**What an `<iframe>`, a `<canvas>` or an `<embed>` shows is the host's,
mounted over its box** (`renderEmbedded`, `embedded.ts`). The document
lays each out as an empty box of its size and loads and runs nothing for
it; the host is handed the content box (`EmbeddedRect`) and what it returns
is mounted beside the document as a player is, held to the same rules
(`placementOf` in `media.ts`, shared with `mediaRectsOf`). **A mount is
keyed by its element**, so a layout or a scroll that moves an `<iframe>`
keeps the document in it and its scripts: anything new that reports these
rects keeps the element as the key. **What happens in a mount is the
mount's**: a key or a press there bubbles out of the frame's own `<Html>`
to the root of the page's, and the frame's node answers `elementAtPoint`
and `hrefAtPoint` as the page's does, so **anything new the root does with
an event asks `embedded.contains` first**. The press handlers did not, and
the page toggled back every summary a frame opened — joshwcomeau.com's
interpolate-size playground did nothing on a click — and followed the
frame's links and sent its forms itself. **A frame's document has the frame for its viewport** (`FRAME_VIEWPORTS`,
`frame-viewport.ts`). The box `embedded.ts` mounts a host's node in is
marked, and `_viewportHeight` takes it as it takes a scroll pane, so a `vh`
in a frame's document is of the frame and not the window. **Anything new
that mounts a document for an element marks its box with
`markFrameViewport`.** Before core has laid out the pane a frame's document
scrolls in, the pane is no height, and the viewport is the height the frame's
box is written at (`_frameViewportAbove`), never the window's: the root of a
quirks-mode frame fills its viewport, so its first layout was the window
tall, and its pane drew a scroll bar for it.

**A frame's document is told the reader prefers its element's colour
scheme** (`RootLook.preferredScheme`, `frameSchemeOf`, CSS Color Adjust 1,
2.3): the `<iframe>`'s used scheme where its `color-scheme` or the page's
`<meta>` names one, and the page's own preference where neither does, all
the way down. `look.colorScheme` is the palette's, which the UA sheet's
colours are made from, and stays so in the frame. So **anything new that
answers `prefers-color-scheme`, or picks between `light` and `dark` by the
reader, reads `preferredSchemeOf` or the cascade's `preferredScheme`**,
never `look.colorScheme`, or a dark widget in a light page takes its light
branch. The page's own reads of a frame's document with no realm
(`_frameComputed`, `_frameMedia`) ask the view that draws the element, at
once, since a page sets the element's scheme and reads the frame straight
after.

**Only what draws something covers a mount,
or a player** (`drawsNothing`, `inkMeets`): a box faded to nothing or
hidden all through — Docusaurus's menu backdrop, fixed over the viewport —
and the overflow of a pane beside it that a box clipping it cuts away
neither cut a mount nor refuse it. They had: a subtree's ink is the union
of all it holds, CodeMirror parks an element ten thousand pixels up, and
the react-x11 playground's frame was refused, then cut to the strip below
the window. Anything new that asks what is over a box looks into a subtree
whose ink meets it, and passes over what draws nothing. The browser example mounts another
`<Html>` with the frame's document in it. **Nothing mounted beside the
document may sit where its clips leave nothing of it**: core's scroll pane
reaches as far as a box under it does, clipped or not, so a mount or a
focus stop at its own place in a scroll container's hidden overflow made
the page that much taller — up.com.au's, nine thousand pixels. A clip that
empties is kept inside the box that emptied it (`clipFor`'s `cut`), and a
mount and a stop are placed inside their clips (`shownBy`); anything new
mounted beside the document goes through one or the other. **And what is
mounted for a box fixed to the viewport goes in a box core keeps there**
(`AT_VIEWPORT`, a position `registerHtmlView` registers with core's
`registerPosition`): the document draws such a box where the pane's
viewport is however far it has scrolled, and a widget mounted at its rect,
at the document's top, scrolled away with the text from a fixed header
that stayed. Core moves the box in the pass a scroll runs, as it moves a
sticky header, so the widget lands with the header in the frame that
scrolled and React hears nothing of the scroll. Reported again at paint,
as `_publishMedia` re-cuts the players, it landed a frame late and
rendered every widget at every frame of a scroll. The positioned box is
inside a box at the element's corner (`atViewport` in `widgets.ts`): a
position moves a box laid out in the flow, and a pane reaches as far as
its content is laid out, not as far as it was moved, so in the flow after
the element it sat at the document's foot and the page scrolled that much
past its end to the widget. An embedded element in a box fixed to the
viewport is mounted in the same box (`EmbeddedRect.atViewport`), and the
fixed boxes the scroll moves the others under do not cut it.

**A widget in a sticky box the viewport keeps goes with the box the same
way** (`HELD_AT_VIEWPORT`, `ControlRect.held`). The pane's scroll holds such
a box while the text goes, and lays nothing out, so a widget at the box's
rect left it by a step of the scroll at every frame and was put back as
that frame was painted: MDN's filter, whose border the document draws, had
its text jump out of its frame and back. Its rect is where the flow has it,
which no scroll moves, and core moves the box it is kept in by what
`heldShiftOf` answers, in the pass a scroll runs. Three things are
load-bearing. **A held rect, with its `bare` and its `clip`, is in no
document's coordinates**, so anything new mounted for a control goes through
`keptWithBox`, as the validation message does. **The boxes are placed before
the answer** (`_placeAgainstPane`), since the paint that would place them
comes after the pass. And **core runs no pass for a layout of the
document's own** (`_layoutOwed`), where the box can move while the flow
leaves the control where it was, so a report says nothing: `_followHeld`
asks for one. An embedded element and a video are the same
(`EmbeddedRect.held`, `MediaRect.held`), cut where the boxes are now and
told at rest after (`HELD_BY`), and a `<canvas>` of what is painted over a
player goes with it. **Their mounts are always in the same two boxes**
(`keptMount`), with only the position changing: a mount that came to be held
as a page turned a box sticky would be a new node, and a new node is a new
document in an `<iframe>`, its scripts started again, and a video from its
start. **Under a scale the offset comes to a different size for each.** A
sticky box moves in the coordinates it is laid out in, so what is around it
draws the move at its scale, and the box's own transform, about a corner
that moves with it, does not (`scaleAround`). A frame or a player is mounted
where the box is drawn and takes the offset at that scale; a widget is
mounted where the box was laid out and takes it as it is. The position says
which (`drawn`), and a rect and its placement have to agree on it, or the
rect comes out different at every step of a scroll. It still lands in the
right place, a frame late, so a test of where it ends sees nothing: hold it
to every paint and to a scroll telling nothing, as `test/html/forms.test.ts`
does.

**A widget is placed and sized by core's pass, from the document's layout,
not by the render that reports it** (`FOLLOWS_CONTROL`, `SIZES_CONTROL`,
`ControlRect.follow`). A report of the controls reaches React a render after
the layout that moved them, so at every step of a window's edge a centred
dialog was drawn where the step had it and its fields where the step before
did, and as wide, a step behind the box around them. So a widget is mounted
in three boxes, always the same three. The outer is a layout host the
element's width and of no height, which lays the next out at the rect's
place and at the size the control's box has in the document's last layout
(`controlSizeOf`): core places a host's children after the pass whenever
the host's width changes, which a window's edge does, and the document was
laid out at its width in that pass. The middle one's position moves it by
how far the box it follows has moved since the rect was taken
(`followShiftOf`), to the viewport for one fixed to it, or by a sticky box's
hold (`heldShiftOf`), which is the one placement that was three nested
wrappers. Six things are load-bearing. **What a cut widget follows is the
box that cuts it** (`clipperOf`), so the clip goes with it, and a cut one is
the rect's size: a field scrolled inside its box is told by the report, as
before, and not moved out of what shows it. **The place is the rect's**, and
`sameRects` compares it, so the offset is always from what React drew: kept
on the element instead, a report React had not drawn yet took the offset
back. **One position object for an element and what it says**
(`controlPosition`), or every render of the document is a new style for
every widget's box. **The host reads the document only when it places**,
both modes `'exactly'`: a question of another size is asked inside the pass,
where the document may not have its width yet, and answers nothing of it. And **a change
of the document that leaves the element's width alone is a render late in
its size**, since nothing asks the host to place again; its place is not.
**Nothing a rect notes of where a box is may be what a scroll moves**: a
sticky box is placed again at every scroll, so a held control has no
`follow`, and is sized by `held` — given one, every frame of a scroll was a
report of the controls and a render of every widget. A control a vertical
flow turns follows nothing of this: its box is across what it is drawn as. The validation message is still `keptWithBox`'s, which places
it and does not size it.

**A sticky box the viewport holds cuts a mount as a fixed box does, and
refuses none** (`heldSet`, `heldOver`, `cutByFixed`'s `held`). The pane's
scroll moves it over the document without a layout, so `placementOf` passes
it over for an embedded element, and the mount is cut where it is held at
each paint. joshwcomeau.com's header is one, a white bar and its links over
it, and a playground's frame scrolled up under it was refused its mount
and was blank. A player keeps its covers instead, which paint a held box
over it where it is (`coversOf`); a frame has none. Three things are
load-bearing. **A box cuts by where it draws in the rect** (`inkWithin`),
not by its bounds: the links' bounds reach past the bar for their icons'
labels, and would cut a strip off the frame that nothing covers. **A box
that leaves no rectangle is asked again after the others have cut**, so the
order they are listed in does not matter: the links come first in the tree
and only the bar under them takes a band. And **the band is taken off what
the pane shows** (`cutByFixed`'s `viewport`): a frame scrolled half away
above its pane has the header across its middle, and hiding it for that hid
the half that shows, under a fixed header as much as a held one.

**What a mask makes transparent is no ink** (`maskShows`, in `walkInk` and
`drawnInk`). A masked box shows itself and what it holds only in its
border box, and only where some layer of its mask is not transparent: a
gradient straight down or across reaches as far along it as its stops show,
and an image all of its painting area. The site's frosted header in its
dark scheme is a layer of glass that reaches 100px past the bar, for its
blur to catch what comes up under it, masked to the bar, and a frame under
it was cut 100px below the bar, more of it blank the further it scrolled
up. **Anything new that reads what a box draws asks `maskShows` where the
box is masked**, or takes the box for its bounds; it answers for the box in
its own plane, so one drawn through a matrix is taken at its bounds still.

**What a page puts over a frame is painted over its mount again**
(`placementOf`'s `covering`, `_fixedOver`, `renderCovers`), as what it puts over
a player is, where it kept the frame from being mounted at all. A video has a
poster to fall back on and a frame has nothing, so JSFiddle's ad, in a corner of
its result pane, left the pane blank. Two things differ from a player. **A
frame takes presses**, so a press on the canvas is handed to the document
(`coverOf`), which finds what is under the point: through to the frame, the
ad's close button was never pressed. And a box that leaves no rectangle and
cannot be a cover still refuses the frame, a page laid over it past
`MAX_COVERS` among them: a frame under a page's modal is blank, where drawn
over it, it would take the modal's presses.

**A scale the same both ways is a rectangle a mount can stand for, and
the mount is drawn at it** (`zoomBetween`, `evenScaleOf` in `paint.ts`). A
slide deck fits its stage to the window with `scale()`, and an `<iframe>`
on a slide was refused for being drawn through a matrix: its realm ran in
a `FrameHolder` and nothing of it was drawn. Where every matrix around a
box is a scale the same across as down and a move, `placementOf` maps the
content box and the clips through them to where they are drawn
(`clipFor`'s `zoomFrom`), and an embedded element's rect carries the
factor (`EmbeddedRect.zoom`), which `embedded.ts` hands to core's `scale`
prop on a box the element's own size before it — so the frame's document
is laid out at its CSS size and its text shaped at the size it is drawn
at, the zoom `<Flow>` gives a body. Three things are load-bearing. **What
is under a matrix is laid out in the coordinates before it**: the walk
for what is painted after the box is asked in the box's own coordinates
and taken up through each context's matrices (`paintedAfter`'s `zoomed`),
and `crowded` asks what each box on the path holds in that box's own
(`extentIn`); asked in the window's, a page's text beside the frame on
the slide reached a frame drawn somewhere else. **The scale box is always
there**, at 1 where nothing scales the element, so a frame whose stage
comes to fit the window exactly is the same node, and its document is
not started again — and is styled again when the factor moves
(`_followScale`): a frame's script zooms the `<iframe>` its document is
drawn in once it was laid out, and core lays the document out again at a
width it may have had, under styles whose lengths are device pixels of
the old scale. And **a cover is never painted over a scaled player**
(`coversOf` is not asked): it is painted where it is laid out, through
its own matrix and through no matrix around it, so such a video keeps
its poster. A turn, a
skew, a flip, two factors and a projection still refuse; a widget is not
held to any of this, since `controls.ts` mounts it where the box was laid
out.

**A box in the top layer is reached by nothing around it**
(`Box.topLayer`, CSS Position 4): a dialog a page's scripts opened with
`showModal()`, which the cascade gives `overlay: auto` (`isModal`), and
its `::backdrop`, a box of its own before it. The box stays where its
element is in the tree, so every walk from the root — the widgets, the
stops, the selection, the ink — finds it as it finds any box; but no
stacking context has it among its layers, `paintDocument` paints the
tree's (`topLayerBoxes`) after everything else, and the hit test asks
them first. Two things are load-bearing. **Anything new that walks up
from a box for what it is under — a clip, a matrix, an opacity, a
filter, a containing block — stops once it has passed a top-layer box**,
as `fixedToViewport`, `containingBlockOf`, `clipAround`,
`throughTransforms`, `controlRectsOf`, `liftableBox` and `offsetParentOf`
do, and the
layout's `containingBlockFor` answers as paint's `containingBlockOf`
does: the viewport for a fixed one and the root for an absolute one,
whatever transform is around it. A walk that went on past it would draw
a dialog in a transformed card through the card's matrix, centred in the
card, which is why `test/html/html-elements.test.ts` scales, clips and
fades the box its dialog is in. And **what a modal dialog blocks gets no
widget** (`blockedByModal`): a widget is a node over the document, which
the backdrop is drawn under, so the page's fields would be drawn over the
backdrop and over the dialog where the two meet.

**Nothing inert is under the pointer, or takes a script's focus** (HTML 6.3;
`isInert`, `inertTest`, the hit test's `take`, the host's `focus` op). An
inert element is as though absent for what the pointer is on, and the walk
goes on through it to what is under it, as through `pointer-events: none`; so
outside the modal dialog that blocks a document a point is the root's, and a
press there is told at the document. The dialog escapes the `inert` of what
is around it, and only its own makes it inert. **Anything new that finds what
the pointer is on goes through `deepestAt`**, and anything that asks it of
many elements at once asks `inertTest` once, which keeps what it worked out:
a hit test is a box around the last, and a walk up from each was a walk of
the document's depth a box.

**A box that spans columns from inside a block breaks the blocks it is
in, and skips them on the way up** (CSS Multi-column 1, 6; `spannedRows`,
`layoutRows`, `containingParent`). `layoutRows` lays the container's
content out a row of columns at a time, each block a spanner is in given
the children it holds in that row and its edges cut where the spanner
breaks it (`CUT_EDGES`, read by `resolveEdges`), and afterwards one
rectangle around the pieces of all its rows with its edges as its first
and last rows had them. Each row's content is laid out down a strip that
goes on from the row before's, its columns set from where the row goes,
and all the rows' columns are one geometry (`joinedGeometry`, its `ends`),
as Blink's flow thread goes on past a spanner: so a block a spanner breaks
is one block down the strip, and what is positioned in it is laid out
against all of it and cut into both rows (`setStripPlace`). A spanner, and
what is in it, is in no columns (`stripOf`). Three things are
load-bearing. **Anything new that reads a column's extent reads `ends`**
where it is there, since rows have columns of other heights, and moves it
with `tops` (`moveColumns`). **Anything new that
walks up containing blocks goes through `containingParent`**, as layout's
and paint's containing block, anchor acceptability and `offsetParent` do:
a spanner's is the container, and what is positioned in it is not in the
blocks it was laid out through. And **nothing a row lays out may be kept
across rows**: a block is laid out once a row with other children, so
nothing in a multicol container is kept (`inMulticol`), which this stands
on. Such a container in another's columns is cut by them as one with no
spanner is (`cutRowsNested`, `NESTED_ROWS`), and each spanner a column's
foot falls in is cut there, a piece in each column: what the rows hold
moves by the column it starts in (`moveNested`). A row of columns a foot
falls in is not cut yet, and nor is a spanner's overflow carried on into
the columns after, so **anything that cuts what `layoutRows` laid out
calls `cutRowsNested` after the last row**, which drops what a layout
before cut. A nested container with a height of its own is cut wherever
that height reaches past the foot of the column it starts in
(`ownBottom`), whatever its content fills, and its rows stop where the
height does: a column past its last row goes on in that row, beyond its
edge, so **anything that maps a nested container's column to its row asks
`rowOf`**, never `c / count`. A block a spanner breaks that has a height of its own takes in each
row only as much of it as what it holds there needs, and in its last row
what is left (`ROW_HEIGHT`, read by `finishHeight`), as Blink consumes a
broken box's height: **anything that lays a box a spanner breaks out a row
at a time keeps `consumed` up to date**, or each row's columns are as tall
as all of it.

**A flex box and a grid in columns break between their lines and rows,
and inside their items, by being gathered into as a block is**
(`src/html/layout/multicol.ts`: `whole`, `monolithic`, `groupsOf`; CSS
Flexbox 1, 10; CSS Grid 1, 12). The strip is still laid out once and moved
a piece at a time. Their items stand side by side down it, so what no
break may fall inside is grouped by overlap as before, and what may be cut
anywhere — an item with a height and nothing in it, room a box is taller
than its content by — is never grouped with it: it is cut in whatever of
the strip the solid groups leave, and a unit knows the group it starts in
and the one it ends in (`group`, `ends`). Four things are load-bearing.
**The items of a row are broken each on its own account**
(`Parallel`, `laneFill`, `LanePlace`): the items that overlap down the
strip are a row, one lane an item — a column flex box that wraps has its
lines for lanes, its items one under another in each — and the row is
one group, which `fill`
sets a lane at a time where it does not fit what is left of its column.
Each lane goes on in the next column from before its own first unit that
does not fit, `orphans` and `widows` kept, and the row ends in the column
the last lane ends in, as far down it as that lane reaches; an item the
row stretches goes on to there, and what follows the row goes on from
there. A lane whose first unit fits nothing of the column the row starts
in, after something, takes the row on whole, as Blink breaks before a row
an item would leave empty. So the strip's offsets are a lane's, not the
column's: **anything that moves a unit of a lane by its column asks
`LanePlace`, or the box of its lane's placing** (`lanePlacing`, which
`place` takes from the item's box on, `LANE_BOXES`). Where a break clones
edges or repeats a header, and in rows of columns of their own heights,
a row goes as its units do (`laned`): each would need its lanes to know
the clones and the rows. `GRID_ROW_CONTEXTS_RECTS` holds all of it to
Chromium.
Only the outermost row is laned, and what an item holds goes one unit
after another in its lane, but for a subgrid in rows (`rowSubgrid`): its
items are in its parent's rows, so a laned grid's subgrid lanes its own
rows (`Gathered.subgrid`) and they become lanes of the row it is in.
Set one after another, the second item of a subgrid's row went on in the
column the first ended in.
**A grid's row is its tracks, not its items' boxes** (`gridAreaBottoms`):
an item is cut where its area ends, so what it reaches past its row is
overflow, cut into the columns its own height reaches, and neither makes
the row below one with it nor follows that row to a later column.
**Anything new that reads where a grid item ends for the breaks asks its
area.**
And a forced break at the top of any lane is the row's (`groupsOf`), so an
item too tall to keep whole takes the items beside it to the next column.
**What overflows a flex item takes no
part in where the columns break** (`clipped`, `below`): an item of a height
of its own holds what follows it to that height, and content past it
grouped with what follows would push it a column on. A flex container's
items are no such overflow: they break, and a break that pushes something
of theirs on grows the container. It is still cut into
the columns it reaches, as a browser carries an item's overflow on: where
it ends is found among all the groups once they are made (`endBelow`),
and asked while they were still being made it found only those before it,
and ran down past its column's foot. A box that goes whole for the
breaks has its overflow cut into the columns after it as an out-of-flow
box's is (`place`, `cutIntoColumns`), and one that fits its first column no
longer ends the layout there; what an `overflow: clip` box holds stays in
the column that box ends in (`stays`). **A flex box its
items size has no room to cut below them** (`sizedByItems`): that is their
margins and its padding, which a break drops. And **forced breaks are read
from the passive record** (`forces`, `style.passive['break-before']`): a
break before a box's first unit is one before every box it is first in, a
break after its last is one before the next sibling of each it is last
in, and a forced break inside a box that cannot break is none. Size
containment is monolithic (`whole`), as CSS Containment 2, 3.1 has it.
**No break falls inside a box's border or padding**: a box cut where it
holds nothing is its start edges, the room between and its end edges, the
edges whole (`edgedSlices`), and a box with something in it has its start
edges go with its first unit and its end edges with its last. So
**anything new that makes a unit of a box's own room leaves its edges
out of it**, or a border is cut at a column's foot.
The first unit of a box of a block size of its own is pinned to it
(`Unit.pinned`), and where that box fits in the column the unit stays
there, hanging out, as Gecko and Blink keep it (w3c/csswg-drafts#6056).
**A group that takes in more than that unit is pinned by nothing**
(`groupsOf`): a box after the pinned one that starts beside its content
went with it, and `break-before: avoid` there broke nowhere (WPT's
break-between-avoid-011).
A table is broken so too, and a caption with nothing in it is cut as a
block is (`sliceable`). Its background and borders are its grid's in each
piece, inside the whole box's captions (`captionTop`), and its parts'
backgrounds are painted in each of its cells' pieces, the part placed as
its own piece in that column stands (`paintPartBackgrounds`): **anything
that paints a table part in a cell paints it a cell's piece at a time**,
or a row's background spans the columns between, and a broken table
returned before its parts were painted at all.

**What is positioned in a multicol container whose rows the columns about
it cut is set on in those columns too** (`intoOuterColumns`, `ROWS_CUT`):
it is laid out after the flow, against the strip, by which time
`moveNested` has moved the rest of the container. So **anything new that
cuts an out-of-flow box into columns after the flow calls it after**, or
the box stands in one column past the foot of the outer one.

**A positioned box is in the columns by its containing block, never by
where it stands in the box tree** (`inColumns`). The columns move a box out
of the flow with the line its static position is on, which leaves it a
strip place, though it is laid out against the multicol container after:
a box positioned in it took that for a containing block in the strip, and
was cut into a column a column away. So anything new that asks whether a
box is in the columns asks `inColumns`, which climbs past such a box. An
inline anchor in the columns is the rectangle around its fragments where
the columns put them to a box outside them (`columnedInlineRect`), and
unfragmented to one in the strip, as a block anchor is. And **lines a cut
puts in more than one column are painted a column's rows at a time**
(`rowsIn`, `COLUMN_LINES`), as the columns' own flow marks them: a
paragraph's layout is drawn whole from its first line otherwise, its later
lines under the first column with it.

**A gap's rules are worked out in one place and drawn in another**
(`src/html/gap-rules.ts`, `paintGapRules`; CSS Gap Decorations 1). What a
container's layout left — a grid's `GRID_TRACKS`, a grid lanes container's
`lanes.stack`, a multicol container's `COLUMN_BOXES`, a flex box's items —
comes to `RuleSegment`s: a piece of a gap, which gap of how many it is, and
what each end meets, a junction with a gap across that is drawn there or a
cap, with that gap's size. Paint reads the rule's lists by the gap, moves the
ends by the cap or the junction insets, and draws. Five things are
load-bearing. **A list is kept beside its first value**
(`GapRule.widths`, `styles`, `colors`, only where there is more than one):
`width`, `style` and `color` are what every other reader reads, a computed
read and an interpolation among them, so anything that draws a rule reads a
gap's value through `ruleValue`. **`start` and `end` are logical, `from` and
`to` physical**, and a mirrored piece says so (`flipped`), or a
right-to-left grid takes its start insets at its left. **Visibility splits a
grid's rule, and an end beside what it hides is a cap** whose percentage is
still of the gap there: a junction is an end a crossing gap's own visibility
draws beside, which is what `overlap-join` reaches through (WPT's
`grid-gap-decorations-079` and `-081` settle both). **A grid lanes
container's rules go by its placement**, so the layout hands over each
item's area down its lanes from the fill start, with how those places are
drawn (`lanes.stack`): anything new that moves items in the stacking axis
after placement keeps that record true. And **a box columns broke draws its
rules a piece at a time** (`pieceRules`): a grid's from its tracks, which
are the whole box's, a flex box's from its items put back through the piece
each stands in, at its first piece's size, since a broken item's rect is a
union across columns; a row gap a break falls in is drawn in no piece.

**A view transition's tree is boxes in the top layer, and what it
captured is a hole** (`src/html/transition.ts`). The page's realm runs
the transition's steps and asks the element to capture each state; the
element keeps the old state's pictures, and from the new state on the
builder hangs `::view-transition` and its groups, pairs and images off
the root element's box, over every other top-layer box, styled by
`Cascade.transitionStyle`. So layout, borders, opacity and the hit test
are the document's own. Four things are load-bearing. **A captured
element is in `PaintOptions.captured`, never `lifted`**: `lifted` is the
macOS presenter's, and a top-layer box inside a captured element is
skipped with it. **The tree's animations run on the transition's own
`AnimationTimeline`**, which the document's frames never see; the
transition arms its own frame and builds again at it, and again where a
paint finds a new element placed otherwise than its group was styled from
(`_newElementsMoved`, 7.8), since a script that turns one restyles it in
place and lays nothing out. **A new image is
painted straight onto the context where it is drawn at its size**: a
picture of it on a surface rounds a faded element a level off, which a
reference drawn directly does not. And **a named element is a stacking
context** (`stacksLayers`), or a capture of it leaves out its positioned
descendants, which another context paints — an inline one as well, which
`laidApart` lays out and `paintsApart` paints apart from its lines, the
way an inset moves one: a capture of the block around it leaves its text
out, and a capture of it paints that text alone. Its border box is its
fragments' (`_borderRect`), since an inline box keeps no rect.
**It is a grouping element as well**, which flattens its
`preserve-3d` (`preserves3d`), and so is the element a live transition
draws as its new state, whatever its name has come to since
(`capturedAsNew`): a new image is one picture, and what it holds is not
sorted into a 3D rendering context outside it.

**A frame is in the pictures of a transition of the document around it,
and its mount shows nothing while one runs** (`framePicture`,
`HtmlViewNode.paintPicture`, `EmbeddedRect.veiled`). What a host mounts
over a frame is beside the document and drawn over everything the
document draws, the top layer included, so a transition of the page had
the frame's live document over its own pictures. So while the document
has a transition, each frame's rect is reported `veiled` — opacity 0, and
input still reaching it, since a page's frames take presses under a
transition's pseudo-elements in a browser — and a frame's box draws the
document the host mounted over it, by that document's view
(`Embedded.viewOf`), in every capture and in every paint of the
transition's tree. **A frame's picture is what its view's paint draws**:
`paintPicture` paints as `_paint` does, its own transition's tree and the
picture its own suppressed rendering holds included, and nothing of what
the window's paint keeps. Only the document's own transition veils its
frames; one started on an element leaves them as they are.

**Between the two captures the document's rendering is suppressed**
(7.4): the realm runs no frame (`renderingSuppressed`, beside
`renderOpportunitiesBlocked`), and the element draws the picture of the
whole document it took with the old state (`ViewTransitionRun.held`),
starts no pending animation and answers every point with the root element
(`_suppressed`). The old state is captured after a frame's callbacks
(`afterNextFrame`), before the host paints what they changed: on a timer
it raced the frame, and an animation a callback started ran out before the
capture. **Anything new that starts an animation, runs a frame's steps or
hit-tests asks whether rendering is suppressed**, or the update's changes
reach the page before the transition is ready.

**A transition's promises are the page's to leave unhandled.** `ready` and
`updateCallbackDone` are never marked handled, and `finished` follows a
private copy of the update's outcome (`_outcome`), never `updateCallbackDone`
itself, whose reaction would handle it: Chromium tells a page all three as
`unhandledrejection`s, and WPT holds it to that. **Anything new inside the
realm that waits on a transition's promise waits on `_outcome`**, or a page's
rejection goes unreported. And the window's size is checked where the
specification checks it, as the new state is captured and at each frame
(`sizeMoved`): a `resizeTo()` tells `resize` at the next frame, not at once,
and skipping there settled `ready` before the update did.

**A cross-document transition crosses as a fact on the session, not as
an object** (`outboundParams`, `inboundParams` in `scripts/session.ts`).
The two documents are two realms, perhaps two `<Html>`s, so the old one's
capture tells the session it captured, at what size, for the document
shown in its place, and the new one's reveal takes it once. `arriveAt`
clears it, since a navigation that overtakes another must not inherit
what that one captured. **Anything new the new document needs of the old
one's transition joins those params**, never a global of either realm. An
outbound transition's `ready` is marked handled: its realm is torn down
as it is skipped, and a rejection from a disposed realm reaches the
host's own `unhandledRejection`.
**The pictures cross as a number in those params**
(`HtmlViewNode.transitionOutbound`, `transitionInbound`): the old view
hands out its captured run, held in the process by that number, and the
new view takes it as its own, its rendering suppressed until its new
state is captured against it. Each view captured into its own run before
this, and the new document's transition drew nothing of the old. What no
view takes goes after `HANDED_OUT_MS`, and a new document that starts no
transition lets go of what it was handed (`vtEnd`).
**A frame's documents share no session, so what crosses is kept by the
frame element** (`DomShared.frameTransitions`): each document a frame shows
has a session of its own, which the next does not share. The page realm's
runner disposes a frame's document that another took the place of with a
swap that says so (`_dropFrames`, `PageSwap.frame`), so its `pageswap` has
an activation where the two are of one origin, and the host checks the
origin again as the new document takes it, marking it `frame:` for the new
document's reveal, whose activation has no entry it came from to say so.
**Anything new a frame's document hands the next goes by `ownFrame`
before `arrival`.**
**A navigation that went by another origin on its way is told to the
document it leaves as one to another origin** (`crossedOrigins`), with
no activation and so no transition, wherever it lands: **anything new that
makes a document's arrival hands `arriveAt` its redirects**.

**A transition is of a scope, and there is one run per scope**
(`HtmlViewNode._vt` for the document's, `_scopedVts` by element for those
an element started, CSS View Transitions 2). Each op the realm asks
carries the scope's node, or none, and the node answers it with that run:
its names are the scope's (`inTransitionScope`), its tree hangs off the
scope's box and is no top layer's, and a group is placed from the scope's
padding box (`_placementOf`'s `scope`). A scope's style comes out with
`view-transition-scope: all` and layout containment while its run is live
(`Cascade.transitionScopes`, in `sharedStyleFor`, so it shares no style).
**Anything new a run keeps, or an op asks, goes through `_runOf` or
`_runOfElement`**, never `_vt` alone, or the document's transition answers
for an element's; and anything that walks every live run goes through
`_runs()`.

**A nested group is placed from its container's group-children, and a
container comes first** (`containingGroups`, `nestedMatrix`, `parentOf`).
Each state notes, for each name, the name whose group it nests in, by the
flat tree and the elements that state captured; the new state's is the
one the tree is built by. `_transitionTree` orders the groups so a
container is styled, and built, before what it holds, which inherits from
its `::view-transition-group-children()`, and the builder hangs each group
in its container's children box or at the top. **Anything that places a
group goes through `nestedMatrix`**, its keyframe as much as its style, or
a nested group is placed twice over: once by its container's transform
and once by its own from the viewport.
**A placement is a `Placed`**, a projection where its element is seen in
a perspective, which its group's `transform` carries as a `matrix3d()`
(`groupTransform`): **anything that composes one goes through
`placedAfter`**, or the perspective is dropped and the group drawn flat.

**A scroll container scrolls by moving its content, as `position:
relative` does** (`layout/scroll.ts`). After layout, `applyScrollOffsets`
moves each container's lines and boxes by the offset its element is
scrolled to, kept by the node in CSS pixels across builds and layouts, and
its clip cuts them as before. So nothing that reads a box knows there is a
scroll, and that is the design: the hit test, the selection, `elementRect`
and every mount were right the first time they ran. Four things are
load-bearing. **What a container moves is what it is the containing block
of** (`translate`'s `stays`): an absolute box positioned against something
outside it, and a fixed one, stay, as they are not clipped by it either.
**A scroll without a layout recomputes the ink bounds of the whole tree**
(`_scrollBox`), since they and the culling indexes built with them hold
document coordinates; it moves the boxes, then reports the controls, the
media, the embedded rects and the stops again. Anything new that keeps a
box's position past a layout is redone there too, or a scroll leaves it
where the content was. **A layout that stops where the viewport ends
stops inside a scroll container where its scrollport ends** (`layoutBox`,
`scrollerUntil`): what a container holds is where it is scrolled to, so it
stops a viewport past what it shows, moved down by its offset — the one
the node hands the tree before the layout (`wantedScrollTop`) — and a
drag's partial layout once set aside what a scrolled `main` was showing,
measured against the document's viewport. What it set aside keeps its
scroll height (`ASIDE_REACH`, which `extentOf` counts), or the offset
would be cut back to a shorter content and the sidebar would jump; and a
container scrolled while a layout that stopped holds has the document laid
out whole (`_scrollBox`). It keeps nothing above (`keepIn` returns at
one). Wikipedia's menus, RFC 9110's contents and the docs sites' sidebars
were laid out whole at every step of a drag. And
**a layout puts the boxes back where no scroll has them**, so the offset a
box was moved by is cleared for every box the layout visits
(`APPLIED`), or the next scroll moves it by the difference from an offset
it no longer has.
And **a box drawn through a matrix reaches its scroll container where the
matrix draws it** (`reachOf`): by its border box and all it holds, mapped
through `placedMatrix`, since a turn, a scale or a skew moves no box. In a
vertical scroller's frame too (`subtreeBounds`), where the matrix is in the
frame's axes (`turnTransforms`), and a vertical flex scroller's origin is
read from the flex box its frame is (`endOrigins`), since the root is a
block around it. What is kept of how far a container reaches (`extentOf`) is forgotten only by a
layout, so **anything new that changes a transform without one calls
`forgetExtentsAround`**, as a restyle in place does, or `scrollWidth` reads
where the box was drawn before.
And **only a scroll container has in-flow bounds** (`reachOf`'s `inflow`,
CSS Overflow 3, 2.2, as Blink unites them): its children's margin boxes,
a child's with no area as much as one's with one, the end padding past them
and a grid's tracks. An `overflow: visible` or a
`clip` box's `scrollWidth` is its children's border boxes and what they
hold. A vertical scroll container's children are in its frame, so
`frameBounds` counts their margin boxes there, through `marginsPutBack`,
since a `vertical-lr` frame put its blocks back across after laying them
out with the margins the other way round. Anything new that counts a
margin in a frame reads it so. A child's block-end margin there is the
margin strut after it, as Blink's is (`BoxFragmentBuilder::AddChild`),
which is its own margin but for an empty child whose margins collapse
through it: that sits past the margins before it, and its margin box ends
where they, collapsed with its own, end (`COLLAPSED_END`, which the flow
loop notes as it collapses them). **Anything new that places such a child
in a scroll container's flow notes it there**, or its own margin is
counted again past the margin it collapsed with.
And **each child of a scroll container overflows as one rectangle, cut to
its scroll origin's side** (`reachable`, Blink's
`AdjustOverflowForScrollOrigin`): `reachOf` holds what it takes for a child
(`grouped`), and keeps it only where the rectangle around all of it reaches
past that side with an area, an absolute box positioned against the
container being a child of its own wherever it is, and a frame's children
each one (`frameBounds`' `origin`). A child's margin box, the container's
in-flow bounds, is taken where the flow has it and never cut, so **anything
new `reachOf` takes of what a child draws is plain or out of the flow**,
which the group holds, and only its margin box is not.

Three things sit on that. **A sticky box is placed again at every scroll
of its container and after every layout** (`restickWithin`,
`restickAll`), from where the flow has it: `STUCK` holds how far it was
moved, and a container's reach is measured with every sticky box taken
back by it, or a footer stuck at `bottom: 0` makes the container shorter
by its height. A sticky inline box is placed as a block is, by a rect
`setStickyRect` sets from its lines, around its own fragments' border
boxes, as Chrome and WebKit take it; its lines stay and its text moves off
them (`offsetInline`), its first piece moves all of a box broken around
blocks (`CUT_PIECES`), and what keeps it in is never an anonymous block
(`stickyContainer`). **Anything new that moves a sticky box goes through
`moveSticky`**, or that text stays on its line, and a move of the box's
lines moves its rect, as `translate` does. Stickiness is measured from
where no transform has the box (`movedByTransforms`, its own and those
around it up to what scrolls it), and its transform is added to where it
sticks, as all three engines have it, which is what lets a change of one in
place move the box by the difference and leave `STUCK` as it is (`retranslate`):
**anything new that measures a sticky box against something a transform does
not move takes them off**, or stickiness takes the transform back. One the viewport keeps
(`VIEWPORT_STICKY`) is the
element's to place, since the pane's scroll lays nothing out
(`_followViewport`, `restickToViewport`), for the offsets the pane has
now (`_scrolledOrigin`), the next pass's: **anything new that reads where
a box is follows the viewport first**, as a paint, a hit test, a layout
and `elementRect` do, and the pane's blit is told where each was drawn
held and where it is held now (`viewportFixedRects`), or its copy drags a
held box with the text. **What is pinned is what draws** (`drawnInkOf`):
a held or fixed box is told by its ink less every subtree in it that
draws nothing, since a pinned rect is repainted at every frame and past
three quarters of the viewport the scroll is a repaint. Docusaurus keeps
its menu's backdrop, fixed over the viewport and hidden, in its sticky
navbar, and every Docusaurus page repainted its whole pane at each notch
of the wheel. What is told is what of that ink the viewport shows. **The scroll keys are `<Html>`'s root's**, since clicking a
document focuses it and core runs `defaultKeyDown` on the focused node
alone: `scrollForKey` chains from the focused link or the last press out
to the pane. And **a container's bars are painted at its place in the
paint order** (`arrangeBars`): after the last of its stacking context's
layers that it holds, or after that context's flow where it holds none —
or after the flow of the layer it is in, a positioned box that is no
stacking context, which paints it after the context's flow and painted what
it scrolls over its bars there — so the positioned boxes it holds are under
them and what is painted after it is over them, as Chrome draws them. A
container that is a stacking context of its own paints them in its own
group, after its own last layer or its flow, under its opacity, filter and
mask. A
container that is no stacking
context is painted in its context's flow passes, and nothing of its own
paints after what it scrolls, which is why the place is worked out before
the paint and not taken from it. One in a frame of a writing mode, in the
top layer, or whose place the paint did not reach is painted in the pass
at the end of `paintDocument` (`paintScrollBars`), over everything, as all
of them were — but for one in a box faded to nothing, whose group is never
painted. A press on one is the node's
(`defaultMouseDown`), and `<Html>`'s capture handlers keep it from the
links and the page (`scrollBarAt`). `isScroller` is true of a box that
is `overflow: hidden`, which shows no bar, and `scrollStateOf` is a walk
of all a container holds, once a layout: a webmail page keeps a strip of
12,700 boxes in such a box, and measured it at every paint of a drag for
no bar. So **anything new asked of a scroll container at every paint asks
`wheelScrolls` before it asks `scrollStateOf`**, and leaves a selector
(`scrollbarHidden`) for last, as `scrollBarsOf` does.

**A scroll snaps by how it moved** (`layout/snap.ts`'s `SnapScroll`): an
absolute one to the place nearest where it went, a relative one only ahead
of where it began (`from`) and never past a `scroll-snap-stop: always`, a
page within a snapport of where it began first (`page`), and one that
brings an element into view with the element lined up (`lineUp`, the
`target` of `scrollElementTo` and `snapViewport`). **Anything new that
scrolls a container or the viewport goes through `_snapScroll` or
`_snapViewportAt` and says which kind it is**, or a snap container comes to
rest between its places, or a carousel skips a slide. The viewport's
re-snap runs after the layout has said how far the document reaches
(`_documentHeight`), and asks the pane again once the frame is over
(`_scrollPaneTo`): inside the pass the pane still has the extent from
before, and clamped an area that the layout moved down past it to where
the document used to end.

**A scroll marker group's active link is worked out where a scroll button's
state is** (`scroll-target-group.ts`, `_noteScrollMarkers`): after each
layout, each `_scrollBox` and each move of the pane (`_followViewport`), and
told as a change of `-rx-scroll-marker`, an attribute nothing has, which
`:target-current`, `:target-before` and `:target-after` read. **Anything
new that moves what a group's targets are scrolled to without one of those
calls `_noteScrollMarkers`**, or a link stays lit for a section that has
gone. It is gated on a rule that tests one of the three
(`Cascade.markerSensitive`), so a page with none walks nothing. The ids a
fragment names are indexed once a tree, each hash link keeps the element
it named, and a pass that moved nothing the markers read leaves them.

**`float` and `clear` of `inline-start` and `inline-end` keep the keyword
for a page and the side for layout** (CSS Logical Properties 1, 2.1):
`floatLogical` and `clearLogical` are what `getComputedStyle` reads, and
`float` and `clear` the side they come to by `blockDirection`, the
direction of the block container the box is in, which `inherit` works out
from the parent past an inline or a `display: contents` one. Neither the
box's own direction nor an inline parent's decides it. **Anything new that
sets `float` or `clear` sets its `Logical` too**, or a page reads a keyword
the box is not placed by.

**A vertical writing mode is a frame turned a quarter, and the layout in
it is the horizontal one** (`layout/writing.ts`). A block container whose
writing mode is vertical in a horizontal parent is an orthogonal flow's root
(CSS Writing Modes 4, 7.3); the builder moves what it holds into an
anonymous block, its frame, whose transform is the quarter turn
(`makeFrame`), so paint, the hit test, the damage, `elementRect` and the
layers all go through it as through any transform. The root is laid out by
its parent in the page's axes, and lays its frame out in the flow's
(`layoutFramed` in `block.ts`): the frame as wide as the root is tall, fit
to its content within the room down the page — the containing block's
height, or the viewport's, which marks the layout as reading it
(`readsViewportHeight`), or its width for a horizontal box in a vertical
flow's frame, whose lines run across the page (`frameRunsAcross`), and a
percentage of that size, which the containing block does not have, is of
the same room — and the root as wide as the frame came to down its
block axis, which is the root's intrinsic width at its least and its most
(`intrinsicWidth`). In a block's flow, where `auto` would fill the line,
`framedWidth` lays the frame out before the root is placed and takes the
width from it, and `layoutFramed` does not lay it out again
(`SIZED_FROM`): stretched, a vertical `<div>` with a line in it was the
line's width, 384 where the three engines make it 24. The frame is a
formatting context, as its root is, so its blocks' last margin is in its
height and not hanging out of it. The root element and its `<body>` still
fill the line (`principal`): their writing mode is the document's principal
one (8), and filling the line starts their lines where a browser starts
them, but where containment on either keeps the body's writing mode to the
body, as it keeps its `overflow`. **The root element's box is laid out in
the principal writing mode** (`_principalStyleOf` in the builder): the
body's writing mode and direction, where the root has a `<body>`, are the
root box's used ones, as all three engines lay it out, so there is no
orthogonal flow between the two, and the viewport's scroll origin follows
(`principalStyle`). The box's style is a copy and no element's, and what
the root hands its children is its computed style, so an `html::after` is
written in the root's own writing mode, and is an orthogonal flow's root
where that is vertical in a horizontal body's (`_pseudo`). And an inline
box's text is set in its block container's writing mode, its own not
applying (2.1): `uprightItems` is handed the block's. And the frame lays its lines out on the alphabetic
baseline, where a vertical line's is the central one unless its text is set
sideways, so an atomic with no baseline of its own is raised to sit by its
middle (`atomicRaise`, `ownBaseline`): on its edge, a 50px image made a
line the strut's descent wider, which the root's width now shows. An
inline box, and an atomic with a baseline of its own, in another font is
raised by how far apart the two fonts' central baselines are
(`centralLift`, `offCentre`), so a 30px span in a 60px line shares its
middle.
**So anything that reads a vertical box's first baseline from its frame
for alignment takes `dominantLift` off it**, as a grid's column baselines
do (`alignColumnBaselines`): `firstBaselineIn` answers the alphabetic one,
and items lined up by it came out a few pixels apart by their sizes. The
lift is the font of the line the baseline is read from, not the item's, so
**a vertical flex box's line, grid's row and table's row read their items
through `dominantBaselineOf` or `firstAlignedBaselineIn`**, which take each
line's own lift wherever in the item the line is.
Six
things are load-bearing.

- **A box in a frame has its style turned** (`framedStyle`): its physical
  sides, sizes, corners and shadow offsets handed to the frame's, so the
  horizontal layout reads the flow's block and inline sides where it reads
  top and left. The element's own style, the cascade's and a script's, is
  the page's, and a turned style is no element's: a restyle in place finds
  `box.style !== kept` and builds. **Anything new that hands a box in a
  frame a style from the cascade turns it, or builds**, and **anything new
  that reads such a box's sides or sizes for the page turns them back**
  (`pageSides`, as `getComputedStyle` does; a widget's rect through the
  frame's matrix, as `controlRectsOf` does).
  Its own transforms are turned with it (`turnTransforms`): the frame draws
  the box through its turn, so a transform kept as written moved and
  scaled the box along the page's other axis. Each function is rewritten
  as the one the turn makes of it, never wrapped in the turn and its
  inverse, since a percentage in a translation has to stay of the side of
  the box it was of. **Anything new a style holds that moves or scales a
  box along a physical axis is turned there too.**
- **The gate is the tree's** (`BoxTree.vertical`, set by the builder):
  `framed.any` is set from it as a layout, a paint or an anchor walk of a
  tree begins (`layoutDocument`, `paintDocument`, `paintCapture`,
  `paintLiftedBox`, `paintCover`, `anchorAt`), and every per-box question —
  `FRAMES.get`, `FRAME_ROOTS.has`, a box's writing mode in the inline layout
  and in `paintLinePart` — asks it first, so a document in no vertical mode
  pays a boolean. Anything new that lays out or paints a tree from another
  entry sets it there; anything new that asks a box whether it is a frame's
  asks it first. **It says there may be a frame, and nothing of a box**: it
  stays true after a build of subtrees takes the last frame out, and a subgrid
  in a vertical writing mode makes none at all. So a box's
  writing mode counts only where a frame holds the box (`inFrame`), or what
  such a box is laid out as turns on a frame somewhere else on the page.
- **The root is a formatting context of its own with no baseline across
  its line** (`establishesBFC`, `lastBaselineIn`, `firstBaselineIn`): an
  inline-block one sits on its bottom margin edge. Its words say nothing of
  its width (`exactMinContent`, `wordBound`), and its frame is laid out
  whole: `until`, `reach` and `keep` are heights down the page, and the
  frame's heights are across it. An anchor walk stops at the root.
- **What a vertical line sets upright is a run a character, spaced to an
  em, and drawn after the frame level with the page** (`uprightItems`,
  `paintUpright`): ntk turns no glyph, and a glyph turned back through two
  quarter turns would be resampled twice on a surface. The run carries the
  glyph it is drawn from under a symbol (`setUpright`), which a copy of the
  run (`{ ...run, nowrap }`) keeps and its identity would not, and its
  spacing a hair no horizontal run's has, so the layout cache never hands
  one's layout to the other. The hair is taken off and never added: each
  run's part of a line is rounded up to a 64th (`PARAGRAPH_FIT`), and a
  hair over an em came to a 64th more, so a line four ems long held three
  ideographs. The frame's own draw leaves the upright cells
  out (`drawSideways`): **anything new that draws a frame's text leaves
  them out too**, or they are drawn twice, once on their sides.
  An em is a cell's length where its face says none: one with a `vmtx` is
  as long as the vertical advances of the glyphs its `vert` layout came to
  (`cellLengthOf`), as Blink and Gecko step an upright glyph. fontkit reads
  `vhea`'s version as 16 bits where it is a Fixed, so every field after it
  a field late and every advance it answers 0, and `font-tables.ts` reads
  the two tables from their bytes. foliojs/fontkit#419 fixed it, which
  windowkit/fontkit's master has and no release of the fork ntk vendors
  yet: **once ntk vendors one, read `advanceHeight` and drop the reach**.
- **What `text-combine-upright` combines is one upright cell, drawn as
  an upright character is** (`combinedItem`, `combinedGlyph`): its text
  stays one run, spaced to an em along the line and held together
  (`nowrap`), and the glyph it is drawn from is the text laid out across
  in the order the bidi controls of the boxes combining it give it
  (`combinedBidi`, since those are items of the line beside its run),
  in the first of the face's width forms (`hwid`, `twid`, `qwid`) it fits
  an em in, full-width forms read as the half-width ones, and smaller where
  none fits. So the line breaker, the hit test and every offset see the
  text as it is. Its spacing comes to a hair _under_ an em, as an
  upright character's does. **Anything new that reads an upright cell's
  glyph reads it as possibly wider than it is tall.** Under `digits <n>`
  a text is cut at its runs of ASCII digits (`digitPieces`), and only a
  run of no more than `n` is a cell: a longer one, and the text around
  it, is set as text is.
- **A frame is drawn on a surface in its own axes, whatever it holds**
  (`turnedFrame` in `paintThroughInside`). X RENDER samples a pixel 17
  across and 15 down, so an edge rasterized through the quarter turn comes
  out a level or two apart from the same edge rasterized in the frame. A
  frame of paths alone went through the turn, one with a word on a surface,
  and the two did not match.
- **What is physical about a box is drawn level with the page**
  (`sidesTurned`, which `levelOf` and `paintBorders` ask): a background's
  images and gradients, and the light on an `inset` or an `outset` border,
  which falls on the page's top and left whichever of the box's sides are
  drawn there. It counts the frames around the box and its own, where it is
  a frame: a vertical table's grid is, and holds the table's borders and
  background. **Anything new a box draws that has a page's up and down asks
  `sidesTurned`**, never `quarterTurnsOf` alone, or a vertical table's own
  borders are shaded as its frame's sides.
- **An outside marker is no item of a line, so it is combined where it is
  laid out** (`layoutMarker`, `combinedMarkerRun`): its suffix's space in
  the composition, held as a no-break space, since Blink sets an outside
  marker's spaces `pre` whatever its style and a space a line ends in is
  no part of its width. `paintMarker` leaves its cell out and
  `paintUpright` draws it, so **anything new that draws upright cells
  outside a line's texts goes through `paintUpright` too**.
- **`vertical-lr` is laid out as `vertical-rl` and put back across**
  (`reflectFrame`): its lines and blocks moved, each whole and none
  mirrored, to where they are laid out from the other end, so its glyphs
  stay the right way up — which is why its lines are made a piece at a
  time (`apart` in `linesOf`), each a layout of its own that can be moved
  alone, quadratic in its lines as that loop is, and why a block's margins
  in it are turned from the other side (`REFLECTED_MARGINS`). A block no
  layout has laid out since it was put back is left as it is
  (`layoutSerial`). A float is put back across its formatting context
  (`floatsPutBack`), as the lines that went round it are: moved with its
  block alone, it stood at the frame's other end, over them.
  A box columns broke is put back a piece at a time, each piece and the
  whole box it is cut from (`wholeY`) in its own column, since each column
  is put back across on its own: moved whole, a piece in a column it fills
  less of kept the other end of it. So **anything that reads which end of
  a piece is the box's start or end asks where the whole box is**, as
  `paintColumnPieces` does for a shadow, and never which piece is first;
  and **anything that paints a piece names its box as the frame's
  `level`**, or an image in it is drawn through the frame's turn.
  **What is on a line keeps its margins as the page has them**
  (`reflectsMargins`): an inline-block, an inline table, an image is moved
  with its line, never put back across, so its left margin stays at its
  left. Handed them reflected, an inline-block with a 12px left margin and
  a 6px right one stood 6px left of where it goes, and every reference page
  that lines inline-blocks up in a `vertical-lr` block was drawn so.
  Anything new that reads a framed box's margins back goes through
  `pageMargins` with the box's style.
- **A frame is laid out with what holds it, or moved whole with it.** All a
  frame holds is a blocker (`noteBlockers`), so no block in one is kept
  alone: its heights run across the page, and in `vertical-lr` its lines are
  in the order `reflectFrame` put them in, where what reads them reads them
  as they were laid out, and an inline-block stood on the wrong one. What
  holds a frame is kept as any block is, and the frame goes with it. A kept
  block's read of the viewport's height is read again (`heightHolds`), since
  a frame fit to the viewport reads it only as it is laid out, and a move of
  the height would lay nothing out. A build apart stops at a frame
  (`buildSubtrees`, `_apart`):
  a frame is made as a build of the whole ends and what is in one takes its
  sides from it, so a change in one builds the whole document. MDN's browser
  compatibility tables turn each browser's name in a `vertical-rl` label,
  twelve frames of three boxes, and they cost every layout of the article the
  5,400 boxes of the table around them. **Anything new a layout keeps asks
  `blockers`**, or it keeps what is in a frame alone. `framed.any` keeps a
  probe from standing anywhere in such a tree.
- **A writing mode and a direction are read ahead of the other
  declarations where a sheet declares a writing mode** (`Cascade._writing`):
  a logical property maps by the element's own, whatever its place in
  cascade order. In a document that declares none nothing is read twice,
  and the direction is as the cascade has it when a logical property is
  read, as before.

**An anchored box follows an anchor a scroll moves by being moved, not
laid out** (CSS Anchor Positioning 1, 3.3; `layoutPositioned`,
`AnchorScroll` in `layout/scroll.ts`). Where a scroll moves a box's
default anchor and not the box — a scroll container's, or the pane's for
a box fixed to the viewport anchored in the document, or the other way
round — the layout places the box against the anchor where the scroll
has it, moves it back to where it would be with nothing scrolled, and the
scroll moves it on with the anchor: `scrollContent` through
`anchoredAcross`, and `followPane` from `_followViewport`. Three things
are load-bearing. **Anything new that scrolls what an anchor is in moves
the boxes anchored across it, and asks `refitAnchored` after**: whether
one now overflows an edge of what it is placed in that is not its
anchor's — the anchor's move with it — which has the next layout try its
position options there, and what `position-visibility` hides. **A layout
places such a box afresh** (`forgetPaneShift`), so what the pane moved it
by is forgotten with it. And a box fixed to the viewport that follows its
anchor is still one of `FIXED_BOXES`, which the pane's blit would hold in
place: it is told where the box was drawn and where it is drawn now
(`_anchoredRects`). **What follows an anchor follows it as a chain**: a box
anchored to an anchored box a scroll moves — or to something in one —
moves with it, on the axes both follow on (`followersOf`, under
`anchoredAcross`), and a box anchored to a sticky box, or to something in
it, moves as far as its stickiness moves it, at a layout and at a scroll
(`anchoredWith`, from `followSticky`). Anything new that moves an anchor
without a layout moves its followers through one of the two. And
`anchor-visible` hides a box whose anchor is not seen at all — hidden by
`visibility`, or in a box `position-visibility` hid, its own anchor gone —
which a restyle in place can change without a layout, so it asks again
where the tree has anchors (`_revisit`).

**A fixed box in the frame a vertical root element turns is placed at
the scroll of its layout** (`viewportInRootFrame`, `placedAtScroll`). The
root element's frame stands for the initial containing block where
nothing positions the root (`rootElementFrame`), but its turn is a
transform, which holds what is fixed in it: such a box is drawn with the
frame, and the pane scrolls it. So in a tree with anchors its containing
block is the viewport as the pane has it, turned, and a scroll of the pane
owes a layout (`_scrolledSinceLaidOut`), which a page's read settles as
well as a paint. Painting it at the viewport through the frame's turn is
what would lift the layout a scroll costs.

**A vertical page whose lines run upwards starts at its bottom**
(`viewportStartsBottom`, `VIEWPORT_SHIFT_Y`, `scrollOriginY`): the right
origin's shape along the other axis. What spills past the top is counted
into the document's height and the document is drawn that far down, which
a layout takes back first (`unshifted`). A page reads its scroll from the
origin (`pageScrollY`, the viewport's `originY`), so **anything new that
hands a page the pane's vertical scroll, or takes one from it, goes through
`originY`**, as the horizontal does through `originX`. `layoutApart`
refuses while the shift is on.

**In a tree with anchors, positioned boxes are laid out in the order a
browser lays them out** (`finishOrder`, `inFinishOrder` in
`layoutDocument`): as the layout of each one's containing block ends, the
boxes in a block before the block's own, and those a positioned box holds
straight after it. Found in the flow's order, a box anchored to an anchor
inside an absolute box after it was placed before the anchor was laid out,
and read a box of no size (CSS Anchor Positioning 1, 2.3 makes that
anchor acceptable). A tree with no anchors keeps the order the boxes were
found in. **Anything new that queues positioned boxes during that loop
keeps the queue in this order**, or an anchor is read before its layout.

**An anchor name is of the tree its rule was written in** (CSS Shadow 1,
3.5, tree-scoped names). The cascade notes, beside `anchor-name`,
`position-anchor`, `anchor-scope`, the anchor functions of the insets and
the sizes, and `position-try-fallbacks`, the shadow root of the tree whose
rule set each, null for the document's (`noteTree`, `TREE_SCOPED`). A
name then matches only a reference of the same tree, as Chrome matches
them (`anchorBoxFor`, `referencedAnchor`). A scope reaches only its own
tree's names, from the anchor's side and from the box's (`scopedAway`), and a
`@position-try` is looked for in the reference's tree and then in each
tree around it (`_positionTry`, by `TreeRules.positionTries`). Two cards'
shadow trees each named their own `--a`, and a target in the second found
the first card's. **Anything new that names an anchor, or refers to one,
notes its tree with `noteTree`**: without one, it is the document's.

**A box's default anchor is found in one place, and an implicit one has no
name** (CSS Anchor Positioning 1, 2.2 and `position-anchor`;
`defaultAnchorBox`). `position-anchor: auto`, and `normal` where the box is
in a `position-area`, is its implicit anchor element (`implicitAnchorBox`):
a `::before`'s or an `::after`'s originating element (`GENERATED_FROM`),
and a popover's whatever showed it — its `popovertarget` button, or
`showPopover()`'s and `togglePopover()`'s `source` — which the facade hands
the host with the `popoverOpen` op, and `dom.ts` keeps by element until the
popover is hidden (`implicitAnchorOf`). An `anchor()` or an
`anchor-size()` that names no anchor, a `position-area`, `anchor-center`,
the scroll a box follows its anchor by (`noteDefaultAnchor`) and
`position-visibility` all reach the default anchor through
`referencedAnchor`, so an implicit anchor is followed and hidden as a named
one is; it is acceptable or not as any anchor is (`acceptableAnchor`), and
no tree and no `anchor-scope` reach it, since it is no name. Two things are
load-bearing. **A tree with a box that may be anchored implicitly is a tree
with anchors** (`mayAnchorImplicitly`, in the builder): nothing names an
anchor there, and `BoxTree.anchors` gates the whole of anchor layout — a
popover's `position-area` found no anchor in a document with no
`anchor-name`. **And anything new that gives an element an implicit anchor
— an invoker command's `show-popover`, an interest invoker — sets it where
the popover goes into the top layer**, through `setPopoverOpen`'s `source`,
whose change of `:popover-open` builds the boxes the layout reads it from.

**A position option a box is placed by is the box's style, and its last
successful one changes once a rendering** (CSS Anchor Positioning 1, 6.2
and 6.5.1.1). The style the chosen option made of the box's, its tactics
applied, is kept by the box (`placedStyleOf`), and `getComputedStyle`
reads it, a `::before`'s and an `::after`'s too (`_placedStyle`): a box
flipped by `flip-start` reads its `width` and `height` swapped. What a
layout places a box by becomes its last successful option only when the
element paints (`commitLastPositions`), as HTML updates it with the
resize observations, so a layout a script forces between two renderings
tries what the last one had; and the option's key holds the declarations
of the `@position-try` rules it names (`positionTryRules`), so a change
to one forgets it. `position-try-order` sorts the options by the room
each leaves on its axis before they are tried (`sortedOptions`,
`roomOf`). **Anything new that lays a box out by an option goes through
`triedStyle`**, or the style it reads back is another.

**What a box inherits of an anchored box is lent it as the anchored box is
placed** (CSS Anchor Positioning 1, 2.1 and 4.1). An `anchor()` and an
option's declarations are computed values, which only layout comes to, so
an `inherit` of an inset, a size or a margin is noted on the style
(`anchorInherited`), and `inheritAnchored` lays each such box out by a
copy with the parent's lengths in those fields, kept as its placed style
(`PLACED_STYLE`, `LENT_TO`) for its relative offset and `getComputedStyle`.
Three things are load-bearing. **A declaration that sets one of those
fields takes the note back** (`forgetAnchorInherited`, in
`applyDeclaration`), or a box that set its own height after inheriting
takes its parent's. **An option with other sizes lays the box out anew**
(`PLACED_SIZES`, `sizesKey`): what a layout keeps of a box is of the sizes
it had, and the second option of one layout was laid out at the first's
height. And **a box placed in a `position-area` reads its insets against
the cells** (`PLACED_AREA`), which are its containing block.

**An `anchor-size()` is kept by the field it is written in, wherever CSS
allows one** (CSS Anchor Positioning 1, 5.1): the sizes, the least and the
greatest ones, the insets and the margins (`setAnchorSize`, the
`AnchorSizeField`s of `anchorSizes`), the field holding its fallback — or
the field's initial value, `ANCHOR_SIZE_UNSET` — until layout makes it the
anchor's length. A tactic and a frame move the fields with the sides they
are of (`movedSizes`, `turnAnchoring`), and `getComputedStyle` reads the
lengths the placement came to (`placedStyleOf`, which holds the resolved
style of every anchored placement). **Anything new that takes an
`anchor-size()` keeps it in `anchorSizes` by its field**, or a tactic
leaves it on the side it was written on. An `anchor()` reading a side of
the other axis is its fallback (`OTHER_AXIS`), and an anchor in the top
layer is no anchor of a box laid out before it there (`topLayerRank`).

**An anchored box in a vertical writing mode is placed in its frame's
axes, and what it is placed by is read in the page's** (CSS Anchor
Positioning 1, 3.1–4.1). `framedStyle` turns what a box's anchor functions
name physically — an `anchor()` inset's side and the anchor's side it
reads, an `anchor-size()`'s axis, and the `@position-try` rules' styles —
as it turns the box's own sides (`turnAnchoring`); what is logical stays
so, and the layout reads it against the containing block's writing mode,
or the box's own for `self-`, through `AnchorAxes` (`startsLow`,
`blockDown`, `laidDimension`, `laidArea`): `start` across a `vertical-lr`
flow is the frame's bottom, since the frame is laid out as `vertical-rl`'s
is. Three things are load-bearing. **An anchor's rectangle reaches the box
through `inFrameOf`**, which turns it out of the anchor's frame and into
the box's: a rectangle read off a box in another frame is in other axes.
**A `position-area` is made the layout's tracks before the tactics run**
(`triedWith`, `areaTracks`), and a tactic flips the layout's axes, so
`flip-block` mirrors across the page in a vertical flow and `flip-start`
swaps about the containing block's start corner. And **a frame is the
containing block of what it holds at its root's padding box**
(`paddingRectOf`): the frame is only as tall as its content, which the
page has as wide, and `left: 30px` in a `vertical-rl` box came out at its
right. An offset read off a box in a frame is turned onto the page as well
(`onPage`, in `_laidOutAt`).

**A horizontal block in a vertical flow's frame is a frame of its own,
which turns back what that one turned** (`makeFrame`'s `back`). The builder
lists it with the vertical roots (`_turnBack`), the walk that turns the
vertical frame's styles stops at it (`later`), and what it holds keeps the
page's styles, which are its axes again. A frame's turn is `frameTurn`,
never its root's writing mode: the turn-back root's is `horizontal-tb`, and
its frame turns as `sideways-lr` or `vertical-rl` does. Four things are
load-bearing. **Anything that converts between a box and the page goes
through every frame around it** — `onPage` and `offPage`, `inFrameOf`, the
reach of a frame in a frame (`frameBounds`) — and never one frame's
`pageRectOf` alone: the shift a reach past the page's left asks for moved a
whole document 30px where it measured a nested frame in the wrong axes.
**A box's axes on the page are its frames' turns added up**
(`quarterTurnsOf`, in `anchorAxesOf`), so a box in a turn-back frame is in
the page's axes. **Anything that compares two boxes in different frames
compares them on the page**, as `clippedAway` does: an anchor in the
turn-back frame and the scroller around it are in two. And **a scroll
container's bars are drawn through its frames' turn** (`frameMatrixOf`),
on the sides the page has at its right and bottom (`scrollBarsOf`): until
this, a scroller in any vertical flow drew none. A `vertical-lr` flow's
frame, which `reflectFrame` puts back across after its layout, holds them
too: **`reflectFrame` moves a turn-back root with the rest and goes no
further into it**, since what is in it is laid out across the page and is
not to be put back. Nor into the root's own frame when the root's flow is
put back: the frame is placed in its root turned, so its box is not where it
draws, and mirrored in the root it took every horizontal block's text out
of its border (`reflectFrame` skips a child in `FRAME_ROOTS`). A block in
the flow, or relatively positioned, a grid's item, and an absolute or a
fixed box, which is placed after the flow was put back across
(`placedAfterReflection`) and moves whole with its frame, have one there
(`holdsTurnBack`), and so has a float, which `floatsPutBack` moves whole
with its frame. Laid out turned, the absolute horizontal sentences of WPT's
`sizing-orthog-*-in-htb` references in a `vertical-lr` root ran down the
page, and a horizontal float's text ran down the page and out of its border
(`float-*-orthog-htb-in-vlr`, and the references of
`flexbox-writing-mode-011` and `-012`).

**A box positioned in a `vertical-lr` frame is placed after the frame was
put back across, and is not put back itself** (`placedAfterReflection`, in
`positionedIn`). The frame hands a box the margins in the order a box that
is put back takes them (`REFLECTED_MARGINS`), so `positionedIn` swaps its
top and bottom ones, and its block axis starts at the frame's far end: the
`rtl` handed to `selfAligned` down, which `ROWS_MIRRORED` alone had said,
for a grid. **Anything new that places a positioned box from its margins or
its block start in a frame asks `placedAfterReflection`**, or it lands a
margin's width off, on the wrong side, in `vertical-lr` alone. And
**`self-start`, `self-end`, `left` and `right` are read from the alignment's
text** (`selfFlips`, `staticAlignment`, `selfAligned`): the keyword layout
keeps holds them as a start and an end.

**A ruby is columns the fix-up makes, and an emphasis mark is drawn where
an annotation of it would be** (`fixUpRuby`, `placeRuby`, `placeMarks`).
The cascade keeps a ruby's boxes `inline`, with `rubyKind` saying which
they are, and the fix-up pairs what a ruby holds into atomic inlines, one
a column (`RUBY_COLUMNS`): an anonymous block for the base and one for
each annotation level, the base first. So the box tree, the line breaker
and the intrinsic widths know nothing of ruby; only three things do. A
column is laid out as any inline-block and then `placeRuby` moves its
annotations against the edge of the base's font and makes it as tall as
they reach, after every `layoutAtomic`, the one `layoutOwn` keeps among
them, which is why it moves each block by how far it is from where it
goes. `ownBaseline` asks the base for a column's, since its last line is
an annotation's. And an annotation that is in no ruby is wrapped in one
(`wrapAnnotations`), but in a column's own blocks (`ANNOTATION_HOLDERS`)
and in a `ruby-text-container`, or the fix-up wraps its own work for good.
Three things are load-bearing. **The base is before its annotations in a
column, and a column of one pair keeps the tree's text in the document's
order**: a segment of several pairs does not, and is the one place it is
not. **Emphasis is that geometry and no other**: every reference WPT has
for `text-emphasis` is drawn with `<ruby><rt>`, so `emphasisRoom` sets a
mark's line as the UA sheet sets an annotation's, its strut's ascent from
`ascentOnLine`, and anything new that moves an annotation in `placeRuby`
moves a mark in `placeMarks` the same way, or the two come apart by a
fraction of a pixel and every reference fails. And **a run's marks are a
field of it** (`DocumentRun.emphasis`), in `RUN_FIELDS`, `sameRun` and the
restyle's `FACE_FIELDS`, since they take room on the line; a paragraph
with any is laid out a line at a time (`strutted`), where `finishLine`
makes the room and keeps the marks by their `LineText`
(`EMPHASIS_MARKS`) for paint. `ruby-position`, `ruby-align` and
`text-emphasis-style` are read from the passive records, though they are
laid out by.

**A formula is laid out in the box tree's blocks, by MathML Core's
algorithm for each element** (`layout/math.ts`, `layout/math-boxes.ts`). A
MathML element of `display: math`, `inline math` or `block math` is a block
or an atomic inline to everything else here — `ComputedStyle.math` beside
`display`, as `grid` is beside `flex` — and the builder gives its box a role
(`MATH_ROLES`); `layoutBoxAt` hands a box with one to `layoutMathAt`, which
lays its children out where its content starts, reads their margin boxes'
metrics and moves each where its parent's algorithm puts it (`settle`). So
paint, hit testing, the selection and `getBoundingClientRect` are a block's,
and what a formula draws besides text is a mark (`MATH_MARKS`) painted after
the box's lines (`paintMathMarks`). Seven things are load-bearing.

- **Its width is what its layout came to** (`MATH_WIDTHS`, which
  `intrinsicWidth` answers first), and its baseline where its layout put it
  (`MATH_BASELINES`, which `ownBaseline`, `firstBaselineIn` and
  `lastBaselineIn` answer first): a formula wraps nowhere, and a line and a
  table row align it by its alphabetic baseline. **A token's text is a
  block's line** (`layoutFlowAt`, guarded by `flowing`, so the hook does not
  take it back), laid out at its widest and then at that width, and its box
  is its glyphs' ink about their baseline, as in Chromium. Anything that
  reads either map of a token clears it first, as `tokenContent` does, or it
  reads its last layout's.
- **The user agent's MathML rules are code** (`mathmlUserAgent` in
  `css/mathml.ts`): nearly all of them are of an element's parent and its
  place among its siblings, which as rules would be universal ones every
  element of every document is asked. A list is one candidate of the user
  agent's, under every rule of the HTML sheet. A MathML element shares no
  style by its key (`_shareable`), and a style shared by the rules matched
  says which list it had (`mathmlListId`): `<mroot>`'s base and index are
  two `<mn>`s alike in every attribute. **A child added or taken out
  restyles what its MathML parent holds** (`bits |= CHANGES_BELOW` in the
  change scope), since no selector says where a child stands.
- **`font-size: math` is decided by the declaration that wins**
  (`sizeIsMath` in the first pass), with `math-depth` applied there too, and
  `math-depth` inherits through `inherit()` like every inherited field: a
  `font-size: inherit` after it, an accent's, takes it back, and an element
  with no depth of its own is at its parent's.
- **What MathML is is `isMathMLElement`** (`dom.ts`), worked out once an
  element from its parent's answer, and nothing until the parser has made a
  `<math>` (`mathSeen`). Past that, every gate is a flag a tree with a
  formula sets: `mathml.any` for layout and paint, `mathBuilt.any` for the
  fix-up, `tree.mathml` for the faces. **Anything new that asks a box for
  its role asks behind one.**
- **The constants are the first available font's MATH table**
  (`math-table.ts`), read through the fontkit font an ntk face carries
  (`fk._getTableStream`, which inflates a WOFF's, in `font-tables.ts`): no
  engine here reads the table, and a face that carries no fontkit font,
  CoreText's or DirectWrite's, is measured by MathML Core's fallbacks and
  stretches nothing. That reach is the one this keeps into a library's
  privates, and a table anything else reads from a face's bytes, its
  `vmtx` among them, goes through `tableBytesOf` there; a public way for
  ntk to hand over a table's bytes would retire it.
- **A formula asks for its face whatever text it holds** (a space added to
  what `WebFonts.request` is handed where `tree.mathml`), since a formula of
  `<mspace>`s is measured by its font's table all the same, and **a face's
  arrival builds a tree with a formula whole** (`_takeFaces`), since its
  constants move every box, text or none.
- **Where Chromium and MathML Core differ, this is Chromium's**, held by
  `test/html/mathml.test.ts`'s numbers from Chrome in STIX Two Math: no gap
  for a slanted child's italic correction in a row and none of a token's
  glyph's; a stretchy operator, and a radical's sign, as wide as the widest
  form it can take whatever it is stretched to (`preferredWidth`); a child's
  margins in the ink its parent stacks by; a glyph assembly whose open ends
  fall short of the least connector overlap, as every face's do; a script
  over or under a plain base as near as the bar's gap, with no floor. The
  operator dictionary is
  generated from WPT's `operator-dictionary.json`
  (`scripts/mathml-operators.mjs`), which is MathML Core's Figure 29, the
  same dictionary its compact Figures 25 to 27 encode: a test that expects
  an entry of MathML 3's that Core dropped (U+223F's spaces, in
  `mo-lspace-rspace`) fails here as it does in Chrome.

**The isolated mode is designed and not built.** `<Html isolated>` — a child
process rendering into an XEmbed window — is specified in `docs/prd-html.md`,
including why the seams stay the parent's and why `handle.document` would
have to say it is a mirror rather than the live tree. The engine is written
so the renderer half is already process-portable; the follow-up adds a runner
over `src/embed/`'s existing lifecycle and changes nothing in `src/html/`.

## A map, and the three caches under it

`src/maps/` is the third element that draws a whole scene, after `<Flow>`
and `<Html>`, and it is here because it adds the case neither of those has:
**the scene arrives a piece at a time and each piece costs tens of
milliseconds to draw.** A dense city tile is 50-140 ms to rasterize on
either backend — that is a software rasterizer over a hundred thousand
vertices, and no arrangement of the component makes it free. What the
component does instead is make sure it is never _in a frame_.
`docs/prd-maps.md` has the format survey, the provider table and every
measurement; what follows is what the next scene element should take from
it.

**Overzoom is sub-tiling, not stretching.** The obvious implementation
clamps the tile cover to the source's own depth and lets the composite
scale what it finds, which is what every simple client does and is visibly
wrong two levels in: OSM cuts to zoom 14, so a zoom-21 view was one tile
rasterized at 2,048 pixels and stretched to 131,072. Instead the cover runs
up to six levels _past_ the source, and those tiles take their data from the
ancestor at the cut level — one fetch, 4,096 possible renderings, each at
its natural size. It is affordable because a feature whose box misses the
cell is skipped before it becomes a path (a deep cell measures _cheaper_
than a whole tile: 6 ms against 56), and it is correct because the geometry
is **clipped** as well as culled — a tile-wide polygon is sixty-four tiles
wide in the cell's pixels, which overflows the same 16.16 fixed point an
unclipped overlay did. `src/maps/clip.ts` is the pair of algorithms both
paths share. The cap is six because the _data_ runs out there, not the
renderer.

**Only for vector data.** A raster tile went through the same cells, and
only the rasterizer read what a cell was: the upload put the whole image
into every cell, so past each raster source's depth the map was a grid of
miniatures of its tiles — from zoom 19 on OSM's raster layer, which is read
a level deeper than the view. An image has nothing finer in it, so past the
cut a raster cell is drawn as the whole of its data tile, stretched
(`MapViewNode._rasterSquares`). The rule to carry: **when a unit of work
changes meaning, every path that does the work has to learn it** — two
paths drew a tile here, and one of them had never heard of cells.

**A hole is covered from whichever side has pixels, and there are two.**
Zooming _in_, the tile already drawn is the target's ancestor — one
composite, scaled up. Zooming _out_, the tiles already drawn are its
descendants, and walking up the pyramid finds nothing, so the first cut
showed the background (with the labels and markers still over it) for as
long as the coarser tile took to fetch and rasterize. The second cut still
chose one neighbour per square — descendants only when one level of them
tiled it, else the ancestor — and a zoom out lands at the _edges_ of the
level it left, where they never do, or two levels past it, where the search
did not look: blank again, sharp tiles in hand. Now each quarter of a hole
comes from the nearest level under it that has it (`fillFromBelow` in
`proj.ts`, four levels down, both renderers) and the ancestor fills only
the gaps, clipped to them so nothing is drawn twice. The rule generalises
past maps: **a pyramid cache has two neighbours, and code that only knows
one of them is half a cache** — and it has them per square, not per tile.

**And a cold view has neither, so it is given one.** Opened, or panned onto
ground nothing has loaded, the view's own twenty-odd tiles landed a square
at a time over the background. Its **overview** — the finest level above it
whose tiles are as large as the pane, four at most (`overviewLevel` in
`proj.ts`) — is asked for ahead of them on every frame, so its requests go
first and its picture becomes the ancestor the existing fill draws every
hole from. The retained renderer draws it first and only where a hole has
nothing as sharp, which keeps it out of a zoom in; the GL store puts its
loads and builds at the front of its queues (`want(tiles, ahead)`), ahead
of a pan's leftovers. The retained renderer also draws it during a gesture,
under a few milliseconds a frame, where a hole has no picture at any level:
"a gesture rasterizes nothing" was the right rule for ground the map has
drawn and the wrong one for a pan over a flat colour. The rule to carry:
**a pyramid's cold start is its coarse level first** — a handful of loads
for the whole view, then the detail over it.

**Three caches, layered, and the layering is the whole argument.** Tile
data, keyed on `source/z/x/y` and valid forever. Up to two rendered
`Surface`s per tile — the one on screen and the one being drawn, swapped
only when the new one is finished, because redrawing in place blanks a tile
for the several frames a redraw takes and above a source's `maxZoom` that is
_every_ integer zoom — each valid for a zoom _level_ and a style but **not
for a camera position** — so a pan composites the same surfaces at new offsets and a
fractional zoom composites them scaled, and neither rasterizes anything. A
label placement in **world** pixels, valid for a zoom and a set of loaded
tiles, so a pan translates it rather than recomputing it. Get the second
one wrong — key a surface on the camera — and every frame of a drag redraws
the world.

**A double buffer per piece is not a double buffer for the scene.** Each
tile keeps its old picture until its new one is finished, which is right
when tiles change one at a time — a zoom level, a display scale — and was
wrong when a style change retired every tile at once: the view was redrawn
a tile at a time, and for the second or more that took the map showed both
styles, under a background and labels that had switched on the first
frame. A restyle now holds the whole previous picture — its generation's
tiles, its background, its label placement — until every tile in view that
has data is redrawn, and swaps it in one frame; a tile still loading does
not hold it, and a view that keeps moving is bounded. The rule to carry:
**when a change invalidates the whole scene, swap the scene, not the
pieces** — and the frame that decides has to have done its work before it
draws anything, which is why `paint` is a work pass followed by a picture
pass.

**Rasterization is budgeted and resumable, and the unit has to be small
enough.** A frame spends at most `rasterBudgetMs` on it and remembers where
it stopped. The first cut resumed between _style runs_, which measured a
median of 47 ms and a maximum of 192 ms per frame, because a road network
is one run of fourteen layers and one of those layers is 90 ms on its own.
Resuming between **layers** brought that to 13 ms median and 55 ms maximum.
The rule to carry: a budget that can only interrupt at a boundary the data
never reaches is not a budget.

**A gesture rasterizes nothing.** Any camera change — a drag step, a wheel,
a programmatic `panBy` in an animation loop — sets the budget to zero for
140 ms. The map sharpens when it stops, which is also when `onMoveEnd`
fires.

**The uncontrolled camera lives on the element.** Not in a `useState` above
it: that is the difference between a drag step costing two numbers and a
damage strip, and costing a render, a commit and a full-pane claim. The
component passes `defaultCamera` down once and `camera` only when the
application is controlling it. `<Flow>` has the same fork; this is the case
where it is load-bearing rather than tidy.

**A per-backend constant is a smell, and this one is gone.** Worth keeping
as a worked example, because it is the finding most likely to recur for
anything else that draws a lot of geometry. On X11 a fill or stroke becomes
an a8 coverage mask over the path's bounding box, uploaded with one
`PutImage`, so a bigger path is fewer uploads over the same pixels — 12,000
vertices measured best and 500 measured 25% worse. On the Cocoa backend the
path went to `CGContextStrokePath`, whose cost was _quadratic_ in the number
of subpaths — 512 measured best and 12,000 measured **three times worse** —
so `<Map>` probed `app.nativeBezels` and picked one or the other.

That was the wrong place for the knowledge, and filing it said so
(react-x11#456): the right chunk is a fact about CoreGraphics that no caller
can know, and with the two backends wanting opposite values a caller that
batched for one pessimized the other. Core chunks the stroke itself now
(react-x11#457, in 2.6.1), so the probe is gone and one constant serves
both — and batching small on Cocoa now _costs_ 20-25% at the zooms that
hurt, because it cuts the path before core can chunk it well. **The rule to
carry: when a constant has to be chosen per backend, the constant is usually
in the wrong repository.**

**The gap was filed rather than worked around, and it closed**, per "no
escape hatches": `CGContextStrokePath` was quadratic in the number of
subpaths (react-x11#456), so one path holding a tile's two thousand building
rings measured 347 ms and the same rings batched measured a fifth of that.
Fixed in core 2.6.1 (react-x11#457), and this package's floor moved with it.
The hypothesis it replaced is worth keeping as a method note: "the Cocoa
context makes one napi call per `lineTo`" is _true_ and is **not** where the
time goes (0.6% of the profile), and only measuring told the two apart.

**Nothing fetches**, which is `<Html>`'s `onResource` rule and is stated at
the top of `src/maps/sources.ts`: a component whose default made requests
would decide, for the application, whose servers it talks to and whose usage
policy it is bound by. The two OpenStreetMap adapters supply the URL, the
schema and the attribution _around_ a `load` the application still writes.
The attribution is the part that is not merely tidy — for open data it is a
licence condition, so a source carries it and the map draws it.

**Two things the seam got wrong that only a real network found**, both now
pinned by tests, and both the same lesson: a component whose data arrives
asynchronously has to be _runnable_ against the real thing before it is
believed. The `signal` handed to a source was a plain object with an
`aborted` getter; `fetch` checks `instanceof AbortSignal` and throws
`TypeError` on anything else, so **every load failed** in exactly the way
the documentation told people to write — and nothing showed it, because a
failed tile draws nothing and a map whose every tile fails is
pixel-identical to one still loading. Hence `onTileError`,
`MapFrameStats.errors`, and a retry backoff (the same bug had every visible
tile re-asked once a frame, pointed at somebody else's servers).

**And a third that only a deep zoom found: clip everything, and know which
limit you are near.** Two of them, in XRender, reached in ordinary use — a
tile composite's coordinates are **int16**, and a stroke's geometry is
**16.16 fixed point**, so 32,767 either way but for different reasons and on
different paths. An overzoomed tile is the first: at zoom 22 against a z14
pyramid a tile is 131,072 logical pixels across, so one that overlaps the
pane starts 73,000 pixels outside it. Overlay geometry is the second. An
overlay is geography, so its far end stays put as the camera zooms into one
corner of it, and a world is `512 · 2^zoom` pixels — 134 million at zoom 20.
ntk hands a stroke's geometry to XRender in 16.16 fixed point, which
overflows a signed 32-bit word at 32,768, so an unclipped route is a
`RangeError` out of `x11/lib/ext/render.js` thrown from inside `paint`,
where no application can catch it. `src/maps/overlay.ts` clips lines
segment-wise, rings as rings (a fill needs a closed boundary, which segment
clipping cannot give it) and an over-large circle as a clipped ring;
`MapViewNode._composite` clips the destination rectangle and moves the
source rectangle to match, which leaves the scale factor untouched. **Any
element that draws application-supplied geometry in a zoomable viewport has
both bugs until it clips**, and a test that only ever frames what it draws
will never find either — the regressions here zoom until they would throw.

**A pane at the window's origin cannot show its origin added twice.**
`abs`, `contentBox()` and a synthetic event's `x`/`y` are the window's
coordinates, and everything the map places is pane-local until it is drawn,
so the pane's origin has to go in exactly once. `_composite` added it a
second time to every tile from the first version on: the basemap landed the
pane's offset right of and below the markers, labels and overlays, which a
user reported as markers drifting as the map zoomed and holding still as it
panned — a constant offset on screen is a different distance on the ground
at every zoom, and a pan blits both together. No test saw it, because every
one mounted the map at the window's origin, where the offset is zero. It is
the 1x-display trap again with an origin in place of a scale, and it has the
same answer: at least one geometry test mounts the element somewhere else
(`test/maps.test.ts` puts it under a header and beside a sidebar).

**Two traps specific to real tile data**, both found by running the decoder
over half a million real features and both now pinned by tests. `extent` is
**per layer**, not per tile: OSM's Shortbread cuts `streets`, `land`,
`ocean` and `water_polygons` at 2048 and its other twenty layers at 4096, so
a renderer that reads it once draws half of them at twice their size. And a
single _feature_ can be an enormous multipolygon — the low-zoom `land`
layer, the high-zoom `buildings` layer — so per-feature culling never culls
it and a per-feature path flush never flushes it. Both wanted per-**part**
handling.

**One `<Map>`, two renderers.** `<Map>` draws through GL (`src/maps/gl/`:
every frame from vector buckets, through a `<glarea>`) where the connection
has direct GL, and through the retained renderer (`MapViewNode`) everywhere
else — `renderer="auto"`, the default, decided in `src/maps/renderer.ts`.
What makes two renderers one component is that **nothing above the drawing
belongs to either**: the camera, the settle window, the gestures, the hit
test and the handle live on `MapController` (`src/maps/controller.ts`),
which a renderer attaches to as a `MapView`; marker order and paint, the
attribution's layout and the overlay order are `overlay.ts`'s; label anchors
are `anchors.ts`'s. A renderer that grows a camera of its own, a hit test or
its own idea of where a label goes is the bug: the handle would change
meaning across a fallback, and a map moved from one renderer to the other
would visibly move. Three rules came with it:

- **The GL module is a dynamic import**, so `<Map>` alone bundles none of it
  — `test/treeshake.test.ts` looks for the GL pane's element name and a
  shader keyword in the entry chunk. Nothing outside `src/maps/gl/` imports
  from it but `loadGlRenderer()`.
- **Nothing large reaches a float32.** A tile's coordinates are small
  numbers from its own corner; an overlay's are geography, so its bucket is
  int16 from a region around the view, and where the region lands is worked
  out each frame in float64 from the camera (`gl/overlays.ts`). A world
  position in float32 at zoom 22 is hundreds of pixels out.
- **Test both renderers with one suite.** `test/maps-renderers.test.ts` runs
  every handle and event test against both. A GL frame in the harness is the
  surface's `onDraw` called by hand with a stand-in context, after
  `app.chooseGLConfig` is stubbed to a promise that never settles, so the
  harness's own "no GLX" failure never lands. `test/maps.test.ts` is the
  retained renderer's, and stays exactly as it is.

**A GL fill is triangles, cut while the map is still, and the fan is
always there.** The renderer draws an opaque fill as earstrip's triangles —
indices into the fill stream's own records — with no stencil, where it drew
a stencil fan and a cover pass over the layer's squares: 20–30% off a dense
frame. The cut costs half a build again, and **the two paths draw the same
pixels**, which is the fact the rest stands on. `scripts/bench/maps-gl.ts
--fills=stencil|triangles` runs either path, on macOS or, through x11-dri's
GBM/EGL, on Linux. Four things to keep:

- **The cut is not part of the build.** `buildTileBuckets` writes the fan and
  `PendingCut` — which rings make which polygon, eight bytes a ring — and
  `cutTile` cuts later, resumably, a chunk of polygons at a time: a build
  worker straight after its build, the main thread in `CUT_SLICE_MS` slices
  that the view (`_cutSoon`) runs only while the camera is still and nothing
  waits to be built, and that ask for no frame. Moved into the build, it cost
  every tile that arrived during a gesture half its build again. **Work that
  changes no pixel and only makes later frames cheaper waits for the map to
  rest the same way.** And a map that is never still never gets it: that is
  the cost, and the fan is why it is safe.
- **A tile not cut draws its fan, tile by tile.** The renderer takes each
  tile's own path within a layer — fans first, their cover cut to the
  squares of the tiles that need it, then the triangles — since a cut tile
  beside an uncut one is the ordinary state while tiles stream in. A path
  that cannot cut at all keeps the fan everywhere: a table without
  `drawElements`, and an overlay (built again as the view moves). Anything
  new that builds fill records without a `PendingCut` leaves
  `LayerDraw.triangles` undefined, which is what sends a tile to its fan.
- **earstrip is a regular dependency.** Some 380 KB unpacked (the second,
  scalar WebAssembly module is for engines with no SIMD), no dependencies of
  its own, no native code, and reached only from the lazy GL chunk — the
  `ical.js` judgement, not the `@xterm/headless` one.
- **Its types are its own, and the floor is 0.3.1.** earstrip 0.2.0 and 0.3.0
  shipped an `earstrip.d.ts` with an extensionless relative `import()`, which
  fails `nodenext` with `skipLibCheck` off (GLMap/earstrip#1), so this
  package routed them through a declaration of its own behind a `#earstrip`
  entry in `imports`. 0.3.1 fixed it and both are gone: `buckets.ts` imports
  `earstrip`, and the range starts at the release with the fix, since 0.3.0
  would put the error back in an app's type check. The same lesson as
  "Vendored from core": a copy of a declaration is for as long as a release
  takes, and the release is what deletes it.

## A PDF somebody else draws

`src/pdf/` is the fourth element that draws a whole scene, after `<Flow>`,
`<Html>` and `<Map>`, and it adds the case none of them has: **the scene arrives
as pixels from an engine that draws better and faster than anything here could.**
`docs/prd-office-documents.md` has the survey and every number, and it is where
the formats after this one are designed.

**Measure the floor before designing around a parser.** The design everybody would
draw is pdf.js's operator list through the 2D context. PDFium in WebAssembly takes
7 to 12 ms a page for finished pixels at 2x, where pdf.js takes 2 to 7 ms for a list
of what to draw, and from there all of PDF's graphics model would be this package's
to write and keep. So a page is tiles. `@embedpdf/pdfium` is the package because it
is the C API and nothing else: `FPDF_RenderPageBitmapWithMatrix` draws part of a page
into a buffer we name, and a friendlier wrapper hides exactly that. It is an optional
peer, as `ondine` is, and its types are written out in `pdfium.ts`. The rule to carry
to the next engine: a Rust or C engine in WebAssembly, on a thread, handing over
pixels, is a real option for anything heavy, and it costs a `.wasm` file rather than
a native build.

**The engine is a thread away and the queue is on this side.** At most `IN_FLIGHT`
tiles are at the engine, and what to ask for next is worked out from the view as each
lands, so a flick leaves nothing behind it. A worker-side queue would have to be told
to cancel, and would still be drawing what nobody will see. A tile comes back in a
buffer moved rather than copied; the one copy is out of the WebAssembly heap, since a
buffer that is the heap's cannot be moved.

Nine things are load-bearing.

- **The thread is ref'd only while an answer is due** (`ThreadEngine`). A listener
  for `message` refs a `Worker` again, so an `unref` before it holds the process
  open for good, idle, with nothing to say why; and one left unref'd lets a process
  with nothing else to do end in the middle of an `await`. A suite run with
  `--test-force-exit` shows neither, and on Node 20 from source there is no thread at
  all: CI's other three jobs ran past 40 minutes. A process of its own is the test.
- **`PdfEngine` crosses numbers and typed arrays only**, so an engine can be a thread
  away, and it is public for the reason `ProcessHost` is. `test/fake-pdf.ts` drives it,
  and its every pixel says where it is: a flat page cannot show a shift. The tests that
  matter mount the view away from the window's corner, at `scale: 2` and at 1.5.
- **Never keep a view of the heap.** It grows, and a grown heap is a new buffer: `_heap()`
  asks each time.
- **What PDFium reports is in the page's own space**, whose origin may be anywhere and
  which `/Rotate` may turn. A box goes through `_shown`, the page's matrix asked of
  `FPDF_PageToDevice` at three points. Worked out from the box and the rotation, a
  selection lands beside the text on a turned page and every other page passes.
- **Pages stay parsed** (`PAGES_KEPT`). A tile of a parsed page is 1.5 ms and parsing a
  dense one is half a second, and two pages side by side in view ask in turn: with one
  kept, each parsed the other away at every tile.
- **A scroll stays on the device grid** (`_snap`). A zoom about a point leaves it
  wherever the arithmetic came to, and a blit from a fraction does not meet the strip it
  exposed. A test that only scrolls from whole offsets passes without this.
- **What an engine cannot draw is asked for once** (`_failed`, `_noSurfaces`). The queue
  asks again for whatever is not there, so a page it cannot read, or a backend with no
  `Surface`, is a loop as fast as it can refuse, which is silent. **A fake engine answers
  on a macrotask**, as a thread does: answered in a microtask, that loop holds the thread
  from every timer, and the test hangs at 100% of a core where it should fail, with
  children a killed runner leaves spinning.
- **What a paint draws is cut to the pass by hand** (`Pass`, `fillWithin`). Core's clip
  is no bound on the pane: a claim beside it merges into one pass with it, as a toolbar's
  text saying the new page does, and a pass over the window is not clipped at all. Drawn
  whole, a tile that straddles the pane's edge lands on the toolbar and stays there, and
  only with tiles on hand: a scroll onto new ground has none in that pass. **Anything new
  a paint draws goes through it**, and a test of it reads outside the element
  (`fenced`), since every pixel inside is right.
- **A thumb is pinned where it was as well as where it is.** It moves against the
  content, so the copy drags its image the other way, and core repairs only the places
  it is told of. Pinned at the new place alone, a sliver of the old image stays at every
  step. From the top of a document that image leaves the pane and nothing shows, so a
  test of this scrolls from the middle.

Everything `PdfViewNode` holds but `_handle` is about pages rather than PDFs, and the
design for the next format moves it to a shared module when one arrives. Do not move it
before that.

One trap from measuring it. **`paintDamage()` is not the view**: a paint of the first tile
to land has no other tile in it, so a metric that asks a paint whether anything was
missing says the view is whole with most of it blank. `_wholeView` asks of the view. And
`scripts/bench/pdf.tsx` sizes its window with `width` and `height`: with `style` the view
gets no room, reports zoom 0.1 and asks for no tiles, which reads as a broken engine.

## A rich text editor over ProseMirror

`src/rich-text-editor/` is `<RichTextEditor>`, and the sentence to keep from
it is: **the model is ProseMirror's and the view is ours.** prosemirror-model,
-state, -transform, -commands, -history, -keymap, -inputrules and
-schema-list run unmodified; prosemirror-view is a dependency for its types
and its `Decoration`/`DecorationSet`, never for `EditorView`, which needs a
DOM. `RichEditorView` (`view.ts`) replaces it and is shaped like it on
purpose: a plugin or a command is handed it as the view, and everything that
lives in state — keymaps, input rules, history, decorations — runs as written
for a browser. `docs/prd-rich-text-editor.md` has the survey and the ledger
of which `EditorView` members and view props exist.

What to know before changing it:

- **Composition, with one retained element per textblock.** Blocks are
  `<box>` flow, and each textblock is `<richeditortext>` — `<richtext>` plus
  a selection band and a caret the view sets imperatively, so a blink or a
  drag re-renders nothing. `BlockView` is memoized on node identity:
  ProseMirror shares every node an edit did not touch, so typing re-renders
  one paragraph and the containers above it. Keep it that way — a prop that
  changes identity every render (a new `ctx`, a fresh style object for every
  block) re-renders the document on every keystroke.
- **Block keys, never positions, reach a block.** Positions move with every
  edit before them. `keys.ts` maps each block's key through the
  transaction's steps (by identity when there is no mapping), and a block
  asks the view for its position when it needs one. Textblock children are
  never keyed. Only what the transaction changed is re-keyed: the top-level
  blocks the two documents share at either end are the same node objects,
  keep their keys and only move, so a keystroke costs the block it lands
  in, where re-keying the document cost six milliseconds a key at 2 MB.
  And a block whose node, key and place are what they were gets its last
  element back (`blockElement` in `render.ts`), so React reconciles the
  block a key changed rather than every block in the window.
- **A value handed in is a reset made of the nodes already there**
  (`replace.ts`). Its first step replaces the whole document with its own
  content. So the history, the caret and a plugin's positions see the reset
  they always saw, and an undo reaches nothing from before it. Then come the
  steps of the change alone, found by `findDiffStart`/`findDiffEnd`. The
  order is load-bearing. With the whole-document step last, a position at
  the edge of the change lands on that step's edge and survives, and an undo
  after an app cleared the draft brought a letter of it back. Narrowing the
  change without the whole-document step does that far more often: the
  typing on either side of it stays undoable. The codec keeps its last parse
  and the nodes each block became (`markdownReader`), so an unchanged block
  is the same node object and its key and element survive through
  `keys.ts`'s identity match.
- **`InlineMap` is the one bridge** between ProseMirror positions (UTF-16, an
  inline leaf counts one) and what `<richtext>` draws (code points, an image
  as its alt text, widgets with no document width, the filler an empty block
  is drawn with). Something new drawn inside a textblock goes through
  `buildInline` and the map; drawn around them, it desynchronises hit
  testing, motion and the a11y text at once.
- **Units.** Event `x`/`y` are logical, the text accessors device pixels;
  `posAtCoords`/`coordsAtPos` take and give logical window coordinates, as a
  plugin expects. The regression is a press at `scale: 2` in
  `test/rich-text-editor.test.ts`.
- **Mod is the backend's; prosemirror-keymap's is the host's.** It reads
  `navigator.platform`, which under Node on a Mac says Mac — Cmd — even while
  the app draws to an X server. `toDomKeyEvent` (`keymap.ts`) swaps Ctrl and
  Meta when the two disagree, and names a chord by its Latin keysym, so
  `Mod-b` is Ctrl+B on X11 and Cmd+B on Cocoa, on any host and any layout.
- **The clipboard is prosemirror-view's, ported** (`clipboard.ts`): the same
  props in the same order, over the htmlparser2 DOM shim in `html.ts`. A copy
  also keeps its slice in the process, because the Cocoa clipboard is
  text-only and a copy and paste inside one editor would otherwise flatten.
- **The markdown parser is shared.** `src/internal/markdown/` is the parser
  `<Markdown>` renders and the one the editor reads with, plus the
  serializer it writes with. A parser change changes both components; the
  model test round-trips a generated corpus and fails on any document that
  loses text or does not settle after one trip.
- **Suggestions are plugin state; the component only draws them.**
  `suggest.ts` keeps the open trigger, its query, the rows and the
  highlight in a plugin's state and takes the list's keys in its
  `handleKeyDown`, so an app that owns the EditorState gets the list by
  putting `suggestions([…])` in its plugins — ahead of `defaultPlugins`, or
  the keymap's Enter splits the paragraph before a row can take it. The
  component's `onKeyDown` runs before every plugin, which is why its
  submit-on-Enter defers to an open list; and an Escape a plugin claims does
  not arm the Tab-out (`view.ts`, `keyDown`) — the list's Escape closes the
  list, and the next one arms the Tab.
- **A markdown table keeps markdown's shape.** `tables.ts` wraps
  prosemirror-tables' commands so that a table which starts with one header
  row, first, and no spans ends that way too: a row added above the header
  becomes it, a deleted header hands over to the row below, and a new cell
  takes its column's alignment. A table of another shape — a header column
  from HTML — is left as prosemirror-tables leaves it. Its `tableEditing()`
  plugin is not used: that cell selection runs on DOM mouse events.
- **Table columns follow their content, measured per cell.** `TableView`
  lays each cell's text out through the app's font manager and caches the
  width by the cell _node_, so typing measures one cell again. The rows are
  separate boxes and still line up because every row's cells get the same
  `flexBasis` and shrink alike.
- **Plugin views are made after the first commit** (`mountPluginViews`,
  from the component's layout effect). A browser's EditorView has its DOM
  from its constructor, and plugin views are written to find `view.dom` —
  y-prosemirror's cursor plugin listens on it for `focusin`/`focusout`,
  which the root element answers. A collaborator's caret is a widget whose
  `toDOM` returns `remoteCaret`'s description (`collab.ts`); the view asks a
  text-less widget's `toDOM` once, cached by the widget's type, and a
  builder that reaches for `document` throws and is skipped.
- **No press is cancelled**, since a cancelled press moves no focus, and
  core's focus is the one a press wants: a `'script'` focus from a handler
  would light a ring and scroll a tall editor to its top. So core arms a
  drag from every press on the `draggable` root, and `onDragStart` cancels
  one whose press was not on the selection (`dragCandidate`), after which
  the gesture goes on as ordinary mouse events.
  An in-app drop reaches its target with no modifiers — core builds it
  with `buttons: 0` — so the copy modifier travels in the slice payload
  from the source's last `onDrag`; and an in-app drop must answer
  synchronously, because `onDragEnd` follows at once.
- **A long document draws a window of its top-level blocks**
  (`virtual.ts`, over `src/internal/`'s window). The view's geometry is
  laid-out text and a block outside the window has none, so the view asks
  `BlockWindow.drawn` before it needs one — `scrollToSelection`, and the
  motions in `LAID_OUT` — and otherwise has the block revealed and
  finishes in the callback. A block is measured with the gap after it:
  the content column keeps its `gap`, and each spacer gives one back.
- **Subpath only.** The one component not re-exported from `src/index.ts`:
  ProseMirror's declarations name DOM globals (`dom-globals.d.ts` declares
  the four this repository needs), and an app importing anything from the
  barrel loads every re-exported declaration. The treeshake test pulls it
  from `./dist/rich-text-editor/index.js`.

## Commands

```bash
npm run build         # tsc: src/ -> dist/. `pretest` and `prepack` run it
npm test              # builds, then node --test via tsx — no $DISPLAY needed
npm run lint          # eslint, over the JavaScript only — see "Linting"
npm run format        # prettier --write
npm run format:check  # what CI runs
npm run typecheck     # builds, then tsc over src, test, examples, scripts
npm run check:package # exports map + tree-shaking contract (needs a build)
npm run docs          # sync docs/ into website/ and serve it
npm run docs:build    # what the deploy workflow runs
npm run bench:zengarden  # the CSS Zen Garden against Chrome — scripts/zengarden/
npm run bench:zengarden -- --native  # the same on the native backend: Windows, a Mac
npm run bench:zengarden:scroll  # a Zen Garden page scrolled, frame costs by region
npm run bench:zengarden:resize  # each design's window dragged narrower, frame costs
```

Every `examples:<name>` needs a display — a real `$DISPLAY`, or a Mac running
the native backend (`REACT_X11_BACKEND=cocoa`). There is one per component;
`package.json` is the list. The ones with something more to say:

```bash
npm run examples:calendar    # a bus, or EventKit, for the day dots
npm run examples:maps        # and a network — real OSM tiles
npm run examples:terminal    # X11 only, and an emulator installed
npm run examples:terminal-vt # a pty module (node-pty), or Bun >= 1.4
npm run examples:terminal-ssh   # SSH_HOST/SSH_USER, and `npm i -D ssh2`
npm run examples:media-player -- <file>   # mpv or VLC on X11, or ffmpeg
npm run examples:tray-host   # X11 only, and no other tray on that display
npm run examples:three       # a GL context: see docs/components/three.md
npm run examples:tree -- <dir>  # defaults to cwd
npm run examples:browser -- [url]  # and a network; BROWSER_DEBUG=1 logs requests
npm run examples:browser:app -- [url]  # macOS: as an app of its own, for the camera
npm run examples:tree -- --stress[=rows]  # generated 100k-row tree instead
npm run examples:flow-stress    # the measured pan loop, with an X-traffic HUD
```

`pretest` and `pretypecheck` both build, and both have to. `package.test.ts`
imports `@react-x11/components` **by name** — the self-reference Node allows
a package with an `exports` map — because that is the only way to exercise
the resolution an installed copy actually gets. That name resolves to
`dist/`, so without a build the packaging test cannot run and `tsc` cannot
even find the module. Do not "optimise" either hook away: the failure is a
clean checkout where `npm run typecheck` reports two missing modules that
are not missing.

**Run `npm run setup:git` once in a clone.** It turns on the merge driver
`.gitattributes` names for test files (`scripts/merge-insertions.mjs`): where
both sides only added lines at the same place — two PRs each adding a test
at the end of a file, or after the same test — a merge keeps both, ours
first, and leaves every other conflict as it was. That is most of the
conflicts a merge of master into a PR here meets: 87 of the 152 merges of
master into PR branches between 20 and 29 November that conflicted would
have resolved by themselves. A worktree shares its repository's config, so
once is enough for every worktree. GitHub uses no merge driver, so a PR it
calls conflicting still needs a merge pushed; this only takes the hand
resolution out of it.

**CI runs what a change reaches, and master runs everything.** A PR's test
job is planned by `scripts/ci-tests.ts`: the test files whose import graph
reaches a changed file, on Node 20 and 26, in shards balanced by
`scripts/ci-test-times.json`. Pushes to master run every file on all four
versions, which is what catches an edge the graph missed. The graph is read
with regular expressions, so **a test that reaches code some other way than an
import** — a path read from disk, a child process started by file name —
needs that edge taught to `IMPORT`, or a change to it runs no test on its PR;
`test/ci-tests.test.ts` holds the cases. `node scripts/ci-tests.ts affected
<file>...` says what a change would run. Anything that is not `.ts` under
`src/`, `test/`, `examples/` or `scripts/` runs everything, docs run
`test/docs.test.ts`, and the site runs nothing.

Tests are headless: react-x11's harness runs node-x11's pure-JavaScript X
server in-process. Use `{ backend: 'mock' }` unless a test genuinely needs
real pixels — the mock context has no path API, which is why a component's
`paint` should skip drawing rather than throw when it is missing.

## Adding a component

1. Check it against the split criteria above. If it belongs in core, say so
   and stop.
2. `src/<name>/` with `index.ts`.
3. Add the `./<name>` subpath to `exports` — pointing at `dist/` — and the
   re-export to `src/index.ts`. Props types go out through
   `export type { … }`, so `verbatimModuleSyntax` keeps them out of the emit.
   The one exception is a component whose _declarations_ need something an
   app may not have: `rich-text-editor` is subpath-only, because
   ProseMirror's types name DOM globals and the barrel would hand that
   requirement to every app (see "A rich text editor over ProseMirror").
4. Add its entry to `COMPONENTS` in `test/treeshake.test.ts` — export name
   plus a string only that component's modules contain. The "one component
   does not drag in the others" test is a loop over that list, so a missing
   entry silently drops the component out of the guard.
5. Tests in `test/<name>.test.ts`, type tests in `test/types/<name>.tsx`, an
   example in `examples/<name>.tsx`.
6. **A page in `docs/components/<name>.md`**, and its row in
   `docs/README.md`. See "Documentation" below — `test/docs.test.ts` fails
   without it, so this is not a step that can be left for later.
7. If it registers an element, declare it to JSX in the component's
   `index.ts` — the `declare module 'react-x11/jsx-runtime'` augmentation.
   It needs `import type {} from 'react-x11/jsx-runtime';` above it: nothing
   in `src/` writes JSX, so the build program has no other reason to load
   the module being augmented, and TypeScript rejects an augmentation whose
   target it never resolved. The import is type-only and costs no bundle.

## Documentation

**There is one copy of the reference, it lives in `docs/`, and the site
renders it rather than restating it.** `website/scripts/sync-docs.mjs` copies
`docs/` into the Docusaurus tree at build time, adding front matter and
rewriting the links that escape the directory. Nothing under
`website/docs/reference/` is committed, and a page deleted from `docs/`
disappears from the site because the output tree is rebuilt from scratch.

The shape:

- `docs/README.md` — the index, and the site's `/docs/reference` landing
  page. Every component page has a row in one of its two tables.
- `docs/components/<name>.md` — **one page per `src/<name>/`**, components
  and shared modules alike. The filename is the subpath, so
  `@react-x11/components/tray-host` is `docs/components/tray-host.md`.
- `docs/<topic>.md` — design documents and anything that is not one
  component. `prd-vt-terminal.md` is the worked example.

`test/docs.test.ts` is what keeps this true, and it checks both directions:
a component with no page, **and a page with no component**. The second is the
one that rots quietly — delete a component and its page keeps describing
props nothing has, and the site keeps serving it. It also asserts every page
starts with a `# Heading`, because that heading is what titles the page in
the sidebar; without one the sidebar says `tray-host`.

What a component page owes the reader, in roughly this order:

1. The import line and a real snippet — the shortest thing that works.
2. What the component _is_, in a sentence, including whether it registers a
   host element.
3. Props, as a table. The default goes in the description rather than a
   column of its own; most defaults here are a sentence, not a value.
4. The handle, if it has one, and the event shape, if it has one.
5. **The decisions.** Every component in this package has two or three
   behaviours that look like gaps and are not — one tray per display,
   `write()` returning `false` on an embedded emulator, a missing player
   being an ordinary state rather than a throw. Those are the paragraphs the
   reader actually needs, and the source comments are usually already written:
   move the reasoning, do not re-derive it.
6. The `npm run examples:<name>` line, when there is one.

Two rules that are easy to get wrong:

- **Do not restate the README.** It is the tour — what the package is for,
  and why a component is here rather than in core. `docs/` is the detail.
  When both would say the same thing, the README gets the short version and
  links.
- **Links out of `docs/` are rewritten to GitHub by the sync script, and
  links inside it stay relative.** So link a sibling page as
  `[Terminal](terminal.md)`, and the site and the GitHub view of the repo
  both work.

**In a page many PRs edit, a sentence starts on a line of its own, and a
feature list is a list.** `docs/components/html.md`'s "What renders" is
written so: each labelled paragraph's list of what it supports is one bullet
an item, and every sentence after it starts a new line, wrapped at 78 within
itself. Two PRs that each extended the same sentence of a wrapped paragraph
were most of the conflicts left once test files merged by themselves (31 of
34 in that file, from 20 to 29 November). So **add a feature as a new bullet,
and a decision as a new sentence on its own line**, rather than a clause on
the end of one another PR may be extending too. Markdown joins the lines, so
the page reads as it did.

### The site

`website/` is a Docusaurus site with no build step of its own beyond
Docusaurus. It has two hand-written pages — `intro.md` and
`getting-started.md` — and everything else is synced. It deploys to GitHub
Pages from `master` through `.github/workflows/deploy-docs.yml`.

```bash
npm --prefix website ci     # once
npm --prefix website start  # sync + dev server
npm --prefix website run build
```

`onBrokenLinks` and `onBrokenAnchors` are both `throw`, deliberately: a
heading renamed in `docs/` must break the build rather than quietly leave a
dead link. Markdown is parsed with `format: 'detect'`, so `.md` files are
CommonMark and not MDX — these docs are full of bare element names like
`<box>` and of `{braces}`, neither of which is valid MDX.

## Pull requests

### Screenshots

- When a PR contains changes that can be detected by eye (rendering, widgets,
  layout, the docs site), include screenshots **rendered by the PR's own
  code** in the description. Headless recipe: render into node-x11's
  in-process X server, read back with `getImageData` (RGBA, as a canvas's is: core's readback was BGRA once, and a PNG written from it as though it still were has red and blue swapped), save
  with `pngjs`. Everything here is testable without a `$DISPLAY` for exactly
  this reason. For the docs site, `npm run docs:build` and then a headless
  browser against `website/build`.
- **Do not commit PR-illustration images to this repo.** Upload them to
  GitHub's user-attachments storage — the same place a drag-&-drop into the
  description puts them. Commit an image under `docs/img/` only when it is
  useful beyond the PR itself, which means the README or the docs site.
- **Upload with `gh-attach`**, which replays the web UI's upload flow with a
  saved session and splices the results into the body:

  ```bash
  gh-attach sidorares/react-x11-components <pr#> shot-a.png shot-b.png
  ```

  It replaces a `<!-- drag in: shot-a.png -->` placeholder where the body has
  one and appends the rest, so writing those placeholders while drafting is
  worth doing either way. `gh-attach login` re-captures the session when it
  has expired.

- user-attachments has **no public API** (github/community#29993), which is
  why a PAT or `gh` alone cannot do this and why the tool exists. Without a
  usable session, fall back to **ntk's** convention instead of giving up:
  commit the PNGs under `docs/img/` on the PR branch and reference them as
  `https://raw.githubusercontent.com/sidorares/react-x11-components/<commit-sha>/docs/img/…`.
  SHA-pinned links survive the branch being deleted on squash-merge. That
  leaves the images in history, which is the cost, so prefer `gh-attach`.
- A freshly uploaded asset is **private**: its URL 404s for logged-out
  visitors until it is referenced from content they can see. Embedding it in
  the PR body is what publishes it — a bare uploaded URL is useless on its
  own.

### Documentation

A PR that adds or changes a component changes its `docs/components/` page in
the same PR. `test/docs.test.ts` catches the missing page; it cannot catch a
page that still describes the old props.

## Incoming: what is planned to move here

The table is the running decision record, so that "should this move?" is not
re-litigated from scratch each time.

**Moved so far:** `<Calendar>` and `<DatePicker>`, from react-x11
`src/components/`. They are still exported by core as well, and core is
expected to drop them — until it does, an app that imports the name from both
places gets two independent widgets, which is harmless (neither registers a
host element) but is not the end state. See "Vendored from core" above for
what came with them.

**Replaced rather than moved:** core's ntk-backed `<markdown>` element.
`src/markdown/` is a from-scratch successor (its own GFM parser, tolerant
of streaming-truncated input; rendering is box/`<richtext>` composition),
because ntk's `MarkdownView` and `HtmlView` widgets are being deprecated
and neither supported selection. The reuse question was asked against
Vercel's Streamdown first and answered "behaviour yes, code no" — its
pipeline is remark→rehype→DOM, but its `remend` package's
unterminated-markdown rules are implemented natively by
`src/internal/markdown/parse.ts` (as parser tolerance, not a repair pre-pass; the
handlers were read, not imported).

**And `HtmlView`, which this file previously said would never be replaced.**
That line — "there is deliberately no `<html>` successor: nothing in this
package renders through an HTML pass" — was answering a different question,
and the distinction is the thing to keep rather than the conclusion.
_Markdown does not go through HTML_, and that stays true: it has its own AST
and box composition is better for it. `src/html/` exists because HTML arrives
as an **input in its own right** — mail, release notes, a CMS, an exported
report, a model's output — with no markdown upstream of it to render instead.
See "An HTML renderer that draws" above and `docs/prd-html.md`.

And core's own `<Tree>`, which is the first _core widget_ replaced rather than
moved: `src/tree/` is a successor that imports none of it, because core is
retiring the widget rather than handing it over. What that changes about how
one is written is in "Replacing a core widget rather than moving it" above.

| Candidate                                        | Where it is now                                                                                     | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<markdown>`, `<html>`                           | replaced by `src/markdown/` and `src/html/` here                                                    | **Done** for both. ntk's document widgets are deprecated ([ntk#106](https://github.com/sidorares/ntk/issues/106)); `<html>` was recorded here as "never" and is not — see the note above and `docs/prd-html.md` for why the distinction changed rather than the rule.                                                                                                                                                                                                                                                                                                                                                                                                         |
| MDX in `<Markdown>`                              | block position + expressions, here (`src/internal/markdown/tags.ts`, `src/markdown/expressions.ts`) | **M1 + M2 shipped — [docs/prd-mdx.md](docs/prd-mdx.md).** Two gates, two statements: `components` decides what a document may _reach_ (a tag is a component iff its name is a key in it, so no document that rendered before can change; attributes are strings/`true`/JSON, nothing evaluated); `scope` decides whether it may _compute_ (`new Function`, no sandbox — never pass it with model output). Still open: the inline half, which needs a `TextRun` that can reserve advance width for an embedded element; `<Html>`'s answer is a CSS line-box engine and is not borrowable.                                                                                      |
| `<svg>`                                          | ntk (`SvgView`), wrapped in react-x11                                                               | **Staying in ntk**, per ntk#106. Recorded here so it is not reopened.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `<tex>`                                          | replaced by `src/formula/` here                                                                     | **Done.** The last ntk document widget planned for decommission: `layoutTex` rendered one opaque drawing, so nothing inside it selected. `<Formula>` is a from-scratch successor (KaTeX's virtual DOM + its own CSS-subset layout, none of ntk's tex.js), selectable via the text accessors, fed by `<Markdown>`'s `fences` seam. `katex` is an optionalDependency here; ntk drops it.                                                                                                                                                                                                                                                                                        |
| mermaid                                          | `src/mermaid/` here, compiled by ondine (an optional peer)                                          | **Done**, over [ondine](https://ondine.sh) rather than mermaid: a Rust compiler that follows Mermaid's syntax, shipped as WebAssembly — 13 ms to compile the module once, tens of µs a diagram, no DOM. mermaid itself stays dropped (155 MB for a grammar). ondine's SVG is read into a scene and drawn by a registered element, because `SvgView` reads no custom properties and one opaque drawing selects nothing; `<Markdown>` reaches it through `fences`. ondine is an optional _peer_: some 46 MB installed. See `docs/components/mermaid.md`.                                                                                                                        |
| `<Tabs>`                                         | superseded by `src/tabs/` here                                                                      | **Done.** Same successor relationship as `<Tree>`: Chakra's compositional API with the parts spelled flat (like `<Timeline>`), keeping core's keyboard/RTL behaviour and dropping the items-array API. Core's remainder is an open core-side decision.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `<Tree>`                                         | superseded by `src/tree/` here (see above)                                                          | **Done.** Core's `src/components/Tree.js` is being retired; this is a successor, not a wrapper, and imports none of it. See "Replacing a core widget rather than moving it".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `<Table>`                                        | superseded by `src/table/` here                                                                     | **Done.** Same successor relationship as `<Tree>`; prop-compatible with core's, plus accessors, variable-height virtualization, multi-select and seams. Core's remainder — stripped or removed — is an open core-side decision. `docs/prd-table.md` is the design record.                                                                                                                                                                                                                                                                                                                                                                                                     |
| 3D scene graph, Three.js / r3f layer, `Canvas3D` | `src/three/` here                                                                                   | **Done**, with `<glarea>` staying in core exactly as planned — the worked example in "The boundary can run through a feature". `<Canvas>` is r3f-shaped over one `<glarea>`, with its own JSX runtime subpaths (`./three/jsx-runtime`, `./three/jsx-dev-runtime`) because the intrinsic element names are the family's, not core's. Runs on all three GL flavors, the Cocoa backend's CGL-into-a-CALayer included; `three.js` itself is not a dependency.                                                                                                                                                                                                                     |
| A 2D map                                         | `src/maps/` here                                                                                    | **Done.** `<Map>`: MVT tiles, a GL-style-shaped style subset, markers and overlays, over one element that draws the map. The third scene element, and the first where the scene arrives a tile at a time — see "A map, and the three caches under it" and `docs/prd-maps.md`.                                                                                                                                                                                                                                                                                                                                                                                                 |
| react-flow clone                                 | `src/flow/` here                                                                                    | **Done.** `<Flow>`: react-flow's surface API over one element that draws the graph, with a `render` seam for bodies that must be real widgets. See "Drawing beats composing".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `<Terminal>`, `<MediaPlayer>`                    | new, here (`src/terminal/`, `src/media-player/`)                                                    | **Done.** Built on core's `<foreign>`; the wrapper is here because a binary dependency can never be core's. See "Running someone else's program".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `<TrayHost>`                                     | new, here (`src/tray-host/`)                                                                        | **Done** (issue #17). XEmbed's third consumer here, and the other side of it. Core keeps the _plug_ side — `createRoot({ embedInto })` is renderer internals.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A StatusNotifierItem host                        | nowhere yet — but the _item_ side landed in core                                                    | **Still planned here**, as a sibling of `<TrayHost>` with its own issue. Shares intent with `<TrayHost>` and nothing else: it pairs with core's `dbusmenu.js`, not with `<foreign>`. Note the split — the **item** side (an app putting its own icon in a tray) shipped upstream in react-x11 as `useTray()`'s freedesktop rung (react-x11#353), on `src/statusnotifier.js` + the extracted `src/dbusmenuexport.js`. That is the same seam `<TrayHost>` sits on: core owns being _in_ a tray, this package owns _being_ one. A host here consumes `org.kde.StatusNotifierWatcher` and core's dbusmenu **client** half, which does not exist yet and is the real prerequisite. |
| A pure-JS VT backend for `<Terminal>`            | new, here (`src/terminal/vt/`)                                                                      | **Done** (issue #19). `backend="vt"`, behind the existing props: pty + `@xterm/headless` + a cell-grid renderer. See "The terminal that is not somebody else's program".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `<TerminalOutput>` — a captured session          | new, here (`src/terminal-output/` + `src/ansi/`)                                                    | **Phase 1 done.** A log is a document, not a grid, so flow mode is `<richtext>` spans with no dependency at all. The cell-grid path for captures that addressed the cursor is phase 2 — see [the PRD](docs/prd-terminal-output.md).                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| PDF                                              | new, here (`src/pdf/`)                                                                              | **Done.** `<Pdf>`: PDFium as WebAssembly on a thread, an optional peer, and one element compositing its tiles. Reading only. See "A PDF somebody else draws".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Word, PowerPoint, Excel                          | nowhere yet                                                                                         | **Designed, not built**: [docs/prd-office-documents.md](docs/prd-office-documents.md). `@silurus/ooxml` for docx and pptx, through an adapter that was proved on X11 and not yet on Cocoa, and `hucre` with `numfmt` for xlsx. Reading first: authoring is a contract this package has not taken on.                                                                                                                                                                                                                                                                                                                                                                          |
| A WYSIWYG rich text editor                       | new, here (`src/rich-text-editor/`)                                                                 | **Done.** `<RichTextEditor>`: ProseMirror's model, transforms and plugin system, drawn by this package — the view is ours and `EditorView`-shaped, so every plugin that lives in state (keymaps, input rules, history, decorations, collaboration) runs unchanged and the ones that reach into the DOM do not. Not in the barrel: ProseMirror's declarations name DOM globals. See "A rich text editor over ProseMirror" and [the PRD](docs/prd-rich-text-editor.md), which also carries the follow-ups (IME tiers, inline widgets, images in text).                                                                                                                          |

Verified against ntk 7.2.0 on 2026-08-09: `MarkdownView`, `HtmlView`,
`SvgView` and `layoutTex` are all still exported; only mermaid is gone.

A note on precedent: react-x11's `NEXT_STEPS.md` §10 records an earlier
decision that the widget set stays in core and siblings live in that repo as
workspaces. That is still true of the _core widget set_ — it is not what
this package is. This package exists for the things that fail the "vast
majority of apps" test, which the core widgets pass.

## Conventions

Mostly inherited from react-x11. The language is the one place the two repos
have diverged, so moving code between them is no longer quite mechanical —
see below.

- **TypeScript, compiled to ESM.** `src/*.ts` in, `dist/` out,
  `"type": "module"`. What ships is plain ESM JavaScript with declarations
  beside it, so a _consumer_ still needs no build step of their own. That
  was always the point of the older "no build step" rule; this repo now pays
  the compile itself instead of pushing it downstream.
- **No JSX in library source.** `React.createElement` (aliased to `h`). JSX
  is fine in `examples/`, `test/types/` and tests.
- **Declarations are emitted, not written.** The props interface lives beside
  the code that reads it and `tsc` produces the `.d.ts`. `skipLibCheck` is
  still off, so react-x11's own declarations are checked too.
- **`verbatimModuleSyntax` is on**, so a type-only import must say
  `import type`. That is what keeps the emitted JavaScript identical to the
  source minus the types, and what stops a type import becoming a runtime
  one that the tree-shaking guard would then catch.
- Prettier with `singleQuote`, eslint flat config. Both match core's.
- **Conventional commits** — release-please reads them. `feat:` for a new
  component, `fix:` for a bug, `feat!:`/`BREAKING CHANGE:` for a prop or
  export that changes shape.
- Comments explain _why_, especially where getting it wrong fails far from
  the cause. Both traps in "Gotchas" are that shape.

### Moving code to or from core

core is still JavaScript with hand-written `.d.ts`. Bringing a component
here means folding its `.d.ts` into the `.ts`; sending one back means
splitting them again. Everything else — the element registration, the node
subclass, the tests — transfers unchanged, because none of it was ever
typed at runtime.

### Linting

**eslint does not see the TypeScript, and cannot yet.** typescript-eslint's
parser is built on the classic `typescript` JavaScript API; TypeScript 7 is
the native compiler and its package exports `version.cjs` and a set of
`./unstable/*` entry points instead. Every published typescript-eslint,
canary included, still declares `peerDependencies.typescript` as
`>=4.8.4 <6.1.0`. There is no configuration that makes it work.

So `npm run lint` covers `eslint.config.js` and any other `.js`/`.mjs`, and
`tsc` covers the rest: `strict`, plus `noUnusedLocals` standing in for the
`no-unused-vars` rule this repo actually relied on (`args: 'none'` there is
`noUnusedParameters` left off here). `eslint-plugin-react` went with the
last `.jsx` file — its two rules only ever existed to stop `no-unused-vars`
flagging an `import React` that the classic JSX transform required.

**When typescript-eslint supports TypeScript 7**, add it back: install it,
spread `tseslint.configs.recommended`, and give it a `files: ['**/*.ts',
'**/*.tsx']` block. Consider dropping `noUnusedLocals` at that point so the
same finding is not reported twice.

## Releases

release-please on `master` opens the release PR; merging it tags, and the
workflow publishes with npm trusted publishing (OIDC), so there is no token
secret in this repo.

It runs in **manifest mode**: the strategy is in `release-please-config.json`
and the current version in `.release-please-manifest.json`, not in the
workflow. `release-please-action@v5` accepts no per-package inputs — pass
`bump-minor-pre-major` to the action and it warns and ignores it, which looks
like it worked until the release PR proposes the wrong version. Change
release behaviour in the config file.

`bump-minor-pre-major` is what keeps a `feat:` bumping the minor instead of
jumping to 1.0.0. Stay in 0.x until the API has actually been used.

**The publish checks out the commit release-please tagged, not the one that
started the run** (`steps.release.outputs.sha`), and refuses to publish a
`package.json` whose version is not the release's. The two commits differ
when a release PR is merged while the run for the push before it is still
going: that run finds the PR merged and makes the release, and its own commit
carries the old version. v0.62.0 went that way — its run built 0.61.0, npm
refused it, and the release commit's run found the release made and skipped
the publish, so a tag stood on GitHub with no package behind it. A release
left so is published from its tag by hand, through the same workflow, so
trusted publishing still applies:

```bash
gh workflow run release-please.yml -f tag=v0.62.0
```

Two one-time setup steps, neither of which the workflow can do:

1. ~~**The first publish must be manual.**~~ **Done** — `0.1.0` is on the
   registry (published 2026-08-09), which is the precondition trusted
   publishing binds to. Kept here because it is the step that is invisible
   once it has happened.
2. The `@react-x11` npm scope must exist and this repo + workflow must be
   configured as a trusted publisher for `@react-x11/components`.

`dist/` is not committed, so publishing depends on the build running. It
does: `prepack` is wired to `npm run build`, which covers `npm publish` and
`npm pack` alike, and the release workflow also builds explicitly so a
compile failure is its own red step. What this means for the manual first
publish is that it has to happen after an `npm ci` in a clean checkout, not
from a tree where `dist/` was left over from something else.

**That gate has cleared.** The rule used to be "do not publish before
react-x11 2.0.0 is on npm", because the peer range could not be satisfied.
Core 2.0.0 shipped, so releases are unblocked — and `0.1.0`, published while
the range was still unsatisfiable, became installable the moment it landed.

## Gotchas

Both of these are inherited from `registerElement`, and both fail a long way
from the cause:

- **`drawn` decides whether the element paints at all.** `paintOrder()`
  filters children on `DRAWN_KINDS`; a kind missing from it lays out
  correctly, reports a sensible `abs` rect, and never appears on screen, with
  no error anywhere. `registerElement` opts you in unless you say otherwise —
  so the failure mode is passing `drawn: false` without meaning it. Assert
  membership in a test, the way `test/markdown.test.ts` does for
  `<richtext>`.
- **`semanticNames` is the difference between DEV and production.** react-x11
  throws in development on a style property written as a flat prop
  (`<richtext color="red">`), because that is usually a real mistake. An
  element whose own vocabulary overlaps the style vocabulary — `color`,
  `width`, `opacity`, `stroke` — must declare those names, or it throws on
  its own props in development and works in production. Check a name with
  `isStyleProp` from `react-x11/style` before you rely on it.

One more, specific to here:

- **`node.kind` must equal the registered element name.** react-x11 rejects
  the node otherwise, and the reason it bothers is that `kind` is what paint
  order, the test queries and the DEV assertion all match on. Keep the name
  in one exported constant per component and use it in all three places.

One that comes from Node 20, and fails a long way from the cause:

- **An `assert.ok` inside a `waitFor` has a message.** Without one, Node 20
  builds the message by parsing the test's own source with acorn, and that
  search is quadratic in the file: `waitFor`'s two-second budget ran for five
  and eight minutes on `test/pdf.test.ts`, at a line or two of the file, and
  the job failed after 28 with `'false == true'`. Node 22 and later do not
  parse, so nothing shows locally. It looks like a hang at 100% of a core.

One that comes from the test harness:

- **The in-process server is not pixman.** ntk draws a mask either itself
  or with the server's trapezoids, picked by size, and since 8.18 its own
  is pixman's algorithm to the byte (sidorares/ntk#507), so on a real X
  server the route never shows. The pure-JavaScript server the suite runs
  on rasterizes trapezoids its own way, and does not always agree. So a
  test that compares a full repaint, large enough to go to the server,
  with a pass over a small clip, rasterized by ntk, can measure the
  harness and not the component: `<Flow>`'s folded edge, a line that
  doubles back on itself, came out 15 levels apart in one column between
  the two — pixman leaves one of its 17 sample columns there uncovered,
  and the harness server covers it — and 15 by both routes on Xvfb, which
  is pixman. Such a test pins ntk's
  route, which still catches what it was written for (`test/flow.test.ts`):

  ```ts
  result.app.options.rasterPolicy = { maxArea: Infinity, maxBytes: Infinity };
  ```

And two that come from subclassing `Node` and augmenting JSX:

- **Underscore-prefixed member names belong to core.** The base `Node`
  assigns own properties like `_theme` in its constructor, and an own
  property silently shadows a subclass's prototype method of the same name
  — `this._theme()` then throws "not a function" at the first paint, far
  from the declaration. Before adding a private `_name` to a node subclass,
  grep react-x11's `nodes.js` for it (`src/charts/node.ts` renamed its
  helper to `_themeRecord` for exactly this).
- **A JSX augmentation's props must be structural.** `npm run typecheck`
  compiles `src/` and, through `package.test.ts`'s self-import, `dist/` in
  one program — so the element augmentation exists twice and TypeScript
  requires the two declarations to be _identical_. Interfaces unify;
  a class with private members is nominal and does not, and the error
  (TS2717, pointing at `dist/`) says nothing about why. That is why
  `ChartSourceData` names the structural `ChartDataLike` rather than the
  `ChartData` class — which is also what lets an app bring its own store.
