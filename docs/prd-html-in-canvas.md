# HTML drawn into a canvas (design)

Status: **design; phases 0 to 2 agreed, nothing built yet.** The question: a page's script can now ask
the browser to draw a piece of the document into a `<canvas>` and read the
pixels back. Should `<Html scripts>` do it, and how, without handing a page
something it may not see?

**The short answer.** Build the 2D half, in two phases, and wait on the rest.
It shipped in Chrome 157, WebKit has said it supports it, and it fits here
better than expected: the proposal draws a _snapshot_ taken before the page is
told, so a backend that reads pixels late can tell the page late. The part to
get right is privacy, and there the rule is one sentence: **the canvas's
content is built without what may not be read, on the host, and only its
pixels reach the page.**

## The API today

Sources, read on 2026-12-28: the [WICG explainer](https://github.com/WICG/html-in-canvas),
its [privacy questionnaire](https://github.com/WICG/html-in-canvas/blob/main/security-privacy-questionnaire.md),
and the two open pull requests to HTML, [whatwg/html#11588](https://github.com/whatwg/html/pull/11588)
(the API) and [#12554](https://github.com/whatwg/html/pull/12554) (what a
picture that can be read back leaves out).

| Piece                                          | What it does                                                                                                |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `<canvas content="drawable">`                  | Its children are laid out, and not shown. The default, `fallback`, is today's canvas                        |
| `drawable` on an element in it                 | It can be drawn. It is isolated, and a containing block                                                     |
| `ctx.drawElementImage(el, …)`                  | Draws the element's last snapshot, with `drawImage`'s argument forms. With no snapshot: `InvalidStateError` |
| `paint` event, `canvas.requestPaint()`         | Told once a frame's snapshots are taken, where one differs, with `changedElements`; or because it was asked |
| `updateElementGeometry`, `getElementTransform` | Where the element is for a hit test and `getBoundingClientRect`. `drawElementImage` sets it by itself       |
| `captureElementImage()` → `ElementImage`       | A snapshot to keep, or to transfer to a worker's `OffscreenCanvas`                                          |
| `texElementSubImage2D`, and one for WebGPU     | The same into a texture. WebGPU's dictionaries differ between the documents                                 |

**How settled it is.** Shipped, and still moving. Chrome turned it on by
default in 157, after an origin trial from 148; WebKit's position is
[support](https://github.com/WebKit/standards-positions/issues/630), since
7 December; Mozilla [has none](https://github.com/mozilla/standards-positions/issues/1076),
and its engineers there argue against it. Both HTML pull requests are open,
with unresolved review comments on what a snapshot contains, on layout and on
the transform. The names changed several times: `drawElement`, then
`drawHTMLElement`, then `drawElementImage`; an earlier attribute was
`layoutsubtree`. The error type is `InvalidStateError` in WPT and Chrome, and
`TypeError` in the draft.

## What WPT asks

266 tests, all marked tentative, all written to the names above (WPT at
4b26db897, 18 November). They are 0.4% of the tests we run. Tests, with the
points each browser gets of them; ours are run 17's, and run 18's total is the
same, 14.6.

| Group                                  | Tests | Ours | Chrome | Edge | Firefox | Safari |
| -------------------------------------- | ----: | ---: | -----: | ---: | ------: | -----: |
| Privacy: other origins, outside markup |    77 |    0 |     73 |   71 |       0 |      0 |
| Privacy: visited links                 |    23 |    0 |     23 |   21 |       0 |      0 |
| Privacy: selection, target text        |     4 |    0 |      4 |    4 |       0 |      0 |
| Layout and plain drawing               |    44 |    2 |     44 |   44 |       3 |      2 |
| Effects: filters, blends, clips, masks |    45 |    1 |     43 |   41 |       1 |      1 |
| The `paint` event                      |    24 |  4.3 |   20.4 | 20.4 |     4.3 |    4.3 |
| Geometry, arguments and errors         |    21 |  0.1 |   19.8 | 19.8 |     0.1 |    0.1 |
| Hit testing                            |    15 |  1.2 |    8.9 |  8.9 |     1.2 |    1.2 |
| Workers and `OffscreenCanvas`          |     7 |    0 |      7 |    7 |       0 |      0 |
| Crash tests                            |     6 |    6 |      6 |    6 |       6 |      6 |
| **Passed whole**                       |   266 |   14 |    245 |  239 |      15 |     14 |

So it is a one-engine feature today: every point here is one Firefox and Safari
do not have. No test asks how a form field is drawn, so WPT will not catch us
drawing one wrongly, or drawing too much of one.

## Privacy

The picture is readable: `getImageData` straight after `drawElementImage`, on a
canvas that is not tainted. The proposal chose that over tainting because
tainting would rule out WebGL. So whatever is drawn is handed to the page, and
**what may not be read has to be missing from the drawing**.

The page's realm cannot be the guard: a page can replace everything the facade
calls ([scripts](prd-html-scripts.md)). As with an image of another origin, the
host refuses, and the bytes never enter the realm.

| What could leak                                                                                               | The proposal                                   | Here                                                                                                            |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Images of another origin: `<img>`, backgrounds, borders, masks, markers, `content`, `<object>`, posters       | left out                                       | **Left out.** Judged by the response, every redirect of it, as canvas taint is. One let in by CORS is drawn     |
| The same reached through SVG: `<image>`, `feImage`, `<pattern>`, an external `<use>`, `clip-path` or `filter` | left out                                       | **Left out**, by the same test                                                                                  |
| SVG resources outside the canvas (a gradient in a visited link's colour)                                      | not resolved                                   | **Not resolved**: a `url(#id)` finds only what is in the same canvas. A `<use>` still copies from anywhere      |
| Frames of another origin, and any inside a frame of ours                                                      | left out                                       | **Left out.** Unknown counts as another origin                                                                  |
| Visited links                                                                                                 | drawn unvisited                                | **Never styled visited**, pseudo-elements and SVG paint included                                                |
| Video of another origin                                                                                       | left out                                       | **Left out**; see widgets below for ours                                                                        |
| A nested canvas that is tainted                                                                               | left out                                       | **Left out**, so the outer one is never tainted                                                                 |
| Fonts                                                                                                         | not listed                                     | Drawn. A web font of another origin needs CORS already, and an installed one can be drawn with `fillText` today |
| Form autofill                                                                                                 | left out                                       | Nothing here fills a form in. A host that comes to do it leaves it out                                          |
| Spelling and grammar marks                                                                                    | left out                                       | Nothing here checks spelling. The same                                                                          |
| An input method's text being composed, and its window                                                         | left out                                       | **Left out**: the field's value without the composition                                                         |
| System colours and the user's theme                                                                           | left out                                       | **Chrome's fixed colours, not the palette's**. See below                                                        |
| Subpixel text antialiasing                                                                                    | left out                                       | Text on a surface is grey here already                                                                          |
| The selection, and a page's `::highlight()`                                                                   | drawn                                          | Drawn: a page can read both. The default selection colour is the fixed one                                      |
| Find-in-page marks                                                                                            | drawn                                          | **Left out**. The proposal calls them harmless; they are what the user typed into the browser                   |
| Text a `#:~:text=` names                                                                                      | drawn, says the explainer; a WPT test says not | **Left out**: `location` hides that text from the page, and this would show it                                  |
| Scrollbars                                                                                                    | drawn                                          | Drawn: `<Html>`'s own bars, whose width the layout already tells                                                |
| Form controls                                                                                                 | drawn                                          | Drawn as pictures of what the page can read; see below                                                          |
| Video controls, captions                                                                                      | left out                                       | **Left out**                                                                                                    |

Four things the proposal does not have, or that are ours:

1. **The palette.** A page can already read the desktop's colours here:
   `getComputedStyle` answers `Highlight` and `AccentColor` with the palette's.
   Drawing them would therefore reveal little that is new, but the picture is
   the wrong place to widen it. A drawable canvas's content is styled with the
   fixed colours a page's other-scheme controls have now. Whether
   `getComputedStyle` should answer with them too is put off.
2. **When the `paint` event comes is a leak too.** Told whenever anything in the
   element repaints, it would say when a frame of another origin changed. So
   what is left out may not cause the event: it is decided by comparing
   pictures already without it. Nor may it hold the event up: an image at
   another origin's address is waited for by no picture, and its arrival takes
   none again. A redirect from the page's own address through another origin is
   still waited for, since nothing says so until it lands.
3. **What the host draws over a page** — a developer's highlighted element, a
   lifted layer's hole, a view transition's pictures — is left out.
4. **Fail closed.** The two tests to build on do not: `_frameForeign`, which
   judges a frame for `filter: url()`, takes a frame it knows nothing of for the
   page's own, and `_imageClean`, which decides canvas taint, takes an image
   with no recorded response for clean. Here unknown is refused.

**One guard and not thirty.** Leaving each of these out where it is painted
would be a test at every place `paint.ts` draws an image, and the next one
added would forget it. A drawable canvas's content is shown nowhere but in the
canvas. So it can be **built** without them: the box builder has a `readable`
mode for what is under one, in which a visited style is not made, an image that
is not the page's is no image, a system colour is a fixed one, and a frame's
view is told the same. A paint in that mode refuses, and in development throws
on, a box that was not built in it. The unit tests hold it from the outside:
one page with every row of the table in it, whose pixels must be the same as
the same page with each sensitive thing taken out.

## How it fits

**Where the boxes live.** In the document's own tree, hung off the canvas's box,
as a video's cues are off its. A replaced box is walked by no flow and painted by
nothing that does not ask for it, so the content is laid out and not shown,
which is the feature. The other shape we have, a tree of its own as a
`<foreignObject>`'s HTML has, is ruled out: focus, hit tests, the selection and
widgets find nothing in one.

**Answering at once.** `drawElementImage` has to draw now, in the page's task,
and the document is painted on the host. What saves this is the proposal's
own order: in the rendering update, after `ResizeObserver` and
`IntersectionObserver`, the host takes the snapshots, and only then is `paint`
told. A draw uses the last snapshot, never the document as it is. So:

1. The frame's step asks the host, which lays out and paints each changed
   drawable on a surface, in readable mode.
2. The host compares, keeps the picture, and tells the page which changed.
3. A draw takes the kept picture, with the context's transform, clip, alpha,
   shadow and filter, by the path `drawImage` has.

| Backend                    | Reading a surface      | So                                                                                                            |
| -------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| macOS, canvas on the host  | at once                | The draw is surface to surface, and no pixel crosses until the page reads one                                 |
| macOS, canvas in the realm | at once                | The pixels cross with the event                                                                               |
| Wayland                    | at once, a GPU stall   | The same                                                                                                      |
| Windows                    | at once, by the bridge | The same; to be checked, no Windows machine has run it                                                        |
| X11, and the test server   | a round trip later     | **The `paint` event waits for the pixels.** The page is told a frame later and is never shown a wrong picture |
| The mock backend           | never                  | No snapshot; `drawElementImage` throws as before the first one                                                |

On X11 a drawing made in the event shows a frame late, or two where a filter is
run over pixels read back, and an element that changed twice in between is told
once. One that changes at every frame is told of the newest picture there is. A page that draws outside the event
draws the last picture it was told of, as in Chrome.

**What it costs.** Nothing without the attribute. With it, a picture of each
changed drawable and, where the canvas is in the realm, its pixels crossing.
Measured on an M1 Pro, a card of a heading and four paragraphs changed 60 times
(medians, in ms):

|                           | X11 test server, 400×300 | macOS 2x, 400×300 | macOS 2x, 1200×800 |
| ------------------------- | -----------------------: | ----------------: | -----------------: |
| The picture               |                      0.7 |               4.0 |               24.7 |
| `drawElementImage`        |                      0.7 |               0.6 |                3.3 |
| `getImageData` after it   |                     0.02 |               4.0 |               37.2 |
| The change to its `paint` |                       56 |                28 |                 70 |

The X11 column leaves out the round trip, and its last row is mostly the test
harness.
The cost is the picture and not the crossing, which this design first had the
wrong way round: 4 ms was its estimate for the crossing alone.
So it is fine for a card that changes on a click or at every frame, and too dear
for a full window at every frame.

**Keeping the picture.** Looked at, and not built. Every drawable is painted
again whole after any repaint of the document. Two things would save most of that.
A claim for a repaint is a rectangle of the document, and a drawable's boxes have
places in it, so one no claim met keeps its picture. And one a claim did meet can
keep its surface, clear and paint the claimed part, and read that part alone, as
the surface over a WebGL canvas is patched (`RetainedForeground.dirty`). The
guard is unchanged by it, since the same options paint the part. What has to be
found first is each change that repaints a box and claims nothing, as an image
that comes late does.

**A picture has a size.** The proposal's snapshot is a list of drawing commands,
sharp at any scale; ours is pixels. It is made at the display's scale times the
largest scale the element was last drawn at, so a page that zooms in sees one
soft frame.

**Widgets, videos and frames** are mounted over the document and are in none of
its paints, so a snapshot has to draw them itself:

- **Fields, selects, boxes and ranges**: a picture of the control, from what a
  script can read of it — the value, a password as bullets, the placeholder,
  the checked state, the option shown — in the fixed colours. No caret in the
  first phases. The widget itself is still mounted, transparent, over where the
  element was drawn, so it takes the keys and an input method. It is transparent
  only if core lets a widget draw nothing, which is to be checked first.
- **Same-origin frames**: the frame's own view paints the picture, as it does for
  a filter over a frame today, in readable mode all the way down.
- **Video**: a stream's frames are ours and are drawn. A file is the platform
  player's, whose frames we never see: its poster, or nothing. Chrome draws the
  frame.

**WebGL and WebGPU** come after, or not at all. With the pixels in the realm
`texElementSubImage2D` is a small step, since the facade already uploads a
source's bytes; but both have their names under discussion elsewhere, and three
of the 266 tests mention WebGL at all.

## Layout, hit testing, focus, accessibility

- **Layout.** The canvas's content box is the containing block. Its children are
  blockified, and each drawable is a stacking context and a containing block,
  `fixed` boxes included. `content` changing builds the canvas's box again. A
  percentage, an anchor and a container query need nothing new. A dialog or a
  popover in the top layer is shown over the page and is in no snapshot.
- **Observers and `paint`.** The step goes after the intersection observers in
  `runFrame`. The event goes child frames first and in reverse tree order. A
  change made in the handler is the next frame's.
- **Geometry.** Each drawable has a matrix, identity until drawn, from its border
  box to the canvas. `elementRect` takes it after the box's own transform.
- **Hit testing.** Nothing is hit until it has been drawn. Then the canvas asks
  its drawables, last drawn first, each through its matrix, before it answers
  itself. `:hover`, clicks and the selection follow from that. Chrome fails the
  six tests with an `object-fit` other than `fill`, so its answers there are no
  guide.
- **Focus.** They are already focusable: canvas fallback content is. The
  difference is that there is now a box, so the stop goes where the element was
  drawn, and one never drawn keeps the stop of no size it has today. A focus ring
  is drawn in the picture, so the page has to draw again to show it, as in
  Chrome.
- **Accessibility.** The content is in the tree as it is, with its role and name.
  Its rectangle is the drawn one, and none until then. That is the feature's best
  argument: a chart's labels that a screen reader can read.

## Recommendation: build part

For: it is shipped, a second engine backs it, and it is the web's answer to text
and controls in a canvas. The snapshot, the frame pictures, the taint test and
the canvas's `drawImage` path all exist. Against: one engine passes it today, the
drafts are open, and each mistake in it is a leak rather than a wrong pixel.

So: privacy first, 2D only, and stop after the second phase until HTML has merged
the API or a second browser ships it.

| Phase                   | What                                                                                                                                                          | Tests, about | Size           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -----------: | -------------- |
| 0. A check              | The readable build of one element, its paint, its pixels on macOS and X11, and what a frame costs. Whether core can mount a widget that draws nothing         |            0 | small          |
| 1. The picture          | `content`, `drawable`, layout, the readable mode with every row of the table, snapshots, `drawElementImage`, the `paint` event, `requestPaint`. No frames yet |          185 | large, 3–4 PRs |
| 2. Being used           | Geometry, hit testing, the selection, focus and accessible rectangles; pictures of controls                                                                   |           21 | medium, 2 PRs  |
| 3. Frames and video     | Same-origin frames in readable mode, posters and streams                                                                                                      |           28 | medium         |
| 4. Workers and textures | `ElementImage`, `OffscreenCanvas`, WebGL                                                                                                                      |           18 | medium         |
| 5. WebGPU               | Once its dictionaries are settled                                                                                                                             |            0 | small          |

The counts sort each failing test by what its source mentions, and are what a
phase can reach and not a promise: Chrome itself fails 21 of the 266. Phase 1
refuses a frame rather than draw it, so nothing in it waits on phase 3 to be
safe. Each phase is complete by itself, but **phase 1 may not ship with a row of
the privacy table missing**: the method is not defined until they are all in.

If it is left out, nothing breaks that works now: a page that looks for
`drawElementImage` finds none, as in Firefox and Safari, and we stay some 252
tests short of the whole, 0.35% of the suite.

## Decided (2026-12-28)

1. **Phases 0 to 2 are built now.** Phase 3 on waits until HTML has merged the
   API or a second browser ships it.
2. **On wherever scripts are**, with a prop that turns it off.
3. **Stricter than Chrome** in two places: find-in-page marks and the text a link
   named are left out of the picture.
4. **Put off: whether `getComputedStyle` goes on telling a page the desktop's
   colours.** It does for now, and the fixed colours are the pictures' alone.
