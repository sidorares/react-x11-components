# SVG filters on the GPU (design)

`<Html>` runs every SVG filter (`<filter>` and its `fe*` primitives, for an
element of a drawing or a box's `filter: url()`) in JavaScript, over pixels it
reads back from a surface. This is the design for running them on the GPU,
through a verb each bridge may have, with the JavaScript path kept as the
fallback and the reference.

The two pages behind it:

- **microsoft.github.io/FreeHand**: a "hand-drawn" story whose strokes are under
  `feTurbulence` → `feDisplacementMap`. The story is a sticky SVG a script
  redraws at every frame of a scroll.
- **fffuel.co/nnnoise**: a noise generator, `feTurbulence` (4 octaves) →
  `feSpecularLighting` over a 700×700 rect, regenerated with a new
  `baseFrequency` at every step of a slider.

Chrome scrolls the first and drags the second smoothly. It runs both filters
as Skia shaders on the GPU and repaints only the tiles that changed.

## Where the JavaScript path stands

What #2871 and the change that brought this document did, without any bridge:

- **The noise is kept.** An `feTurbulence` plane is a function of its
  parameters and of where each pixel is in user space, never of its input, so
  it is kept (`keptTurbulence`, 96 MB).
- **Made, it is 3.5× faster.** The four channels share each octave's lattice
  lookups and curves, only the subregion is worked out, and the output is the
  reference code's to the bit.
- **A plane is let go after its last read**, and converted between colour
  spaces in place rather than copied where nothing else reads it.
- **A bug fix:** `feDisplacementMap` moves its `in` in its own colour space, as
  Filter Effects 1, 9.13 has it. It had converted the source to linear RGB
  twice and back once more, for nothing.

Measured, X11 on Xvfb unless said, production React, `htmlpage.mjs` with
`SCRIPTS=1`:

| Page and step                         | Before       | After        |
| ------------------------------------- | ------------ | ------------ |
| FreeHand scroll, CPU (1x)             | 26.6–28.9 s  | 10.9–11.4 s  |
| FreeHand scroll, frame95 (1x)         | 670–744 ms   | 125–142 ms   |
| FreeHand scroll, peak RSS (2x)        | 1885 MB      | 1331–1392 MB |
| FreeHand scroll, peak RSS (2x, Cocoa) | 1646–1762 MB | 1270 MB      |
| FreeHand scroll, frame50 (2x, Cocoa)  |              | ~470 ms      |
| nnnoise slider step, frame50 (1x)     | ~307 ms      | 112–132 ms   |

What the profiles say is left, and why it is not JavaScript's to close:

- **The work is per pixel, and the regions are large.** FreeHand's two groups
  are 2198×1172 and 1570×837 device pixels at 1x (bigger than the window, since
  a `userSpaceOnUse` region is the filter's, not what shows), four times that at
  2x. Each frame's picture is new, so the displacement has to run again over all
  of it.
- **At 2x the noise is not kept.** A plane of one of those regions is some 165
  MB of `Float32Array`, past what a cache may hold, so a Retina display makes it
  at every frame.
- **Memory is the planes.** A run holds a few region-sized float planes at
  16 bytes a pixel: filtering is still ~450 MB of a scroll's RSS at 2x. The
  browser example's pane ends itself past 2048 MB (`BROWSER_PANE_RSS_MB`), and
  before these changes FreeHand's scroll ended the pane on a Mac.
- **What is left on nnnoise is lighting.** `feSpecularLighting` is ~67 ms a
  regenerate against ~21 ms for the turbulence.
- **The read is a round trip.** A filtered element draws nothing until its read
  arrives, and its content lags a frame behind (`FilterStore`, `prd-filter.md`).

A GPU does all of it in a millisecond or two: every primitive is a fragment or
compute pass over a texture, and the planes are 4 or 8 bytes a pixel in memory
that is not the process's heap.

## The seam

### In core: one context method

react-x11's 2d context grows one method, read at run time as `filter`
(react-x11#866), `ctxDrawSurfaceFiltered` and `fadesSurfacesCheaply` are:

```ts
interface FilterGraphSupport {
  /** The primitives this context runs, by element name in lower case. */
  readonly primitives: ReadonlySet<string>;
}

interface Context2D {
  /** What `drawFilterGraph` takes. Absent where the context runs none. */
  readonly filterGraph?: FilterGraphSupport;
  /**
   * `graph` run over `source` (premultiplied, the filter region's size),
   * and what it makes drawn with its corner at (`dx`, `dy`) under the
   * context's transform, clip, alpha and operator. False where it did
   * not draw: a primitive or a value it does not take, or a texture it
   * could not have. Nothing is drawn then, and the caller runs the
   * filter itself.
   */
  drawFilterGraph?(
    source: Surface,
    graph: FilterGraph,
    dx: number,
    dy: number,
    images?: readonly Surface[],
  ): boolean;
}
```

Three things are load-bearing:

- **All of a graph or none of it.** A context that cannot run one primitive
  draws nothing and answers false. A graph run half on the GPU and half in
  JavaScript would pay a readback in the middle, which is the cost being
  removed. `<Html>` asks `filterGraph.primitives` before it paints the source,
  so a graph that cannot run goes to the read back from the start.
- **It draws.** The verb is a draw, not a filter that hands pixels back: a
  readback is what the Cocoa canvas measurement found costs more than the work
  (2.7 ms a batch on Metal against 1.3 ms for the whole CoreGraphics replay,
  `prd-native-canvas-gpu.md`). The result reaches the window without passing
  through JavaScript.
- **A value it does not take is false, never a guess.** An `edgeMode` it does
  not have, a light it does not have, a `kernelMatrix` past its size limit: the
  JavaScript path draws those.

### The graph is data

`CompiledFilter` (`src/html/css/svg-filter.ts`) is already the graph worked out
for one element in device pixels. What the verb is handed is that, without the
DOM element, as plain numbers and strings, so a bridge on another thread or in
another process can take it:

```ts
interface FilterGraph {
  /** The region's size; the source and the output are this size. */
  width: number;
  height: number;
  /** User units to region pixels: a length or a point of a primitive. */
  matrix: [number, number, number, number, number, number];
  ux: number; // device pixels a primitive's length across comes to
  uy: number;
  primitives: FilterNode[];
}

interface FilterNode {
  kind: string; // 'feturbulence', 'fedisplacementmap', …
  /** A result's index, or 'SourceGraphic' / 'SourceAlpha'. */
  inputs: (number | 'SourceGraphic' | 'SourceAlpha')[];
  /** Its subregion, in region pixels; nothing outside it. */
  sub: [number, number, number, number];
  space: 'srgb' | 'linear';
  params: Record<string, number | string | boolean | number[]>;
}
```

Rules of the data, so every bridge comes to the same thing:

- **Colours are resolved.** `currentColor`, `flood-color`, `lighting-color`:
  premultiplied RGBA in 0–1, in sRGB. A bridge converts to linear itself where
  the primitive's `space` says so.
- **Lengths are device pixels** where a primitive's parameter is a length
  (`stdDeviation`, `dx`, `radius`, the displacement's `scale`, a light's
  position). The JavaScript path does that conversion already (`ux`, `uy`).
- **Noise is the lattice, not the seed.** `feTurbulence` carries the
  reference code's lattice (`flatLattice`: 514 selector entries, 4 × 514 × 2
  gradients, about 20 KB). The gradients are the same in every bridge
  bit for bit, and no bridge has to port `setupSeed` and `random`. The
  per-pixel sum is float32 on a GPU; see "Fidelity".
- **`feImage`** names surfaces in `images`, by index, drawn as the JavaScript
  path draws them below the source today (`stacked`).
- **What it may read is never more than it is handed**: the source, the images
  and the parameters. A graph cannot name `BackgroundImage`, and a tainted
  input (9.13's restrictions) is resolved before the graph is made.

## Per bridge

### macOS: @windowkit/appkit, Metal compute

The appkit bridge draws with CoreGraphics into bitmap contexts. The verb:

1. Wraps the source surface's pixels in an `MTLTexture` without copying: on
   Apple Silicon a CGBitmapContext over an IOSurface shares memory with the
   GPU. A surface not backed by an IOSurface is copied once into one.
2. Runs one compute kernel per primitive into RGBA16Float textures from a
   per-size pool, in the primitive's colour space.
3. Writes the last into an IOSurface-backed texture, waits for the command
   buffer (`waitUntilCompleted`) and draws that IOSurface as a CGImage into
   the destination context with the context's state.

Core Image is not the route: it has no Perlin noise of SVG's kind and no SVG
lighting, and custom `CIKernel`s compile to a metallib at build time anyway. A
kernel per primitive in one `.metal` file, compiled into the prebuild, is less.

The wait in step 3 is the remaining sync point, a command buffer's latency
(well under a millisecond for these kernels, to be measured). The way past it
is phase 4: a filtered element on a layer of its own, its `contents` the output
IOSurface (react-x11 3.1's `createLayerSurface`), presented by the render
server with no CPU wait at all.

### Windows: @windowkit/win32, Direct2D effects

Direct2D's built-in effects are SVG's primitives almost one for one, made for
Internet Explorer's SVG filters: `CLSID_D2D1Turbulence`,
`CLSID_D2D1DisplacementMap`, `CLSID_D2D1SpecularLighting` and
`CLSID_D2D1DiffuseLighting` (distant, point and spot), `CLSID_D2D1Morphology`,
`CLSID_D2D1ConvolveMatrix`, `CLSID_D2D1ColorMatrix`,
`CLSID_D2D1DiscreteTransfer` and its table, linear and gamma kin,
`CLSID_D2D1ArithmeticComposite` and `CLSID_D2D1Composite`, `CLSID_D2D1Flood`,
`CLSID_D2D1Tile`, `CLSID_D2D1Blend`, `CLSID_D2D1GaussianBlur` and
`CLSID_D2D12DAffineTransform` for an offset.

The verb builds an `ID2D1Effect` graph from the data, with the source a bitmap
on the device context, and draws it with `DrawImage`. Colour spaces are
`CLSID_D2D1SrgbToLinear` and `CLSID_D2D1LinearToSrgb` between nodes. Turbulence
is the one to hold close: the effect takes a seed, not a lattice, and whether
its noise is the reference code's is to be checked against `runFilter` before
`feturbulence` is listed in `primitives` there. Where it is not, a pixel shader
effect of our own takes the lattice, as the Metal kernel does.

### Wayland: the GLES context

react-x11's Wayland 2d context already draws with GLES and batches by shader
mode. The verb adds a fragment shader per primitive, rendering into textures
from a pool (`RGBA16F` where `EXT_color_buffer_half_float` is there, `RGBA8`
otherwise, which drops `linear` precision and is to be measured before it is
allowed), and draws the last as a textured quad in the window's batch. The
source surface is already a texture.

### X11: ntk

XRender has no shaders, and ntk's surfaces are pixmaps on the server. Two
options, in order of preference:

1. **None.** X11 keeps the JavaScript path. X11's own users are Linux desktops
   where Wayland is the default, and the JavaScript path has what phase 0
   gave it.
2. **The EGL context `<Html scripts>`' WebGL already uses** (x11-dri,
   GBM/EGL): upload the read source, run the same GLSL as Wayland, read back,
   put. The read stays, and adds an upload and a readback, but the per-pixel
   work leaves the JavaScript thread. Only if X11 numbers ask for it.

## What `<Html>` does with it

`drawingFilterPainter` (an element of a drawing) and `paintFiltered` (a box's
`filter` with a `url()` step) both end in the same shape today: paint the
source on a surface, read it back, run the graph, draw the result. With the
verb:

1. Compile the filter as now. If `ctx.filterGraph` takes every primitive in it,
   paint the source on a surface and call `drawFilterGraph`. That is the whole
   paint: no read, no `FilterStore` entry, no frame of lag.
2. Otherwise, or where it answers false, the read back as now.

A list with colour functions and a `url()` step (`FilterStep`s) is the graph
for the `url()` and the context's `filter` for the functions, each drawn
through the next as `runSteps` orders them. A list whose steps cannot all go to
the GPU goes to the read back whole.

## Fidelity

The JavaScript path stays the reference: its turbulence is the spec's code to
the bit, and its other primitives are held to Chrome by the tests in
`test/html/filter.test.ts`. A GPU path runs in float32 (half float for the
planes), as Skia does in Chrome, so it differs by a level or two:

- Each bridge gets a test that runs a fixed set of graphs through the verb and
  through `runFilter` and allows 2 levels of 255 a channel. This needs a real
  context, so it is an opt-in run on each platform, like the bridges' own
  pixel tests, not CI's headless suite.
- Turbulence at high octave counts and large user-space coordinates is where
  float32 drifts most. A point far from the origin is moved near it first
  (the noise repeats every 256 lattice cells).
- What the spec leaves to the user agent stays the JavaScript path's choice,
  so a page looks the same on every backend: the kernel unit length a
  lighting's normals take when none is given, and a blur's three box passes
  (9.6).

## Phases

0. **JavaScript (in progress, no bridge).**
   - Done: #2871 (the noise kept and faster), and planes let go after their
     last read with the displacement fix (this document's change).
   - Next: run a graph only over what can be seen. A filter's output at a pixel
     reads its inputs within a reach each primitive knows (`bandFor` for rows);
     cut the region to the paint's damage and the viewport, grown by that reach.
     FreeHand's groups are larger than the window.
   - Next: keep a result whose inputs did not change between runs (a turbulence
     already is).
1. **The seam in core**, with the JavaScript path behind it on every backend
   (`filterGraph` absent), and `<Html>` asking for it.
   - `<Html>` asks for it (`filterGraphOf`, `drawGraphed`): a drawing's element
     filtered by one `url()`, the group and its result kept on two surfaces.
     Next: a box's `url()`, whose surface is the box's rather than the region's.
   - What the graph made is kept by what the element draws (`soloSaid`) and by
     the graph in its region's own pixels, so a scroll that moves the region
     by whole pixels, and a page's change anywhere else, run nothing: on
     FreeHand's scroll, 1151 runs of 565 megapixels went to some 300 of 200,
     and every frame left over 33 ms is one where the page's script changed
     the filtered group itself, two regions of 5 megapixels at once.
   - Next: a turbulence whose numbers did not change is the same noise, run
     again at every run of a graph that holds it. The bridge can keep it by
     its numbers and the region's size, in its own precision, which an
     `feimage` of a surface would round to eight bits.
2. **macOS, Metal.** The kernels FreeHand and nnnoise need first:
   `feturbulence`, `fedisplacementmap`, `fespecularlighting`,
   `fediffuselighting`, `fecolormatrix`, `fecomposite`, `feflood`, `feoffset`,
   `femerge`, `fegaussianblur`; then the rest. Each release of the bridge widens
   `primitives`, and nothing in `<Html>` changes for it.
3. **Windows, Direct2D.**
4. **Layers.** A filtered element offered to the presenter as a sprite part
   whose contents are the filter's output IOSurface (`createLayerSurface`), so
   a scroll that only moves it paints nothing and waits for nothing.
5. **Wayland, GLES**, then X11 only if measured to need it.

Each phase ships only on a visible A/B: FreeHand's scroll at 2x on a Mac and
nnnoise's slider, three interleaved runs a side.

## How to measure

The two pages are kept with `htmlfetch.ts --scripts` and driven by
`htmlpage.mjs`:

```bash
echo 'https://microsoft.github.io/FreeHand/' > freehand.txt
npx tsx --experimental-vm-modules scripts/bench/sweep/htmlfetch.ts \
  ~/bench-fh freehand.txt --scripts
NODE_ENV=production REACT_X11_BACKEND=cocoa CACHE=~/bench-fh LIST=freehand.txt \
  SCRIPTS=1 STEPS=scroll node --expose-gc --experimental-vm-modules \
  scripts/bench/sweep/htmlpage.mjs
```

- **The slider:** nnnoise's step is measured by adding a script to the kept
  document that calls `window.generate()` with a new `baseFrequency` twenty
  times, and reading `dwell`'s CPU and frames (`STEPS=dwell DWELL_MS=12000`).
- **Memory:** a `--import`ed sampler of `process.memoryUsage()` every 100 ms
  gives a run's peak RSS.
- **Scale:** `REACT_X11_SCALE=2` gives X11 a Retina-sized device. The Cocoa
  backend on a Retina Mac is 2x already.

Targets for phase 2, on a 2x Mac:

- FreeHand's scroll frame95 under 33 ms.
- Filtering adding under 100 MB to its peak RSS.
- nnnoise's slider step under 16 ms of the process's time.

## Not here

- **CSS filter functions** (`blur()`, the colour matrices, `drop-shadow()`):
  `prd-filter.md`, through `ctx.filter`. A `url()` step is this document's.
- **A page's canvas `filter`** with a `url()`: the realm's canvas, a separate
  path (`_canvasFilterSteps`), which could call the same verb once a canvas is
  drawn by the native context.
- **`stitchTiles="stitch"`**: parsed and not applied, in either path. A
  correctness fix for the JavaScript path first, which the GPU paths then
  follow; nnnoise asks for it.
