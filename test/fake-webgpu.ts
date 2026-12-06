// A `GPU` that runs nothing, for the facade's tests on every runtime and every
// machine: what `<Html scripts>` hands a page (`src/html/scripts/webgpu.ts`)
// is held to it, as WebRTC's facade is held to `test/fake-webrtc.ts`. It keeps
// buffers' bytes, so that a write, a copy and a read come back as they would,
// and records every call, so a test can say what reached the engine.

type Any = any;

export interface FakeWebGPU {
  requestAdapter(options?: unknown): Promise<unknown>;
  getPreferredCanvasFormat(): string;
  readonly wgslLanguageFeatures: Set<string>;
  /** Every call that reached an object, as `Class.method`. */
  readonly calls: string[];
  /** A validation error the next `popErrorScope` answers, if any. */
  failNext: string | null;
}

class Thing {
  label = '';
  constructor(
    readonly kind: string,
    readonly calls: string[],
  ) {}
}

class FakeBuffer extends Thing {
  bytes: Uint8Array;
  mapState = 'unmapped';
  constructor(
    calls: string[],
    readonly size: number,
    readonly usage: number,
    mapped: boolean,
  ) {
    super('GPUBuffer', calls);
    this.bytes = new Uint8Array(size);
    if (mapped) this.mapState = 'mapped';
  }
  mapAsync(_mode: number, _offset = 0, _size?: number): Promise<void> {
    this.calls.push('GPUBuffer.mapAsync');
    this.mapState = 'mapped';
    return Promise.resolve();
  }
  getMappedRange(offset = 0, size?: number): ArrayBuffer {
    const end = size === undefined ? this.size : offset + size;
    return sliceView(this.bytes, offset, end);
  }
  unmap(): void {
    this.calls.push('GPUBuffer.unmap');
    this.mapState = 'unmapped';
  }
  destroy(): void {
    this.calls.push('GPUBuffer.destroy');
  }
}

/** The bytes as an `ArrayBuffer` of their own, written back as they change:
 *  the fake keeps a view, since an engine's range is its memory. */
function sliceView(bytes: Uint8Array, start: number, end: number): ArrayBuffer {
  if (start === 0 && end === bytes.byteLength)
    return bytes.buffer as ArrayBuffer;
  const copy = new Uint8Array(end - start);
  copy.set(bytes.subarray(start, end));
  return copy.buffer;
}

const recorder = (kind: string, calls: string[], extra: Any = {}): Any =>
  new Proxy(Object.assign(new Thing(kind, calls), extra), {
    get(target: Any, name: string | symbol) {
      // not a thenable: a promise that resolves to one would wait on it
      if (name in target || typeof name === 'symbol' || name === 'then') {
        return target[name];
      }
      return (..._args: unknown[]) => {
        calls.push(`${kind}.${String(name)}`);
        return undefined;
      };
    },
  });

export function fakeWebGPU(): FakeWebGPU {
  const calls: string[] = [];
  const gpu: FakeWebGPU = {
    calls,
    failNext: null,
    wgslLanguageFeatures: new Set(['readonly_and_readwrite_storage_textures']),
    getPreferredCanvasFormat: () => 'bgra8unorm',
    async requestAdapter() {
      calls.push('GPU.requestAdapter');
      return {
        features: new Set(['float32-filterable']),
        limits: { maxBindGroups: 4, maxBufferSize: 268435456 },
        info: { vendor: 'fake', architecture: 'none', description: 'fake' },
        async requestDevice() {
          calls.push('GPUAdapter.requestDevice');
          return device();
        },
      };
    },
  };
  const device = (): Any => {
    let lostResolve!: (v: unknown) => void;
    const encoder = (): Any => {
      const copies: [FakeBuffer, number, FakeBuffer, number, number][] = [];
      return recorder('GPUCommandEncoder', calls, {
        copyBufferToBuffer(
          a: FakeBuffer,
          ao: number,
          b: FakeBuffer,
          bo: number,
          size: number,
        ) {
          calls.push('GPUCommandEncoder.copyBufferToBuffer');
          copies.push([a, ao, b, bo, size]);
        },
        beginComputePass: () => recorder('GPUComputePassEncoder', calls),
        beginRenderPass: () => recorder('GPURenderPassEncoder', calls),
        finish: () => {
          calls.push('GPUCommandEncoder.finish');
          return { copies };
        },
      });
    };
    const d: Any = recorder('GPUDevice', calls, {
      features: new Set<string>(),
      limits: { maxBindGroups: 4 },
      lost: new Promise((r) => (lostResolve = r)),
      queue: recorder('GPUQueue', calls, {
        writeBuffer(b: FakeBuffer, offset: number, data: ArrayBufferView) {
          calls.push('GPUQueue.writeBuffer');
          b.bytes.set(
            new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
            offset,
          );
        },
        submit(list: Any[]) {
          calls.push('GPUQueue.submit');
          for (const cb of list) {
            for (const [a, ao, b, bo, size] of cb.copies) {
              b.bytes.set(a.bytes.subarray(ao, ao + size), bo);
            }
          }
        },
        onSubmittedWorkDone: () => Promise.resolve(),
      }),
      addEventListener() {},
      createBuffer(desc: Any) {
        calls.push('GPUDevice.createBuffer');
        return new FakeBuffer(
          calls,
          desc.size,
          desc.usage,
          !!desc.mappedAtCreation,
        );
      },
      createCommandEncoder: () => {
        calls.push('GPUDevice.createCommandEncoder');
        return encoder();
      },
      createComputePipeline: () => {
        calls.push('GPUDevice.createComputePipeline');
        return recorder('GPUComputePipeline', calls, {
          getBindGroupLayout: () => recorder('GPUBindGroupLayout', calls),
        });
      },
      pushErrorScope() {
        calls.push('GPUDevice.pushErrorScope');
      },
      popErrorScope() {
        calls.push('GPUDevice.popErrorScope');
        const message = gpu.failNext;
        gpu.failNext = null;
        return Promise.resolve(message ? { message } : null);
      },
      destroy() {
        calls.push('GPUDevice.destroy');
        lostResolve({ reason: 'destroyed', message: '' });
      },
    });
    return d;
  };
  return gpu;
}
