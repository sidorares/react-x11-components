// `<Html scripts>`'s WebGPU (src/html/scripts/webgpu.ts, gpu.ts): a page's
// `navigator.gpu` over a `GPU` the host hands in. Held to a fake engine on
// every machine (`test/fake-webgpu.ts`), and to Dawn's own where the `webgpu`
// package is installed and `REACT_X11_COMPONENTS_WEBGPU=1` says to use it.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Element } from 'domhandler';

import { Html, dawnWebGPU, useHtmlHandle } from '../../src/html/index.js';
import type {
  HtmlHandle,
  HtmlScripts,
  HtmlWebGPU,
} from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { PageGPU } from '../../src/html/scripts/gpu.js';
import { fakeWebGPU } from '../fake-webgpu.js';
import { FONTS, findById, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const PAGE = 'https://example.test/page.html';

interface Page {
  handle: HtmlHandle;
  text(id: string): string;
}

function textOf(node: { children?: unknown[]; data?: string } | null): string {
  if (!node) return '';
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map((n) => textOf(n as never)).join('');
}

async function page(code: string, scripts: HtmlScripts): Promise<Page> {
  let out!: Page;
  function Doc() {
    const handle = useHtmlHandle();
    out = {
      handle,
      text: (id) => textOf(findById(handle.document, id) as never),
    };
    return h(Html, {
      source:
        '<p id="out"></p><script>' +
        'function out(t) { document.getElementById("out").textContent = t; }' +
        code +
        '</script>',
      partial: false,
      ref: handle.ref,
      baseUrl: PAGE,
      scripts,
    });
  }
  await renderX11(
    h(Doc),
    FONTS ? { width: 440, height: 300, fonts: FONTS } : { backend: 'mock' },
  );
  return out;
}

async function said(doc: Page, ms = 8000): Promise<string> {
  const deadline = Date.now() + ms;
  for (;;) {
    await act(() => new Promise((r) => setTimeout(r, 15)));
    const text = doc.text('out');
    if (text || Date.now() > deadline) return text;
  }
}

test('with no engine there is no navigator.gpu, and no webgpu context', async () => {
  const doc = await page(
    'out(["gpu" in navigator, typeof GPUDevice, String(document.createElement("canvas").getContext("webgpu"))].join(" "));',
    {},
  );
  assert.equal(await said(doc), 'false undefined null');
});

test('an adapter and a device are the page’s own, told what the engine has', async () => {
  const gpu = fakeWebGPU();
  const doc = await page(
    '(async function () {' +
      'var a = await navigator.gpu.requestAdapter();' +
      'var d = await a.requestDevice();' +
      'out([navigator.gpu instanceof GPU, a instanceof GPUAdapter, d instanceof GPUDevice, d instanceof EventTarget,' +
      ' d.queue instanceof GPUQueue, a.info.vendor, a.features.has("float32-filterable"), a.limits.maxBindGroups,' +
      ' navigator.gpu.getPreferredCanvasFormat(), navigator.gpu.wgslLanguageFeatures.size,' +
      ' Object.prototype.toString.call(d), GPUBufferUsage.STORAGE].join(" "));' +
      '})().catch(function (e) { out("E " + e.name + " " + e.message + " " + e.stack); });',
    { webgpu: gpu },
  );
  assert.equal(
    await said(doc),
    'true true true true true fake true 4 bgra8unorm 1 [object GPUDevice] 128',
  );
});

test('a write, a copy and a read come back through the engine', async () => {
  const gpu = fakeWebGPU();
  const doc = await page(
    '(async function () {' +
      'var d = await (await navigator.gpu.requestAdapter()).requestDevice();' +
      'var src = d.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, mappedAtCreation: true });' +
      'new Uint32Array(src.getMappedRange()).set([1, 2, 3, 4]);' +
      'src.unmap();' +
      'var dst = d.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });' +
      'd.queue.writeBuffer(src, 4, new Uint32Array([20]));' +
      'var e = d.createCommandEncoder();' +
      'e.copyBufferToBuffer(src, 0, dst, 0, 16);' +
      'd.queue.submit([e.finish()]);' +
      'var before = dst.mapState;' +
      'var p = dst.mapAsync(GPUMapMode.READ);' +
      'var during = dst.mapState;' +
      'await p;' +
      'var range = dst.getMappedRange();' +
      'var r = [before, during, dst.mapState, [...new Uint32Array(range)].join(",")];' +
      'dst.unmap();' +
      'r.push(dst.mapState, range.byteLength);' +
      'try { dst.getMappedRange(); } catch (e) { r.push(e.name); }' +
      'out(r.join(" "));' +
      '})().catch(function (e) { out("E " + e.name + " " + e.message + " " + e.stack); });',
    { webgpu: gpu },
  );
  // a range let go is detached where the runtime can detach one: Node 20 has
  // no `ArrayBuffer.prototype.transfer`, so the page keeps its 16 bytes there
  const detaches =
    typeof (ArrayBuffer.prototype as any).transfer === 'function';
  assert.equal(
    await said(doc),
    `unmapped pending mapped 1,20,3,4 unmapped ${detaches ? 0 : 16} OperationError`,
  );
});

test('an error scope pops what the engine found, as a GPUValidationError', async () => {
  const gpu = fakeWebGPU();
  gpu.failNext = 'Invalid ShaderModule';
  const doc = await page(
    '(async function () {' +
      'var d = await (await navigator.gpu.requestAdapter()).requestDevice();' +
      'd.pushErrorScope("validation");' +
      'var e = await d.popErrorScope();' +
      'var none = await (d.pushErrorScope("validation"), d.popErrorScope());' +
      'out([e instanceof GPUValidationError, e instanceof GPUError, e.message, none].join(" "));' +
      '})().catch(function (e) { out("E " + e.name + " " + e.message + " " + e.stack); });',
    { webgpu: gpu },
  );
  assert.equal(await said(doc), 'true true Invalid ShaderModule ');
  // the push reached the engine before the pop did
  const order = gpu.calls.filter((c) => /ErrorScope/.test(c));
  assert.deepEqual(order.slice(0, 2), [
    'GPUDevice.pushErrorScope',
    'GPUDevice.popErrorScope',
  ]);
});

test('what the engine throws on replay is the device’s uncapturederror', async () => {
  const gpu = fakeWebGPU();
  const doc = await page(
    '(async function () {' +
      'var d = await (await navigator.gpu.requestAdapter()).requestDevice();' +
      'd.onuncapturederror = function (e) { out([e instanceof GPUUncapturedErrorEvent, e.error instanceof GPUValidationError].join(" ")); };' +
      // a texture of a fake that makes none: its view is made of nothing
      'd.createTexture({ size: [4, 4], format: "rgba8unorm", usage: 4 }).createView();' +
      '})().catch(function (e) { out("E " + e.name + " " + e.message + " " + e.stack); });',
    { webgpu: gpu },
  );
  assert.equal(await said(doc), 'true true');
});

test('a destroyed device is lost, as the page sees it', async () => {
  const gpu = fakeWebGPU();
  const doc = await page(
    '(async function () {' +
      'var d = await (await navigator.gpu.requestAdapter()).requestDevice();' +
      'd.lost.then(function (i) { out([i instanceof GPUDeviceLostInfo, i.reason].join(" ")); });' +
      'd.destroy();' +
      '})().catch(function (e) { out("E " + e.name + " " + e.message + " " + e.stack); });',
    { webgpu: gpu },
  );
  assert.equal(await said(doc), 'true destroyed');
});

// --- Dawn, where it is installed ---------------------------------------------

const dawn =
  process.env.REACT_X11_COMPONENTS_WEBGPU === '1' ? await dawnWebGPU() : null;
const withDawn = dawn && SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

withDawn('Dawn runs a page’s compute shader', async () => {
  const doc = await page(
    '(async function () {' +
      'var d = await (await navigator.gpu.requestAdapter()).requestDevice();' +
      'var m = d.createShaderModule({ code: "@group(0) @binding(0) var<storage, read_write> a: array<u32>;' +
      ' @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { a[id.x] = id.x * 2u; }" });' +
      'var p = d.createComputePipeline({ layout: "auto", compute: { module: m, entryPoint: "main" } });' +
      'var b = d.createBuffer({ size: 256 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });' +
      'var r = d.createBuffer({ size: 256 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });' +
      'var g = d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: b } }] });' +
      'var e = d.createCommandEncoder(); var c = e.beginComputePass();' +
      'c.setPipeline(p); c.setBindGroup(0, g); c.dispatchWorkgroups(4); c.end();' +
      'e.copyBufferToBuffer(b, 0, r, 0, 1024); d.queue.submit([e.finish()]);' +
      'await r.mapAsync(GPUMapMode.READ);' +
      'var a = new Uint32Array(r.getMappedRange());' +
      'd.pushErrorScope("validation"); d.createShaderModule({ code: "fn (" });' +
      'var err = await d.popErrorScope();' +
      'out([a[1], a[255], err && err.constructor.name].join(" "));' +
      '})().catch(function (e) { out("E " + e.name + " " + e.message + " " + e.stack); });',
    { webgpu: dawn! },
  );
  assert.equal(await said(doc), '2 510 GPUValidationError');
});

withDawn(
  'Dawn’s presented frame is the canvas’s pixels, straight RGBA',
  async () => {
    const pixels = new Map<Element, Uint8ClampedArray>();
    const canvas = new Element('canvas', {});
    let told: (() => void) | null = null;
    const landed = new Promise<void>((r) => (told = r));
    const entries: [string, unknown[]][] = [];
    const host = new PageGPU({
      webgpu: () => dawn as HtmlWebGPU,
      pixels: (el, w, hgt) => {
        const p = new Uint8ClampedArray(w * hgt * 4);
        pixels.set(el, p);
        return p;
      },
      drawn: () => told?.(),
      element: (id) => (id === 7 ? canvas : null),
      tell: (entry, value) => entries.push([entry, value]),
    });
    const asked = (id: number, request: unknown[]): Promise<unknown> => {
      host.ask(id, JSON.stringify(request));
      return new Promise((resolve, reject) => {
        const look = (): void => {
          const found = entries.find(([e, v]) => e === '__gpu' && v[0] === id);
          if (!found) return void setTimeout(look, 5);
          const [, ok, value] = found[1];
          if (ok) resolve(value);
          else reject(new Error(`${value}`));
        };
        look();
      });
    };
    assert.ok(await asked(1, ['adapter', 1, {}]));
    await asked(2, ['device', 1, 2, 3, {}]);
    const code =
      '@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {' +
      ' let p = array(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3)); return vec4f(p[i], 0, 1); }' +
      ' @fragment fn fs() -> @location(0) vec4f { return vec4f(1, 0.5, 0, 1); }';
    host.run(
      JSON.stringify([
        ['cfg', 10, 2, 'bgra8unorm', 0x10, 'opaque'],
        ['n', 4, 2, 'createShaderModule', [{ code }]],
        [
          'n',
          5,
          2,
          'createRenderPipeline',
          [
            {
              layout: 'auto',
              vertex: { module: { $o: 4 } },
              fragment: {
                module: { $o: 4 },
                targets: [{ format: 'bgra8unorm' }],
              },
            },
          ],
        ],
        ['ct', 11, 10, 8, 6],
        ['n', 12, 11, 'createView', []],
        ['n', 13, 2, 'createCommandEncoder', []],
        [
          'n',
          14,
          13,
          'beginRenderPass',
          [
            {
              colorAttachments: [
                {
                  view: { $o: 12 },
                  loadOp: 'clear',
                  storeOp: 'store',
                  clearValue: [0, 0, 0, 1],
                },
              ],
            },
          ],
        ],
        ['c', 14, 'setPipeline', [{ $o: 5 }]],
        ['c', 14, 'draw', [3]],
        ['c', 14, 'end', []],
        ['n', 15, 13, 'finish', []],
        ['c', 3, 'submit', [[{ $o: 15 }]]],
        ['present', 10, 11, 7],
      ]),
    );
    await landed;
    const frame = pixels.get(canvas)!;
    assert.equal(frame.length, 8 * 6 * 4);
    assert.deepEqual([...frame.slice(0, 4)], [255, 128, 0, 255]);
    assert.equal(host.opaque(canvas), true);
    host.dispose();
  },
);
