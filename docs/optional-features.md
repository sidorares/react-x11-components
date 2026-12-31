# Optional features and the packages behind them

Some of what this package does stands on something large, native or narrow
enough that no application should install it by accident: a GPU engine, a
neural network runtime, a QUIC stack, a PDF engine. Each is an **optional
peer** (or a program on `PATH`), found at run time. Without it the feature is
absent or degraded, never an error at import.

This page is how to try each one. The component pages have the details.

## At a glance

| Feature                                                      | Install                                                  | Size            | Then                                               | Without it                                         |
| ------------------------------------------------------------ | -------------------------------------------------------- | --------------- | -------------------------------------------------- | -------------------------------------------------- |
| [WebGPU](#webgpu) in a page                                  | `webgpu`                                                 | 137 MB          | `scripts={{ webgpu: await dawnWebGPU() }}`         | no `navigator.gpu`                                 |
| [WebNN](#webnn) in a page                                    | `onnxruntime-node`                                       | 307 MB          | `scripts={{ webnn: await onnxWebNN() }}`           | no `navigator.ml`                                  |
| [WebGL](#webgl) in a page                                    | `x11-dri`                                                | 1 MB            | `scripts={{ webgl: await gpuWebGL() }}`            | a context that keeps its state and draws nothing   |
| [WebRTC](#webrtc) in a page                                  | `werift`, and `@libav.js/variant-webm-vp9` for its media | 21 MB and 19 MB | `scripts={{ webRTC: network.webRTC }}`             | operations are refused; without libav.js, no media |
| [AV1](#av1-in-webcodecs) in a page's WebCodecs               | `@libav.js/variant-av1-opus`                             | 32 MB           | nothing: `<Html scripts>` finds it                 | `isConfigSupported` answers false for AV1          |
| [WebTransport](#webtransport-and-http2) in a page            | `quico`                                                  | 2 MB            | `scripts={{ webTransport: network.webTransport }}` | every session fails, as with no network            |
| [HTTP/2](#webtransport-and-http2) for a page                 | `undici`                                                 | 3 MB            | nothing: `HtmlNetwork` finds it                    | HTTP/1.1, before Node 26                           |
| [The Public Suffix List](#cookies-by-the-public-suffix-list) | `tldts`                                                  | 3 MB            | `publicSuffixList()` into a `CookieJar`            | only a top-level domain is a suffix                |
| [JPEG XL](#jpeg-xl-and-hyphenation) images                   | `jxl-oxide-wasm`                                         | 2 MB            | nothing: `<Html>` finds it                         | the image is drawn as a declined one               |
| [`hyphens: auto`](#jpeg-xl-and-hyphenation)                  | `hyphen`                                                 | 9 MB            | nothing: `<Html>` finds it                         | lines break at the soft hyphens a page wrote       |
| [PDF](#components-that-need-a-package)                       | `@embedpdf/pdfium`                                       | 7 MB            | `<Pdf data={bytes} />`                             | `fallback`, `status: 'unavailable'`                |
| [Mermaid](#components-that-need-a-package) diagrams          | `ondine`                                                 | 29 MB           | `<Mermaid source={text} />`                        | the source, as muted code                          |
| [A terminal of its own](#components-that-need-a-package)     | `node-pty` or `@lydell/node-pty`; under Bun, nothing     | 64 MB, or less  | `<Terminal backend="vt" />`                        | `fallback`, `status: 'unavailable'`                |
| [3D and GL maps](#gl-for-a-window)                           | `x11-dri`; on Windows, nothing                           | 1 MB            | `<Canvas>`, `<Map3D>`, `<Map renderer="gl">`       | indirect GLX on X11 for `<Canvas>`, the 2D map     |
| [Lezer grammars](#components-that-need-a-package)            | `@lezer/highlight`, which every grammar brings           | small           | `lezerLanguage({ name, parser })`                  | the built-in languages                             |

The sizes are what each took installed when this page was written.

`katex` (mathematics) and `@xterm/headless` (the terminal's escape sequences)
are optional too, and install by default. There is nothing to do for either
unless you install with `--omit=optional`, which leaves them out.

## Installing one

In an application, install it as you would anything else:

```bash
npm install webgpu
```

In a clone of this repository, most of them are development dependencies and
there already. Three are not, for their size: `webgpu`, `onnxruntime-node` and
`node-pty` (`@lydell/node-pty` stands in for the last). Add those without
touching `package.json`, **all in one command**, since npm takes out what an
earlier `--no-save` put in:

```bash
npm install --no-save -D webgpu onnxruntime-node
```

`-D` matters: they are declared as optional peers here, and without it npm
installs nothing and says nothing of it.

The `scripts` features need Node started with `--experimental-vm-modules`, as
a document's scripts do; without it none run.

## Trying one in the example browser

The quickest look at most of them is the example browser, which hands a page
whatever is installed: WebGPU, WebNN, WebGL, WebRTC, WebTransport, HTTP/2, the
Public Suffix List, JPEG XL and hyphenation. It is on npm as `bradawl`, and
[its README](../packages/browser/README.md) says how to add one of these
packages to an `npx` run. From a clone:

```bash
npm run examples:browser -- https://example.com
```

`BROWSER_WEBGPU=0` keeps WebGPU from its pages, and `BROWSER_WEBNN=0` WebNN.

What a page finds says whether it worked: `'gpu' in navigator`, or
`'ml' in navigator`, in the page's own script.

## WebGPU

`dawnWebGPU()` is Dawn, Chrome's WebGPU, from the `webgpu` package. It runs on
Metal, Vulkan or Direct3D 12 with a device of its own, so it does not matter
which backend the window is on.

```bash
npm install webgpu
```

```tsx
// webgpu.tsx: node --import tsx --experimental-vm-modules webgpu.tsx
import React from 'react';
import { createRoot } from 'react-x11';
import { Html, dawnWebGPU } from '@react-x11/components/html';

const PAGE = `<!doctype html>
<canvas id="c" width="320" height="200"></canvas>
<p id="out">no navigator.gpu</p>
<script type="module">
  const adapter = await navigator.gpu?.requestAdapter();
  if (adapter) {
    const device = await adapter.requestDevice();
    const context = c.getContext('webgpu');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format });
    const module = device.createShaderModule({
      code: \`
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
          const at = array(vec2f(0, 0.8), vec2f(-0.8, -0.8), vec2f(0.8, -0.8));
          return vec4f(at[i], 0, 1);
        }
        @fragment fn fs() -> @location(0) vec4f { return vec4f(1, 0.4, 0.7, 1); }\`,
    });
    const pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module },
      fragment: { module, targets: [{ format }] },
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: [0.1, 0.1, 0.2, 1],
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    pass.setPipeline(pipeline);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    out.textContent = 'drawn by ' + (adapter.info.device || adapter.info.vendor);
  }
</script>`;

const webgpu = (await dawnWebGPU()) ?? undefined;
const root = await createRoot();
root.render(
  <window title="WebGPU" width={360} height={280}>
    <Html
      source={PAGE}
      partial={false}
      baseUrl="https://example.test/"
      scripts={{ webgpu }}
    />
  </window>,
);
```

**`partial={false}` says the document is whole.** Module scripts wait for the end
of the document, and `<Html>` takes a `source` for one still arriving until it is
told otherwise.

**The page has to be a secure context**, so `baseUrl` is `https:` or a
loopback host's. What it cannot do yet: WebGPU in a worker or on an
`OffscreenCanvas`, `importExternalTexture`, and a WebGPU canvas read back or
drawn into a 2d one. A canvas shows its frame a frame late, being read back
from the GPU. [Html](components/html.md) and [the design](prd-webgpu.md) have
the rest.

## WebNN

`onnxWebNN()` runs a page's neural networks on ONNX Runtime, on a thread of its
own. There is a build for macOS on Apple silicon, and for Linux and Windows on
x64 and arm64; on an Intel Mac it answers null and a page has no
`navigator.ml`.

```bash
npm install onnxruntime-node
```

```tsx
// webnn.tsx: node --import tsx --experimental-vm-modules webnn.tsx
import React from 'react';
import { createRoot } from 'react-x11';
import { Html, onnxWebNN } from '@react-x11/components/html';

const PAGE = `<!doctype html>
<p id="out">no navigator.ml</p>
<script type="module">
  if (navigator.ml) {
    const context = await navigator.ml.createContext();
    const builder = new MLGraphBuilder(context);
    const shape = [2, 2];
    const a = builder.input('a', { dataType: 'float32', shape });
    const b = builder.input('b', { dataType: 'float32', shape });
    const graph = await builder.build({ product: builder.matmul(a, b) });
    const tensor = (usage) =>
      context.createTensor({ dataType: 'float32', shape, ...usage });
    const [x, y, product] = await Promise.all([
      tensor({ writable: true }),
      tensor({ writable: true }),
      tensor({ readable: true }),
    ]);
    context.writeTensor(x, new Float32Array([1, 2, 3, 4]));
    context.writeTensor(y, new Float32Array([5, 6, 7, 8]));
    context.dispatch(graph, { a: x, b: y }, { product });
    const result = new Float32Array(await context.readTensor(product));
    out.textContent = 'the product is ' + result.join(', ');
  }
</script>`;

const webnn = (await onnxWebNN()) ?? undefined;
const root = await createRoot();
root.render(
  <window title="WebNN" width={360} height={120}>
    <Html
      source={PAGE}
      partial={false}
      baseUrl="https://example.test/"
      scripts={{ webnn }}
    />
  </window>,
);
```

It prints `19, 22, 43, 50`. It needs a secure context, as WebGPU does.

**It runs on the CPU unless you name something else**, whatever the page asks
for: `onnxWebNN({ providers: ['coreml', 'cpu'] })` tries Core ML first. Only the
CPU has been run through the web platform tests, and only on Apple silicon.
[Html](components/html.md#over-onnx-runtime) lists the options.

## WebGL

```bash
npm install x11-dri
```

```tsx
import { Html, gpuWebGL } from '@react-x11/components/html';

const webgl = (await gpuWebGL()) ?? undefined;
<Html source={source} partial={false} scripts={{ webgl }} />;
```

macOS and Linux; there is no build for Windows, and only the Mac's has been
run. With no seam a page still gets a context, since every browser has one: it
answers what it is asked and draws nothing.

## Before you hand a page a GPU or a model

WebGPU, WebGL and WebNN run native code in your application's process, with no
sandbox round it. Dawn validates every WebGPU call. **WebGL does not**: a page's
shaders reach the driver as they are written. Hand these to pages you would run
a program from, and leave them out for the rest.

## WebRTC

```bash
npm install werift @libav.js/variant-webm-vp9
```

`werift` makes the connections and the data channels, on Node 22 and later and
on Bun. `@libav.js/variant-webm-vp9` codes Opus, VP8 and VP9: without it a page
connects, and its remote tracks stay muted.

```tsx
import React, { useMemo } from 'react';
import { useApp } from 'react-x11';
import {
  Html,
  HtmlNetwork,
  coreMediaDevices,
} from '@react-x11/components/html';

const network = new HtmlNetwork();

function Page({ url, source }: { url: string; source: string }) {
  const app = useApp();
  const mediaDevices = useMemo(() => coreMediaDevices(app), [app]);
  return (
    <Html
      source={source}
      partial={false}
      baseUrl={url}
      onResource={network.resources(url)}
      scripts={{
        fetch: network.fetcher(url),
        webRTC: network.webRTC,
        mediaDevices,
      }}
    />
  );
}
```

`mediaDevices` is a seam of its own: the machine's cameras, microphones and
screen, which a call needs and a data channel does not.

## AV1 in WebCodecs

```bash
npm install @libav.js/variant-av1-opus
```

A page's `VideoEncoder` and `VideoDecoder` code AV1 with it, at 8 bits. It is
libaom in WebAssembly, on the thread VP8, VP9 and Opus are coded on, and loaded
only when a page opens a codec of AV1; those three still need
`@libav.js/variant-webm-vp9`, and either package works without the other. A
page's calls and its `MediaRecorder` do not use it.

## WebTransport and HTTP/2

```bash
npm install quico undici
```

`quico` is QUIC and HTTP/3 in JavaScript, so it runs wherever Node or Bun does.
A page's sessions go over it once the seam is handed on, as `webRTC` is above:
`webTransport: network.webTransport`.

`undici` needs no seam. `HtmlNetwork` offers HTTP/2 to every `https:` server
once undici 8.3 or later is installed, and to `wss:` ones from 8.11.2, on Node
22.19 and later. `new HtmlNetwork({ http2: false })` turns it off. Bun stays
with its own `fetch`.

## Cookies by the Public Suffix List

```bash
npm install tldts
```

```ts
import {
  CookieJar,
  HtmlNetwork,
  publicSuffixList,
} from '@react-x11/components/html';

const cookies = new CookieJar({
  publicSuffix: (await publicSuffixList()) ?? undefined,
});
const network = new HtmlNetwork({ cookies });
```

Without it `Domain=co.uk` is a domain like any other, and one site can set a
cookie every site under it reads.

## JPEG XL and hyphenation

```bash
npm install jxl-oxide-wasm hyphen
```

Neither needs a line of code. A JPEG XL draws in any `<Html>`, its first frame,
and `<source type="image/jxl">` is chosen. `hyphens: auto` breaks words by TeX's
patterns, in an element whose language is known (`<p lang="en">`), and only where
ntk sets the text: X11 and Wayland, not macOS or Windows yet.

## GL for a window

`<Canvas>` from [Three](components/three.md), [`<Map3D>`](components/map3d.md)
and the GL renderers of [`<Map>`](components/maps.md) and
[`<Flow>`](components/flow.md) draw through react-x11's `<glarea>`. On macOS,
Wayland and X11 that is `x11-dri`; on Windows it is part of react-x11's own
bridge.

On X11 it has to be asked for as well, since the default there is indirect GLX,
which has no shaders:

```tsx
const root = await createRoot({ glPolicy: 'auto' });
```

`NTK_GL_POLICY=auto` does the same for one run. `useSupports('shaders')` says
whether it worked.

## Components that need a package

| Component                                                   | Try it                                                    |
| ----------------------------------------------------------- | --------------------------------------------------------- |
| [`<Pdf>`](components/pdf.md)                                | `npm install @embedpdf/pdfium`                            |
| [`<Mermaid>`](components/mermaid.md), and Markdown's fences | `npm install ondine`                                      |
| [`<Terminal backend="vt">`](components/terminal.md)         | `npm install node-pty`, or `@lydell/node-pty`             |
| [Lezer languages](components/code-language.md)              | `npm install @lezer/javascript`, or any `@lezer/` grammar |

In this repository, `npm run examples:pdf`, `npm run examples:mermaid` and
`npm run examples:terminal-vt` run the first three.

## Programs rather than packages

Two components run what is installed on the machine, found on `PATH`:

- [`<MediaPlayer>`](components/media-player.md): **mpv** or **VLC** on X11, or
  **ffmpeg** on every backend, silent.
- [`<Terminal>`](components/terminal.md): **xterm**, **urxvt** or
  **alacritty** on X11, before it falls back to its own.

With none, `status` is `'unavailable'` and `fallback` shows.
