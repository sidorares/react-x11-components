# Speedometer 3.1 against Chrome, December 2026

> Measured 2026-12-13 on a Mac (Apple silicon), Node 26.13, the example
> browser on react-x11's macOS backend, master at 483e6528d. Chrome stable,
> a fresh profile, the same server. The rig is outside the repository
> (`~/Projects/speedometer-bench`): a static server that injects a reporter
> into Speedometer's `index.html` (each iteration's measured values and the
> runner's `performance.measure`s POSTed back), a `ps` sampler over each
> browser's process tree, and profile readers that keep only the samples
> inside Speedometer's sync and async windows.

## Where we are

|                                 | score | wall, 3 iterations | CPU, whole process tree |
| ------------------------------- | ----: | -----------------: | ----------------------: |
| Chrome                          |  34.9 |               15 s | 12.4 s (renderer 7.4 s) |
| `<Html>` in the example browser |  2.08 |              110 s |       143 s (1.3 cores) |

16.8× on the score, 11.5× on processor time for the same work. Per
iteration (last of three), the time Speedometer counts:

|          | sync (script and DOM) | async (the frame after) |
| -------- | --------------------: | ----------------------: |
| Chrome   |                0.44 s |                  0.20 s |
| `<Html>` |                6.65 s |                  4.81 s |

Both halves are an order of magnitude out, so no single fix gets near half
of Chrome's score (some 17, which is about 1.3 s an iteration: nine times
less than now). By suite, the worst are Lit, WebComponents and Svelte
(37–42×), CodeMirror (36×), Preact and Perf-Dashboard (31×), the two
NewsSites (25×). The plain TodoMVCs are 7–17×, the Complex-DOM ones
12–42×: cost grows with the document around the change.

## Where the counted time goes

One iteration's measured windows, 11.8 s sampled (inline mode, `--cpu-prof`):

| what                                    |     ms | notes                                                                                                       |
| --------------------------------------- | -----: | ----------------------------------------------------------------------------------------------------------- |
| rendering forced inside a DOM op (sync) | ~4,300 | build 910, `html` glue 1,040, cascade 600, text shaping 580, layout 500, React 400, paint 230               |
| the bridge: facade, host ops, queries   | ~2,000 | facade 810, host 750, selector matching 190, tsx's `__name` ~300                                            |
| the page's own JavaScript               |    620 | Chrome's whole sync is 440                                                                                  |
| GC                                      |    540 |                                                                                                             |
| the frame (async)                       | ~4,400 | backend draw 790 (tiled shadows 224 self), build 690, layout 450, text 370, paint 330, restyle matching 300 |

Which ops force the rendering: `getBoundingClientRect` 2.4 s (NewsSite's
`layout()` after each of 50 menu toggles a step, ~6.7 ms each where
Chrome's whole step is 7 ms; the editors' own reads), `scrollTo` 0.67 s,
`set checked` 0.41 s, `clientWidth`/`offsetWidth`/`scrollTop` 0.6 s,
`focus` 0.2 s.

## The systematic gaps

1. **Our own machinery forces layouts.** `painted()` arms a timer whose
   `renderingMoved` walks Largest Contentful Paint candidates;
   `contentCandidates` calls `_prepare`, and `contentKey` reads `_stale`,
   whose getter settles an owed compared build. So the key that was meant
   to be a string compare lays the document out, from a timer, while the
   page is mid-change. 5.3 s over a profiled run. LCP does apply to
   iframes (the spec has no top-level check), so the fix is to never force:
   skip the walk while a layout is pending and let the next paint ask.
   Done in #3376: some 8% less counted time over two interleaved runs of
   three (median score 2.46 to 2.61), NewsSite, Chart.js and Perf-Dashboard
   most. A first ablation with the walk off read +18%, but against a low
   baseline run: runs of three differ by 0.3 between themselves. Every other after-paint hook (`_intersections` reads
   `computedStyle`, `embedsPainted`, `othersPainted`) wants the same audit:
   **nothing a paint triggers may `_prepare`.**

2. **A change costs whole-pipeline work with large per-element
   constants.** A NewsSite toggle is a seed restyle (`_seedsThatMoved` 370
   ms over the suite), a subtree build (1,000), Yoga through WASM (250),
   an ink walk from the root (190). `docs/prd-subtree-build.md` Phase 4
   has the plan; steps 2 (damage from what the layout touched), 3 (ink
   upward) and 4 (lists spliced by order labels) are what is left for
   NewsSite. Beyond it: computing a style is tens of µs an element where a
   browser's is about one, so the cascade's per-element cost (copying
   whole style records, `applyDeclaration` per declaration) is its own
   project — an incremental, field-level style with shared inherited
   structs (Blink's `ComputedStyle` groups, Servo's style structs).

3. **Rasterization happens on the page's thread, inside the window.**
   Chrome's main thread records paint; raster is on other threads and is
   not in `async`. Ours draws through CoreGraphics in the frame:
   backend draw plus paint is ~1.1 s of the 4.4 s async. Shadows alone
   (`_drawTiledShadow`) 224 ms self. Raster off the page thread is core's
   (a recorded draw list replayed by a presenter thread); short of that,
   cache shadow tiles across frames and paint only damage.

4. **The bridge's constant factor.** `_opIn` is one 5,400-line `switch`
   of 514 string cases: past TurboFan's size limit, it reaches Maglev and
   deopts. A replica measures 100 ns a dispatch against 34 ns for a
   `Map<string, handler>` of small functions; the handlers then optimize
   on their own. Done in #3378: +7% on the score, sync time −10%, more
   than the lookup alone, since the handlers now optimize; with the facade (810 ms) and
   the host side (750 ms), the bridge is ~2 s an iteration. After the
   table: numeric op ids, fewer JSON answers on hot reads (computed style),
   and fewer wrapper allocations (GC is 540 ms).

5. **Text is shaped again on every pass.** CoreText layout is the largest
   single self-time item (745 ms), concentrated in TipTap and CodeMirror,
   where each long paragraph is laid out twice a pass (`sizedFor` from the
   intrinsic measure and from the layout). A shape cache by run (text,
   face, size, features) that outlives a pass, as browsers keep a word
   shape cache, and one layout where the measure's answer is the layout.

6. **The runtime.** `docs/prd-html-scripts.md` measured Bun at 370 ms
   against Node's 569 on NewsSite-Next. The example browser runs through
   tsx, whose keepNames `__name` does a `defineProperty` on every closure
   made — including the `text` closure at the top of `_opIn` on every op:
   ~3% of counted time. Benchmarks should run the example from `dist/`.

7. **Not counted, but CPU.** Loading and unloading each suite's frame
   (Speedometer makes one a suite an iteration): unload walks every
   sheet's `cssRules` through `blockParts` (1.9 s an iteration, under
   `__unload`), and module compile and `vm.Script` ~2 s. They do not move
   the score; they are most of the gap between 1.3 cores and Chrome's 0.8.

## What to do first

| step                                                                      | expected        | risk            |
| ------------------------------------------------------------------------- | --------------- | --------------- |
| LCP walk never forces a layout (#3376); audit the other after-paint hooks | ~8% measured    | low             |
| `_opIn` to a handler table (#3378)                                        | ~7% measured    | low, mechanical |
| unload stops walking `cssRules`                                           | CPU only        | low             |
| run benches from `dist/`, and on Bun alongside Node                       | measurement     | none            |
| Phase 4 steps 2–4                                                         | NewsSite ×1.5–2 | medium          |
| a shape cache across passes; one layout per paragraph                     | editors ×1.5    | medium          |
| shadow tiles kept; raster off the page thread (core)                      | async −25%      | high            |
| a field-level, incremental style                                          | every suite     | high            |

Half of Chrome needs the last three: the first four together are perhaps
1.2× — worth doing now, and nowhere near 9×. Measure with interleaved runs:
a single run of three iterations moves by 10–15% on its own.

## Second round (2026-12-13, after #3376 and #3378)

- **CodeMirror was a whole flex box probed for one refusal** (#3399). The
  exact min-content walk refused boxes under `contain: size`, CodeMirror's
  `.cm-layer`s are such boxes in its scroller's row, and the scroller was
  probed at no width: every wrapping line (`break-spaces`, `overflow-wrap:
anywhere`) laid out a character a line, some 4,700 text layouts an
  iteration. Answered exactly, the suite went from 600 ms to 155.
- **Probes are not the next lever.** Timed across all suites they come to
  some 620 ms an iteration, spread thin; no other suite has a CodeMirror.
  Refusals of the exact walk, counted by reason, are images with a ratio,
  `-webkit-line-clamp`, table cells with widths, and inline-blocks on a
  line.
- **Text is shaped again, but mostly at load.** More than half of the
  engine's layouts re-shape text it shaped before, yet each text about once
  a page load, not once a change: a new document is a new view and a new
  cache, which Speedometer does not count. Keeping eight generations instead
  of two moved nothing.
- **A NewsSite toggle is still some 7 ms**, spread over the cascade
  (`_computeStyleOf`, `applyDeclaration`, `copyStyle`, transitions checked
  for every style), the splice of the lists in `buildSubtrees`, and the ink
  walked from the root (`boundsOf`). These are Phase 4's steps 3 and 4 in
  `docs/prd-subtree-build.md`, and the per-element cost of a style.

## Phase 4's remaining steps, sized (2026-12-13)

Profiled from `dist/` (a resolve hook sends the example's `src/html` imports
there, which also gives real line numbers): NewsSite-Next scores 0.85 from
`dist/` and 0.76 through tsx, so **tsx alone costs some 10% in the example
browser**, and benches should not run through it.

Of a toggle's `_settle`: `buildSubtrees` 39%, styling the seeds 29%, layout
16%, `layoutApart` 12%, the ink walk 7.5%. #3288 already did most of "ink
upward" (a toggle walked 3,220 boxes and walks 20). Inside `buildSubtrees`,
the new subtree's build is 40% and the whole-document list work 44%: every
box shifted where a build is not at the document's end, every text node
checked again, and every style copied into a new map and tested for a
`display: none` ancestor. All of that is some 17% of a toggle: NewsSite
1.2 times faster, about 2% on the score. The offset shift needs Phase 4's
step 5 (lazy offsets), its riskiest. Worth doing for long documents, which
it is about, but not a Speedometer lever.

## Style computation, sized (2026-12-13)

Style work is 1.69 s of 10.85 s scored an iteration (15.5%), NewsSite 42% of
it. It is diffuse: applying declarations 4% (`applyDeclaration` 446 ms, its
426-case switch a quarter of its own time), the transition check run on
every style 1.3% (with `transition: all`, every field compared through
`colorEnd` and `same`), the inherit copy of a 399-field style 1%, and the
rest under a percent each. Three mechanical changes were built, tested and
measured, and none moved the score beyond noise, so none landed:

- `applyDeclaration`'s switch as a table of handlers, as `_opIn`'s was
  (#3378): equivalent over 32,572 property and value pairs, and no faster.
  A string switch in Maglev was not the cost here.
- The transition check skipping a field whose raw value, colour source and
  `color` are unchanged: 15 interleaved iterations of NewsSite and
  Perf-Dashboard each, no difference.
- A recomputed style equal to the element's last aliased to its cache entry,
  so its children hit the cross-build cache: hits rose 9%, most misses being
  elements with no previous style (every iteration loads its pages anew).

`_seedsThatMoved` styles about half its seeds twice (657 moved of 1,428),
some 2% at most. What would move style computation is architecture: a
style shared in groups copied by pointer, as Blink's `ComputedStyle` is,
and declarations parsed once with their sheets rather than at each element.

Runs of three iterations differ by 10–15% on this machine with other work on
it; a change under some 5% needs many interleaved runs to show at all.

## The DOM bridge, sized (2026-12-13)

The crossing itself is cheap. An iteration makes 1.73 million ops; the
trivial ones (`styleBlock`, `attr`, `parent`, `info`) are 0.1 to 0.4 µs each,
and the glue between the realm and the host is 52 ms of the 10.85 s
measured. Inside the measured windows the time an op takes is what it does:

|                                                                                            | ms an iteration |
| ------------------------------------------------------------------------------------------ | --------------- |
| ops that lay out or restyle (`rect`, `computed`, `offset`, `scrollState`, `focus`'s flush) | 3,234           |
| ops' own host work                                                                         | 2,167           |
| the facade's own code (event paths, wrappers, attributes)                                  | 907             |
| the page's own script                                                                      | 739             |
| crossing glue                                                                              | 52              |

The host work is a few ops: `setHtml` 471 ms (jQuery's `.html()`, nearly all
of it htmlparser2's tokenizer), `setValue` 386 (TodoMVC's
`input:placeholder-shown` makes every value set a restyle, which it is),
`query` 273, `focus` 231 (jQuery focuses its field at each render; the op
tells the changes so far, which the task's end would have told anyway). Of
`query`, 96 ms is TodoMVC-Complex-DOM's `[data-id="…"]`, a walk of some
3,600 elements 400 times, a quarter of that suite; an index of attribute
values would take it to nothing, at the cost of keeping one in step with
every change.

So making the bridge cheaper moves little. The forced layouts and restyles
inside ops, 30% of measured time, are the frame's cost by another door.

## Layouts forced inside ops, sized (2026-12-13)

Forced layouts and restyles are 3.84 s of the 10.85 s measured. Most of it
is `getBoundingClientRect` (1.84 s), which Speedometer itself calls after
each step to force the layout it then measures: this is the rendering a
browser would do at its next frame, reached through a read. So the question
is what each one does, and that differs by suite:

- **NewsSite (1.8 s of it)**: a forced layout lays out some 11 boxes but
  costs about 5 ms, and half of that is the subtree build's splice:
  `buildSubtrees` walks every entry of every list of the tree to keep what
  is outside the rebuilt subtree (`insideAny`, `goneElement`, `above`,
  `isConnected`, memoised per build by #3298, but still every entry). Some
  360 ms an iteration on NewsSite-Next and 150 on NewsSite-Nuxt: step 4 of
  Phase 4 in `docs/prd-subtree-build.md` (lists spliced by order labels),
  worth some 2–3% of the score.
- **TipTap (0.5 s)**: the editor is a flex item whose automatic minimum
  lays its text out, and on CoreText a paragraph laid out a line at a time
  shapes the whole rest of the paragraph for each line, where ntk prepares
  only its start (`_firstLines`). 2.9 million letters a load for a book of
  some 300,000. A start of the rest on our side cut it to 1.5 million and
  the suite by 2%, within noise, so it did not land; the right place is
  core's Cocoa engine, as ntk has it.
- **jQuery (0.3 s)**: the change scope a `focus()` flushes, work the task's
  end would do anyway.
- **CodeMirror**: probes of contained items, fixed in #3399.

Two things tried that did not pay: a seed's style worked out to find
whether it moved, handed to the build rather than worked out again (300
reuses an iteration), and the start of the rest above.
