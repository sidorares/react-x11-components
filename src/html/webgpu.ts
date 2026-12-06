// A page's WebGPU: the seam a page's `navigator.gpu` runs on
// (`HtmlScripts.webgpu`), and `dawnWebGPU`, which is Dawn's own `webgpu`
// package behind it. With no seam a page has no `navigator.gpu`, which is what
// Firefox on Linux answers and what a page that uses WebGPU is written to
// survive (`docs/prd-webgpu.md`).
//
// **The seam is the standard `GPU` interface.** Anything shaped like
// `navigator.gpu` in the host's realm will do: Dawn's under Node and Bun,
// `wgpu-bun`'s, a runtime's own one day. The page's realm never holds it: it
// has classes of its own that record what a page does, and the host replays
// that on this (`scripts/gpu.ts`).
//
// **`webgpu` is optional, its types are ours, and it is asked for by a name
// the compiler cannot see**, as `x11-dri` is in `webgl.ts`: an app that did not
// install it can still type-check against this package, and `dawnWebGPU`
// answers null. It is 137 MB, every platform's build in one tarball, and never
// installed for anyone.
//
// **The engine brings its own device.** None of core's backends has a GPU API
// WebGPU could stand on, so Dawn opens Metal, Vulkan or D3D12 in the page's
// process and a canvas's frame is read back into its pixels. Whether a page has
// WebGPU is a fact about the machine running it, not about the display.

/** As much of WebGPU's `GPU` as the host reads: an object shaped like
 *  `navigator.gpu`, its adapters, devices and everything they make are
 *  handled structurally (`scripts/gpu.ts`). */
export interface HtmlWebGPU {
  requestAdapter(options?: unknown): Promise<unknown>;
  getPreferredCanvasFormat?(): string;
  readonly wgslLanguageFeatures?: Iterable<string>;
}

interface DawnModule {
  create(flags: string[]): HtmlWebGPU;
}

/**
 * Dawn's WebGPU, from the `webgpu` package, or null where it is not
 * installed or will not load. `flags` are Dawn's (`backend=null` validates and
 * draws nothing, which a test of the facade with no GPU wants).
 */
export async function dawnWebGPU(
  flags: string[] = [],
): Promise<HtmlWebGPU | null> {
  try {
    const name = 'webgpu';
    const loaded = (await import(
      /* @vite-ignore */ name
    )) as Partial<DawnModule> & {
      default?: DawnModule;
    };
    const dawn = loaded.create ? (loaded as DawnModule) : loaded.default;
    return dawn ? dawn.create(flags) : null;
  } catch {
    return null;
  }
}
