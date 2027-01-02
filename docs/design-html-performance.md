# Making `<Html>` much faster on Speedometer 3.1: architecture changes

> Written 2026-12-30, to be explored later. Nothing here is built. The
> numbers are from `<Html>` in the example browser on react-x11's macOS
> backend, master at 34632a603, Speedometer 3.1 on a Mac. The code references
> were checked against master at c713d4407, and react-x11 against its master
> at 3.20.1.

[Speedometer 3.1 against Chrome](perf-speedometer-2026-12.md) is the earlier
round of this work. This page is about the changes of shape that a small fix
cannot make, and it says how far each could go before anyone builds it. Four
small fixes found in the same round are not repeated here: what a checkbox
tick reaches, a background image changed in place, an image's arrival
repainting only its own boxes, and a script's tick told with the task's other
changes. Together, as a prototype, they raised full runs by some 6–7%.

## Where we are

| runtime                | score | script, per iteration | the frame after it |
| ---------------------- | ----: | --------------------: | -----------------: |
| Chrome 159             |    44 |                368 ms |             165 ms |
| Node 24, 10 iterations |   2.9 |              4,881 ms |           3,329 ms |
| Bun 1.5, 5 iterations  |   3.9 |              3,400 ms |           2,800 ms |

The worst suites against Chrome are the TodoMVCs on the 6,000-element
"complex DOM" (up to 37×), WebComponents (30×), Perf-Dashboard (26×) and the
two NewsSites (20–24×). The best are React-Stockcharts (5×) and Redux (6×).

**The score is a geometric mean over the 20 suites** of each suite's time, so
a suite made twice as fast is worth about 3.5%, and 10% off every suite's time
is worth about 11%. A change that helps one slow suite a lot is worth
little. A change that helps every suite a little is worth a lot.

Where the measured time goes, from one CPU profile of all suites (3
iterations, the first left out):

| category                  | share |
| ------------------------- | ----: |
| DOM op host work          | 21.5% |
| layout                    | 15.4% |
| style computation         | 14.3% |
| paint                     |  8.5% |
| the page's own JavaScript |  6.5% |
| box build                 |  4.8% |
| GC                        |  4.3% |
| HTML parse                |  4.0% |
| everything else           | 20.7% |

## How far each kind of work could take the score

For each bucket of work the **ceiling** is what the score would rise by if
that cost vanished and nothing took its place: the geometric mean, over the
suites, of 1 / (1 − the bucket's share of that suite's measured windows).
It is not an expected gain. It says which proposals cannot matter. The buckets
overlap, so the ceilings do not add.

| bucket                                           | share | ceiling | if halved | where it is heaviest                                  |
| ------------------------------------------------ | ----: | ------: | --------: | ----------------------------------------------------- |
| all style work (compute, change scope, matching) | 20.6% |    +26% |      +11% | WebComponents 47%, Vue 41%, NewsSite 36%              |
| layout                                           | 15.1% |    +17% |       +7% | TipTap 65%, Perf-Dashboard 27%, NewsSite 23%          |
| paint                                            |  9.4% |    +16% |       +7% | Observable Plot 43%, Stockcharts 26%, complex DOM 23% |
| box builds of subtrees (their styling included)  | 10.0% |    +11% |       +5% | Vue 32%, NewsSite 25%                                 |
| native raster under paint, and canvas replay     |  7.8% |    +11% |       +5% | Chart.js 40%                                          |
| work done inside a write or an op flush          |  7.2% |     +7% |       +3% | WebComponents 18%, jQuery 16%, React complex DOM 14%  |
| CoreText layout calls                            |  5.2% |     +6% |       +3% | TipTap 45%                                            |
| `applyDeclaration`                               |  4.8% |     +6% |       +3% | Vue 23%, WebComponents 13%                            |
| seeds styled to see whether they moved           |  6.2% |     +5% |       +3% | NewsSite 17%                                          |
| React commit and the frame after it, in `async`  |  2.9% |     +4% |       +2% | complex DOM TodoMVCs 11–14%                           |
| whole-document box builds                        |  3.7% |     +4% |       +2% | WebComponents 28%, Perf-Dashboard 14%                 |
| layouts forced by `getComputedStyle`             |  3.4% |     +3% |       +1% | TipTap 35%                                            |
| reporting focus stops                            |  2.0% |     +3% |       +1% | React complex DOM 9%                                  |

Two combined ceilings put it in proportion. If style, box building, layout and
ink were all free, the score would rise 72% (+25% if halved). With paint and
canvas replay free too, 124% (+37% if halved). **Nothing here reaches
Chrome, and all of it together does not reach half of Chrome.** The rest of
the time is DOM work outside rendering, the page's own script, GC and the
runtime. My estimate for every proposal below, taken together, is 1.2–1.5×:
3.5 to 4.4 on Node. That is a judgment from the ceilings, not a measurement.

## Not architecture, but bigger than any item: the runtime

Bun 1.5 scores 3.9 where Node 24 scores 2.9, and it is faster in the sync
half of every one of the 20 suites (by 10–40%). The example browser runs
under either. That is +34% for no work in `<Html>`, and more than any single
proposal here is likely to give.

What makes Node slower is not known: there is only a Node profile. **Spike:**
take the same profile under Bun (`bun --cpu-prof`) and compare category by
category. If one kind of work dominates the difference (crossing into a `vm`
context, async hooks, WebAssembly), that is a lever on Node too. Kill it if
the difference is spread evenly, which would make it the engine's JIT.

## Proposals

Ordered by my judgment of gain against cost. The table at the end puts them
side by side.

### 1. Each read asks for the level it needs, and a write only records

**Problem.** A change to the DOM tree is already deferred: attributes, text
and nodes are told to the view once a task (`DomHost.settled`, `flush`). Two
things break the rule.

- **Control state is told at once.** The `setValue` op goes through
  `HtmlHandle.setControlValue` to the widgets' `touch`, which calls
  `HtmlViewNode.touchDocument`: change scoping, a restyle in place and
  `_reportStops`, for every write. TodoMVC writes its field for every item.
  Value and checkedness writes are 5% of the measured time (ceiling +6%), a
  fifth of WebComponents; the checkbox tick is one the prototype moves to
  `_tell`.
- **A read that needs no layout makes one.** The `computed` op goes to
  `styleWhileOwed`, then `computedStyle(…, waits)`, then `_prepare`, which is
  a style, box **and layout** update. The layout done under a
  `getComputedStyle` is 3.4% of the time (ceiling +3%), 35% of TipTap.

`focus` also flushes before it does anything (`this.flush()` in its op), so
jQuery's render-then-focus loop of 100 items tells the view 100 times where
one telling at the end of the task would do.

**Change.** One account of what is owed, in levels: records told, style,
boxes, layout, paint. A write adds records. A read names the level it needs:
`getBoundingClientRect` and `offsetTop` need layout, a computed read of a
property no box decides needs style, `focus()` needs the style of the
element's chain. Focus stops and control rects are reported at the frame, not
after each restyle.

Much of the machinery is there. `_prepareBoxes` stops short of layout and is
already used for focus and selection. The facade can already ask a computed
style twice, the second time only for a property a box decides
(`comesFromBox`, the `~` mark).

**Touches.** This package: `scripts/host.ts` ops, `node.ts`, `widgets.ts`.

**Gain.** Ceiling about +10%. I expect +4–7%. **Confidence: medium.** A layout
under a computed read is wasted only where a write comes before the next layout
read. Where none does, the later read would have done the same layout, so the
saving there may be much smaller than its share.

**Risks.** A missed flush is a stale answer, which no test notices unless it
reads in that order. Widgets read the form state they were told about, events
(`toggle`, `input`) must still be told synchronously, and `_reportStops` feeds
core's Tab order. One trap to know: `layoutOwed()` counts only text and faces
waiting to be set, not a layout `_prepareBoxes` left owed, so a
`styleWhileOwed` that uses it has to widen `layoutOwed()` or the facade takes a
box-derived value as fresh.

**Cheapest spike**, two independent ones, each a few lines:

1. `styleWhileOwed` through `_prepareBoxes` (with `layoutOwed()` widened).
   Measure TipTap and NewsSite-Nuxt.
2. `setValue` told through `_tell`, as the prototype of checkbox ticks does.
   Measure WebComponents and jQuery.

Kill if neither moves its suites by more than the 10% noise of a run.

**Depends on** nothing. It is the first step of proposal 8.

### 2. No second frame after a step

**Problem.** In 42 of the 116 `async` windows of the profile, React commits
after the first painted frame and a second frame is flushed, all before
Speedometer's 0 ms timer runs. In the complex-DOM TodoMVCs it is 13–23% of
`async` time, and the second paint costs about what the first did (12 ms
against 13 in one window). It adds up to 2.9% of measured time.

Two causes are visible:

- `HtmlDocument` (`index.ts`) keeps the controls and the focus stops in its
  own state, so a change to either renders the whole component: every hook,
  every widget.
- `_reportStops` runs after every restyle in place and every layout, and walks
  every focusable area (`focusCandidates`): 2% of measured time, 9% of
  React's complex DOM. What it reports is the list of every stop, so an item
  added to or taken from a list sets the component's state, though only a few
  stops are mounted.

**What the second frame repaints for is not known.** It is not React's own
time, which is small (the reconciler is 1.8%).

**Change.** Find the damage and stop it; a prop rebuilt at each render has
repainted the whole document before (#1976, the drag props). Give stops and
widgets components of their own, with their own state, so a change to them
does not render `HtmlDocument`. Report stops once a frame at most, since Tab
already asks `stopsNow` for the order as it stands.

**Touches.** This package. Core only if the damage turns out to be a rule of
core's.

**Gain.** Ceiling +4% for the second frame, +3% for reporting stops; they
overlap. I expect +3–5%, mostly in seven suites. **Confidence: medium.**

**Risks.** Widgets and stops are rendered merged in Tab's order
(`tabOrder`), and core's own Tab cycle goes by tree order; splitting the
components must keep that order.

**Cheapest spike.** Run one complex-DOM suite inline (`BROWSER_INLINE=1`,
since a pane's environment drops core's switches) with
`REACT_X11_DEBUG_PAINT=full`, which warns with the reason and stack of a
full-window repaint; if the damage is smaller than that, log the damage rects
in a scratch build. Then freeze `setStops` and `setControls` after the first
render and measure `async`. Kill if `async` does not move.

**Depends on** nothing. Do it before proposal 6.

### 3. Shape a paragraph once, break it many times

**Problem.** TipTap is 65% layout, mostly CoreText. Core already keeps a
typesetter per paragraph text (`_keptTypesetter` in its `cocoa/fonts.js`), so
the same text at another width is not shaped again. But `<Html>` breaks some
paragraphs a line at a time, and each call hands the engine **a different
string**: a start of the rest (`lineOfStart`), or a probe (`breakSpacesEnd`,
for ProseMirror's `break-spaces`). Each misses the kept typesetter and is
shaped from scratch. Under TipTap the calls into `fonts.layout` come from
`lineOfStart`, `layoutBreakSpaces` and `fragmentLayout`.

**Change.** An engine call that makes one line of a kept paragraph from an
offset at a width, with the caller's break opportunities. CoreText has the
first half (`CTTypesetterSuggestLineBreak` from any start). The second is what
`break-spaces`, dictionary scripts and our own break paths need. ntk has a
narrower form of the first (`_firstLines`).

**Touches.** react-x11 (the Cocoa font manager), `@windowkit/appkit` (a bridge
verb), then `<Html>`'s inline layout. ntk only for X11 and Wayland parity,
which this score does not need.

**Gain.** Ceiling +6% (all of CoreText). I expect +2–3.5%, TipTap 1.5–2×,
some CodeMirror. **Confidence: medium.** Three repositories.

**Risks.** The line-at-a-time loop would depend on a verb ntk lacks, so two
paths to keep agreeing. Fallback faces change line metrics (our own break
paths already give up on them). Bidi levels are per paragraph, not per line.

**Cheapest spike.** A probe test that counts the characters handed to
`fonts.layout` during a TipTap load and step against the characters in the
document. On 13 December it was 2.9 million against some 300,000, before
`lineOfStart`. If the ratio is now under 2, stop.

**Depends on** nothing.

### 4. Keep the boxes: patch what changed rather than rebuild it

**Problem.** A change builds whole subtrees' boxes again
(`buildSubtrees`). They are new objects, so what was learnt about the old
ones (intrinsic sizes, line layouts, what a block was laid out from, ink
records) is lost, and the layout walks the document to keep what it can
(`reuseLaid`). Subtree builds are 10% of measured time (ceiling +11%), and
whole-document builds another 3.7% (+4%). The two heaviest cases are of
different kinds:

- **A shadow tree's change is built with its host** (`inLightTree`), and
  WebComponents' whole app is inside `<todo-app>`'s shadow tree, which is
  likely why 28% of that suite is whole-document builds.
- Perf-Dashboard builds the whole document under forced reads (14% of the
  suite). Why is not known.

Phase 4 of [Building only what changed](prd-subtree-build.md) is the
incremental side of this. Step 4 is built (NewsSite-Next 10% faster, Nuxt
5%). Step 2 (damage from what the layout touched) and step 5 (lazy offsets)
are not, and steps 3 to 5 were sized at some 2% of the score on 13 December,
so finishing them is not the lever. The ink walk is 2.4% of the time, most of
it after layouts of boxes out of the flow (`computePaintBounds` in
`layoutApart`); that is step 3's.

**Change.** Keep a box where its element's box survives and patch its style,
and make or drop boxes only where `display` or the tree changed, which is what
browsers reattach. Build subtrees inside a shadow tree. Keep line layouts by
content (the text, its runs and the width), so a rebuilt paragraph that says
what it said is not laid out again.

**Touches.** This package: `layout/boxes.ts`, `layout/block.ts`, `node.ts`.

**Gain.** Ceiling +15% or so. I expect +5–10% if NewsSite, Vue and
WebComponents each come out 1.2–1.5×. **Confidence: low.**

**Risks.** The largest on this page. Every invalidation rule written around
"a build makes a box new" is up for change (`forgetSizes`, the kept
surfaces, the ink records, the lists `BoxTree` keeps). The guard is
`test/html/subtree-build.test.ts`, which holds a subtree build to a whole one.

**Cheapest spike.** Two probes, no product code:

1. After a subtree build in a test, compare the boxes it made with the boxes it
   replaced: how many say the same kind, style, text and geometry? That is
   the ceiling on patching.
2. Log why each build in WebComponents and Perf-Dashboard was a whole one. A
   refusal in `_subtreeRoots` may be a narrow thing, not an architecture.

**Depends on** proposal 8 for change hints, if it is done fully.

### 5. Raster off the page's thread

**Problem.** Paint is 9.4% of measured time. 59% of it is core's drawing calls
into CoreGraphics on the JavaScript thread (some 5.6% of everything), and the
page's `<canvas>` replay (`drawList`) is another 2.9%, 38% of Chart.js. Chrome
records on its main thread and rasterizes elsewhere, and none of that is in its
`async`. Ceiling for all raster work: +11%.

**Change.** Core records a window's paint as a display list and replays it on
a native thread into the pane's surface ring. Core already replays a canvas's
draws as one list in the bridge (`ctxDrawList`). The page thread waits only
for a raster still in flight. For canvas alone,
[a page's canvas on the GPU](prd-native-canvas-gpu.md) is the other road.

**Touches.** react-x11 and `@windowkit/appkit`.

**Gain.** I expect +3–8%, if the page thread never waits. **Confidence: low.**
**Cost: very high**: threading in the bridge, and everything that reads pixels
back (filters, backdrops, `getImageData`) needs a sync point.

**Cheapest spike.** A null rasterizer: stub core's context verbs that draw,
keeping the ones that measure, and run the benchmark. That bounds the whole
gain of any raster change. Kill if it is under +5%.

**Depends on** proposal 2, so there is less to rasterize.

A small thing beside it, found on the way: a pane copies the whole previous
frame into the buffer it draws next (`_takeBack` in core's `panewindow.js`),
where a window copies only what it owes. 0.7% of the time.

### 6. The page's frame in HTML's order

**Problem.** The page's rendering update is a timer of its own:
`wantFrame` in the facade arms `setTimer(runFrame, 16)`. It is not tied to
core's frame, which paints what the callbacks changed some time later. In
HTML, `requestAnimationFrame` callbacks, style, layout and paint are one
step, and a 0 ms timer set in a callback runs after it, before the next
vsync. Here the timer waits for whatever frames follow, the second frame of
proposal 2 among them. Core also times the next frame from the last one's
start, so after a frame that ran longer than the display's period the next is
due at once.

**Change.** Run the page's rendering update from core's frame, before the
window's flush (a new seam in core), and keep a follow-on frame to the next
display slot, after the timers that are due.

**Touches.** react-x11 and `<Html scripts>`.

**Gain.** It moves work out of the measured window rather than removing it,
so its ceiling is proposal 2's +4%, and beyond proposal 2 I expect 0–2%.
The better reason is latency and determinism. **Confidence: low.**

**Risks.** Animation frames at the display's rate rather than 16 ms, views no
window draws, a frame held by pictures (`_pictureTasks`), tests with held
clocks. Do not take this to move work into unmeasured time without also doing
proposal 2: the CPU is spent all the same.

**Cheapest spike.** In a scratch build, run `runFrame` from the window's
`requestAnimationFrame`, and log the order of frame, commit, frame and timer
for one complex-DOM step.

**Depends on** proposal 2.

### 7. Declarations compiled with their sheets

**Problem.** Each element re-reads each declaration's strings:
`applyDeclaration(style, parent, prop, value)` lowercases the property, looks
up aliases and logical properties and parses the value, for every element the
rule reaches and every time it is styled. It is 4.8% of measured time
(ceiling +6%), 23% of Vue. Chrome parses a declaration once, with its sheet.

**Change.** Compile each declaration once per sheet into an applier for what
does not depend on the element, keeping the path as now for what does (`em`,
`var()`, percentages, `currentColor`, `attr()`). `Declaration` already carries
precomputed fields for animations (`computed`).

**Touches.** This package: `css/parse.ts`, `css/style.ts`, `css/cascade.ts`.

**Gain.** I expect +1–3%. **Confidence: low.** How much of the function is
parsing rather than writing fields is not measured. Under it, the profile
shows `applyLogical`, `backgroundImageOf`, `inheritOne`, `parseTransform` and
`takesSize`.

**Risks.** A 16,000-line file with some 400 cases, and every one of them has
to read the same compiled as not.

**Cheapest spike.** A microbenchmark: the declarations one NewsSite element
matches, applied as now against a hand-written compiled list for the twenty
commonest properties. Kill if it is under 2×.

**Depends on** nothing.

### 8. A style pass of its own

**Problem.** Style is computed inside the box build (`_elementBody` to
`_styleToShare`). So which elements' styles changed needs a separate pass
(`_seedsThatMoved`, which styles each seed with `styleFor`, then the build
styles it again), and a paint-only change needs another path again
(`_restyleInPlace`, `hoverChange`). The seed pass is 6% of measured time
(ceiling +5%, 17% of NewsSite).

**Change.** The browser's shape: a style pass over elements first, with dirty
bits from `_changeScope`, giving each element a change hint (nothing, repaint,
relayout, new box) that both the in-place path and the build read. A computed
read stops at style.

**Touches.** This package.

**Gain.** Little by itself, at most +3%. Its value is that proposals 1 and 4
can be done whole. **Confidence: low. Cost: high.** Handing the seed pass's
style to the build has been tried and did not pay (below), since only about
half the seeds are reused.

**Cheapest spike.** A probe over one NewsSite toggle: styles computed by both
passes against distinct elements, and elements whose boxes needed no new
build.

**Depends on** proposal 1.

## Not proposed: native code or WebAssembly

Selector matching is small (css-select and our query walks are 3% of the
time), so a WebAssembly matcher would be worth a percent or two. Layout is
15%, of which wrapped flex is already Yoga's in WebAssembly, and a native
layout engine would need the DOM and every computed style mirrored into linear memory, with a
crossing for each change. Text shaping is native already. Only replacing the
whole pipeline (a Rust style and layout engine over its own tree) could move
an order of magnitude, and that is a different `<Html>`, with its own
behaviour to re-earn against Chrome.

## Smaller things found on the way

These are not architecture, but worth picking up:

- `transition()` is 2% of measured time, 8–9% of NewsSite: with `transition:
all` it walks every field (some 330). Skipping identical values first
  halved it in a microbenchmark (75 to 36 µs), about 1% of the score by
  estimate; an earlier version of the same idea showed nothing in 15
  iterations, so treat it as unproven.
- `querySelector('[data-id="…"]')` walks the whole document; 16% of the
  ES6 complex-DOM TodoMVC is query walks. An attribute index, kept by the
  host, would take it out.
- The accessible name of a control is computed at every render of
  `HtmlDocument`.
- HTML parsing is 25% of jQuery, most of it in htmlparser2, and 4% of
  everything.

## Already tried, and did not pay

Do not build these again without new evidence. Each was built, or
measured, and dropped.

| what                                                               | what came of it                                         |
| ------------------------------------------------------------------ | ------------------------------------------------------- |
| computed style as grouped, shared structs (a proof of concept)     | copy 4.5 µs to 170 ns, heap 15% smaller, score +1% ± 5% |
| `applyDeclaration`'s switch as a table of handlers                 | no faster                                               |
| the transition check skipping a field whose raw value is unchanged | no difference over 15 iterations of two suites          |
| a recomputed style aliased to the element's last cache entry       | cache hits up 9%, no gain                               |
| the seed pass's style handed to the build                          | 300 reuses an iteration, no gain                        |
| the DOM bridge made cheaper                                        | the crossing is 52 ms of 10.85 s; ops cost what they do |
| a text shape cache kept for 8 generations rather than 2            | nothing                                                 |
| `NODE_ENV=production`, `--max-semi-space-size=64`                  | nothing                                                 |
| V8's compile cache on                                              | 40% slower: it holds dead realms                        |
| JIT warm-up of a fresh realm per suite                             | about 3 ms a suite, not a lever                         |

Fixes that did pay and are already in: the Largest Contentful Paint walk no
longer lays out (+8%), the op dispatch as a table (+7%), CodeMirror's
`contain: size` probes (3.9× on that suite), and lines started from a two-line
start of the rest (TipTap 480 to 380 ms).

## Ranking

| rank | proposal                             | where              | ceiling | I expect | confidence | cost      | spike                                  |
| ---: | ------------------------------------ | ------------------ | ------: | -------: | ---------- | --------- | -------------------------------------- |
|    1 | reads ask for a level, writes record | here               |    +10% |    +4–7% | medium     | medium    | two few-line changes                   |
|    2 | no second frame after a step         | here               |     +7% |    +3–5% | medium     | low       | log damage; freeze stops               |
|    3 | shape once, break many               | core, appkit, here |     +6% |    +2–4% | medium     | medium    | count characters shaped                |
|    4 | keep the boxes                       | here               |    +15% |   +5–10% | low        | very high | compare boxes built to boxes replaced  |
|    5 | raster off the page's thread         | core, appkit       |    +11% |    +3–8% | low        | very high | null rasterizer                        |
|    6 | the page's frame in HTML's order     | core, here         |     +4% |     0–2% | low        | medium    | log the order of one step              |
|    7 | declarations compiled with sheets    | here               |     +6% |    +1–3% | low        | high      | microbenchmark one element             |
|    8 | a style pass of its own              | here               |     +5% |     0–3% | low        | high      | count styles computed against elements |
|    – | the runtime (Bun rather than Node)   | none               |       – |     +34% | measured   | none      | profile Bun                            |

**Order.** 1 and 2 first: cheap, independent, and they find out the most. The
spikes of 3, 5 and 7 can each run on their own. 6 comes after 2, 8 after 1,
and 4 is better after 8.

## How these numbers were made

The rig is outside the repository (`~/Projects/speedometer-bench`): a server
that injects a reporter into Speedometer, a launcher for the example browser
(pane mode, `BROWSER_SCRIPTS=1`, a temporary profile), and profile readers
that keep only the samples inside Speedometer's `performance.measure`
windows. The ceilings are computed from one Node 24 profile of all suites, 3
iterations, the first left out, from 17.5 s of measured windows
(`round-2026-12-30/ceil.mjs` in the rig).

A run of 3 iterations moves by 10–15% on a busy machine. A change under about
5% of the score needs many interleaved runs to show, so judge a spike on the
suites it targets, and run at least three iterations: one iteration, or one
suite alone, has missed problems that only show in the later ones.
