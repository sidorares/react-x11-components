# @react-x11/components

The reference for the components this package ships. The
[README](https://github.com/sidorares/react-x11-components/blob/master/README.md)
is the tour — what the package is for, and why a given component is here
rather than in [react-x11](https://github.com/sidorares/react-x11) core. These
pages are the details: props, handles, events, and the decisions behind them.

Every page is one directory under `src/`, and that is not a coincidence —
`test/docs.test.ts` fails if a component has no page or a page has no
component.

## Optional features

- [Optional features and the packages behind them](optional-features.md) — how
  to try WebGPU, WebNN, WebGL, WebRTC, WebTransport, HTTP/2, JPEG XL, `<Pdf>`,
  Mermaid and the rest that stand on a package of their own: what to install,
  what it costs, a program to run, and what happens without it.

## Components

| Page                                                   | Import                                   | What it is                                                                        |
| ------------------------------------------------------ | ---------------------------------------- | --------------------------------------------------------------------------------- |
| [Calendar / DatePicker](components/calendar.md)        | `@react-x11/components/calendar`         | A month grid: one date or a range, any day blockable.                             |
| [Charts](components/charts.md)                         | `@react-x11/components/charts`           | Cartesian charts; a million points is a normal input.                             |
| [ColorPicker / ColorField](components/color-picker.md) | `@react-x11/components/color-picker`     | A colour input: field, hue, alpha, swatches, eyedropper.                          |
| [Code](components/code.md)                             | `@react-x11/components/code`             | A static code block: highlighted, selectable.                                     |
| [CodeEditor](components/code-editor.md)                | `@react-x11/components/code-editor`      | Multiline code editing: highlighting, completion.                                 |
| [Flow](components/flow.md)                             | `@react-x11/components/flow`             | A directed-graph editor: nodes, edges, pan and zoom.                              |
| [Formula](components/formula.md)                       | `@react-x11/components/formula`          | TeX mathematics: KaTeX layout, native ink, selectable.                            |
| [Html](components/html.md)                             | `@react-x11/components/html`             | A static HTML + CSS document, selectable, with seams.                             |
| [Map3D](components/map3d.md)                           | `@react-x11/components/map3d`            | Google's Photorealistic 3D Tiles (or any 3D Tiles tileset) under an orbit camera. |
| [Map](components/maps.md)                              | `@react-x11/components/maps`             | A 2D vector-tile map: pan, zoom, markers, overlays.                               |
| [Markdown](components/markdown.md)                     | `@react-x11/components/markdown`         | Streaming-friendly GFM with cross-block selection.                                |
| [MediaPlayer](components/media-player.md)              | `@react-x11/components/media-player`     | mpv or VLC embedded, or ffmpeg into a `<video>`; transport.                       |
| [Mermaid](components/mermaid.md)                       | `@react-x11/components/mermaid`          | Mermaid diagrams: ondine's layout, native ink, selectable.                        |
| [Pdf](components/pdf.md)                               | `@react-x11/components/pdf`              | A PDF, drawn: PDFium on a thread, zoom, selection, links.                         |
| [QML](components/qml.md)                               | `@react-x11/components/qml`              | Qt's QML language as an authoring layer. No Qt.                                   |
| [ReorderList](components/reorder.md)                   | `@react-x11/components/reorder`          | A drag-and-drop list, over core's own drag and drop.                              |
| [RichTextEditor](components/rich-text-editor.md)       | `@react-x11/components/rich-text-editor` | WYSIWYG editing over ProseMirror; markdown in and out.                            |
| [Table](components/table.md)                           | `@react-x11/components/table`            | A data table: sortable, virtualized, any row height.                              |
| [Tabs](components/tabs.md)                             | `@react-x11/components/tabs`             | One visible panel at a time, five strip styles.                                   |
| [Terminal](components/terminal.md)                     | `@react-x11/components/terminal`         | A real terminal: an embedded emulator, or its own.                                |
| [TerminalOutput](components/terminal-output.md)        | `@react-x11/components/terminal-output`  | A captured session, rendered. `<Terminal>`'s static sibling.                      |
| [Three](components/three.md)                           | `@react-x11/components/three`            | A three-fiber-shaped 3D scene over either GL backend.                             |
| [Timeline](components/timeline.md)                     | `@react-x11/components/timeline`         | A run of events: a mark per step, a line between.                                 |
| [TrayHost](components/tray-host.md)                    | `@react-x11/components/tray-host`        | The system tray: applications dock their icons in.                                |
| [Tree](components/tree.md)                             | `@react-x11/components/tree`             | A disclosure tree: seams throughout, and virtualized.                             |

## Shared modules

These are not components — they register nothing, render nothing at import
time, and exist because more than one component needs them. They have their
own subpaths because an app building a surface of its own needs the same
parts.

| Page                                         | Import                                | What it is                                         |
| -------------------------------------------- | ------------------------------------- | -------------------------------------------------- |
| [ansi](components/ansi.md)                   | `@react-x11/components/ansi`          | A captured terminal session, as a document.        |
| [richtext](components/richtext.md)           | `@react-x11/components/richtext`      | The styled-text element a document selects across. |
| [codeblock](components/codeblock.md)         | `@react-x11/components/codeblock`     | The look of a block of code.                       |
| [code-language](components/code-language.md) | `@react-x11/components/code-language` | The tokenizer seam, the languages, the palettes.   |
| [embed](components/embed.md)                 | `@react-x11/components/embed`         | The spawn, watch and hand-back lifecycle.          |

## Design documents

- [Waiting on upstream](upstream-waits.md) — workarounds and known
  limitations that wait for a release of an external runtime or library
  (Bun, Node, css-select, werift, typescript-eslint): what to check and what
  to change once each ships.
- [Office documents](prd-office-documents.md) — design: where `<Pdf>` left
  docx, pptx and xlsx, which parser each should stand on and what was measured
  of the alternatives, why reading comes before writing, and the order of work
  to pick up from.
- [A page's canvas on the native context](prd-native-canvas.md) —
  experimental, off by default: `<Html scripts>` 2d canvases replayed on
  CoreGraphics instead of the realm's JS rasterizer, what it keeps and
  where a canvas goes back to the realm, and what it measured on wland.
- [HTML drawn into a canvas](prd-html-in-canvas.md) — design:
  `drawElementImage` as Chrome shipped it, everything a page could read back
  that it may not and how the host keeps it out, how a snapshot answers at once
  on each backend, and which phases to build.
- [SVG filters on the GPU](prd-svg-filters-gpu.md) — design: what the
  JavaScript path still costs on FreeHand and nnnoise, a context verb that runs
  a compiled filter graph and draws it, the graph as data, Metal, Direct2D and
  GLES per bridge, how it is held to the JavaScript reference, and the phases.
- [A page's canvas on the GPU](prd-native-canvas-gpu.md) — what is left
  after the native context: a canvas shown on a layer with no copy, and why
  Skia over Metal and a shared readback were measured and not built.
- [A worker its page no longer reaches](prd-worker-lifetime.md) — design:
  why a page's unreferenced workers cost gigabytes here, what HTML allows and
  Chrome and Firefox do, and how the facade, the thread and the page process
  would end a worker nothing can reach.
- [A pure-JS VT backend for `<Terminal>`](prd-vt-terminal.md) — the design
  behind `backend="vt"`.
- [Composable, cost-bounded charts](prd-charts.md) — the decimation
  pyramid, the command-stream/pixel crossover, and the tooltip-popup
  policy behind `/charts`.
- [Rendering a captured session](prd-terminal-output.md) — why a log is a
  document rather than a grid, and what `/ansi` and `<TerminalOutput>` can
  and cannot represent.
- [The data table](prd-table.md) — implemented: the prior-art survey, the
  successor contract with core's `<Table>`, and the variable-height
  virtualization it shares with the tree.
- [An HTML control worth having](prd-html.md) — the pipeline behind
  `<Html>`, why the element draws a document rather than composing one, the
  resource and script seams, the isolated-process mode, and the audit of
  exposing the seams as a Chrome DevTools Protocol surface.
- [Laying out only what can be seen](prd-visible-layout.md) — design: where
  a dragged width's layout of a document runs past the viewport today — the
  builds that throw away every kept size, scroll containers, grids, flex
  columns and an escaping fixed box — measured on seventeen pages, and the
  order of work that removes each.
- [Building only what changed](prd-subtree-build.md) — design: where a
  build that keeps every style spends its time on thirteen scripted
  loads — a third making boxes, two thirds laying all of them out again —
  and the two phases that make a change cost what it changed: a changed
  subtree built into the kept tree, then a layout that leaves alone what
  did not move.
- [Breaking a grid's row an item at a time](prd-html-grid-rows.md) — tried
  and taken out: what a browser does in columns, the three regressions the
  attempt brought and what its checks had no case of, and what the next one
  has to hold.
- [`<Html>` animations off the JavaScript clock](prd-html-animations.md) —
  investigation: what Core Animation, react-x11's two presenters and the
  X11 and Wayland backends can run of a CSS animation, which animations
  are eligible, how an animated transform stops re-rasterizing its subtree
  (a retained sprite, a translate fast path, and where an offscreen GL
  renderer does and does not help), and the sprite seam to file in core.
- [Popups](prd-popups.md) — implemented: why a window with an opener runs in
  its opener's process, what a window reference answers across origins,
  `noopener` and names, blocking, and what is left out.
- [Cross-origin isolation](prd-cross-origin-isolation.md) — partly
  implemented: when `crossOriginIsolated` and shared memory across threads
  can be true, a host's grant that turns them on (the conformance runner's
  alone), what a tab's process holds that rules it out in the example
  browser, and the order of the work left.
- [Scripts in the browser example](prd-html-scripts.md) — investigation:
  a page's JavaScript in a hardened `node:vm` context in the tab's pane,
  with a DOM facade bridged by id to `<Html>`'s own tree. It covers what
  Node 26 and Bun 1.4 give a sandbox (ShadowRealm, workers, the permission
  model), the escapes a DOM binding opens and how each is closed, the
  seams `<Html>` would grow while still running nothing, and what core
  would be asked for.
- [The Web Cryptography API in `<Html scripts>`](prd-webcrypto.md) — design:
  where a key is, so that it can cross a thread and reach a disk unread.
- [WebRTC in `<Html scripts>`](prd-webrtc.md) — design: what Interop
  2026's 91 WebRTC tests need, in three tiers; werift's peer connection
  and libav.js's VP8, VP9 and Opus as optional peers behind a seam that
  connects nothing by default, with the spikes' timings; why native
  libwebrtc is not the plan; and the work split into five loops.
- [H.264, H.265 and AV1 through the platform's codecs](prd-platform-codecs.md)
  — design: the codecs WPT asks for and what each test needs, a codec
  provider per rung (VideoToolbox, Media Foundation, Cisco's OpenH264,
  libav.js), RFC 6184's negotiation and level fitting, and the issues to
  file upstream.
- [WebGPU in `<Html scripts>`](prd-webgpu.md) — investigation: what each
  backend has to stand WebGPU on (no core GL has compute), Dawn's `webgpu`
  and the wgpu packages as engines and what they cost, the WGSL compilers on
  npm and why none is needed, and a seam whose type is the standard `GPU`.
- [Plugins for the example browser](prd-browser-plugins.md) —
  investigation: why Chrome extensions do not run unchanged here, layer by
  layer, and the three parts of them that could. Then a plugin system in
  two halves for network and in-document blocking, automation, MCP and
  base styles, the six seams `<Html>` would grow for it, and the phases.
- [Chrome extensions in the example browser](prd-chrome-extensions.md) —
  draft design: MV3 extensions run unpacked and unmodified; a broker in the
  browser process, a process per extension, content scripts as extra engines
  over a document's one host and what such a world costs, the
  `chrome-extension:` origin, the seams, the phases and the trust it asks.
- [A browser profile](prd-browser-profile.md) — implemented: Chrome's
  profile formats part by part and why this is not one of them; cookies
  after RFC 6265bis, `localStorage`, `sessionStorage` and IndexedDB in one
  SQLite database every tab's process shares, and the tabs back after a
  restart.
- [Remote debugging the example browser](browser-remote-debugging.md) —
  implemented: the Chrome DevTools Protocol's part a test needs — targets,
  script, input, screenshots, emulated media, network interception — split
  between the browser's endpoint and each tab's agent, and the three seams
  `<Html>` grew for it.
- [Developer tools for the example browser](prd-browser-devtools.md) —
  Elements, Console, Network and Storage panels docked beside a tab's
  page: why they live in the page's process, the seams they read `<Html>`
  and its network through, what building them found, and what comes
  next.
- [`filter` in `<Html>`](prd-filter.md) — the colour functions run over a
  group read back, why what lags is the content and never the filter, and
  the `ctx.filter` seam core would need per backend — macOS, Wayland,
  Windows, and why X11 can blur synchronously but not run a matrix.
- [Audio](prd-audio.md) — design: the web's sound APIs against what
  react-x11 and `<Html>` have, the two doors video already has (the
  platform's player for a URL, a sink for samples), the ladder per
  platform, why the platform rungs are core's and windowkit's while
  decoders and Web Audio are this package's, and the first step: a page's
  `<audio>` heard on macOS.
- [`<Html>` against the CSS 2.1 test suite](html-conformance.md) — the
  web-platform-tests reftests run through `<Html>` on X11 and Cocoa: what it
  supports, the hangs and crashes the suite found, what was fixed, and what
  a toolkit's static HTML widget should support next.
- [`<Html scripts>` against Interop 2026](interop-2026.md) — the twenty
  focus areas run through `<Html>` with its scripts on, against WPT's own
  server: the score as wpt.fyi works it out, what moved it, and what each
  area still needs.
- [MDX in `<Markdown>`](prd-mdx.md) — block position and expressions
  shipped: the two gates (`components` decides what a document may _reach_,
  `scope` whether it may _compute_), why neither evaluates anything a
  document that never passed the prop could not already do, and the inline
  half that is still open on a `<richtext>` run able to reserve advance
  width for an embedded element.
- [Maps](prd-maps.md) — the format and provider survey (who serves vector
  tiles and who does not), the three-cache rendering architecture, and the
  profile that produced it on both the X11 and the Cocoa backends.
- [Maps on the GPU](prd-maps-gl.md) — the renderer `<Map>` chooses by
  default wherever there is direct GL: every frame drawn from vector tiles
  through `<glarea>` with no bitmap cache, and the retained renderer as its
  fallback. The record-stream bucket format, stencil fans instead of
  triangulation, instanced capsule lines, the measurements against the
  retained renderer on both backends, and the soak `'auto'` became the
  default on.
- [Adaptive frame pacing](prd-frame-pacing.md) — landed upstream: why a
  pty-fed element must not paint at the display's rate on the Cocoa backend,
  the `frameRate` vocabulary react-x11 2.9.0 took into core as the _window's_
  policy rather than an element prop, and the `opaqueRect()` and `copy`
  seams the same release opened and the vt terminal adopted.
- [A colour picker](prd-color-picker.md) — implemented: why the panel belongs
  here and the screen sampler does not, the CSS-colour value model against
  what this renderer can actually parse, and the server-side gradients the
  panes are made of.
- [A drag-and-drop list](prd-reorder.md) — implemented: the survey of
  dnd-kit, hello-pangea/dnd, pragmatic-drag-and-drop, React Aria and
  Framer's `Reorder` against the components here, why the engine is core's
  and this is the sortable layer, the closest-edge model, and why the
  indicator rather than the slide.
- [The user's calendar on macOS](prd-desktop-calendar.md) — **implemented**
  (react-x11 2.9.1, sidorares/react-x11#508; the deletion here): the
  survey of every way to reach the user's calendar on a Mac and on Linux,
  why the desktop-calendar hook moves to react-x11 as a ladder beside
  notifications and permissions, the EventKit rung through the bridge and
  the one through `osascript` that needs no bridge, and the three
  `@windowkit/appkit` tickets that unblock the rest.
- [A rich text editor](prd-rich-text-editor.md) — implemented: the survey of
  ProseMirror, TipTap, Lexical, Slate, Quill, CKEditor and the native text
  systems, why the model is ProseMirror's and the view is this package's, the
  ladder of props from `defaultValue` to an app-owned `EditorState`, and the
  ledger of which parts of `EditorView` a plugin can count on.
- [Flow on the GPU](prd-flow-gl.md) — `renderer="gl"`: what a graph frame
  costs on the GPU against the 2D pane, measured rather than assumed, the
  ceiling that was the real bug (react-x11#631), and the two places where a
  graph is _not_ a map — a node body that is somebody else's React subtree,
  and labels whose size follows the zoom continuously.
- [Making `<Html>` much faster on Speedometer](design-html-performance.md) —
  design, nothing built: where Speedometer 3.1's time goes against Chrome, how
  far each kind of work could take the score, eight changes of shape with the
  cheapest spike that would prove or kill each, and what was tried and did not
  pay.
- [The September 2026 performance sweep](perf-sweep-2026-09.md) — one long
  round across this package, react-x11, ntk and node-x11: the probes in
  `scripts/bench/sweep/`, the ways a benchmark lies, every fix with its
  before and after, what was tried and did not work, and what is still open.
  Start the next round from here.

## Conventions these pages follow

- **Props tables list what the component reads**, with the default in the
  description rather than a column of its own — most defaults are a sentence,
  not a value.
- **Styling is `style`, always.** No component invents a `className` or a
  `width` prop; the root box takes react-x11's `style`, and that is where
  width, padding and `flexGrow` go.
- **`data-testname` is on every component** that renders a host element, for
  `react-x11/test`'s queries.
- **Nothing here is a hard dependency.** Where a component needs a program or
  a native module, "it is not installed" is an ordinary state with a
  `fallback` and a `status`, never a throw.
- **A page says so when it is not backend-neutral.** react-x11 has four
  backends — X11, Cocoa on macOS, Windows, and native Wayland — and most of
  what is here draws through contracts all four answer. Where a component
  needs something only some of them have — XEmbed for `<Terminal>`'s
  embedded emulators, `<MediaPlayer>`'s mpv and VLC, and `<TrayHost>`, which
  only X11 has; direct GL, which X11 has only when the app asks for it; the
  PRIMARY selection, which macOS and Windows lack — its page names the
  backends rather than leaving the reader to find out on another one.
