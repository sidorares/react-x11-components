// WebGPU, as a page's scripts see it: `navigator.gpu`, the interfaces of
// WebGPU, and a `<canvas>`'s `webgpu` context, of the page's own classes, over
// an engine the host hands in (`HtmlScripts.webgpu`, `src/html/webgpu.ts`).
// `docs/prd-webgpu.md` is the design.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the engine
// hands it to the context through `Function.prototype.toString()`, so it
// closes over nothing, and `installDom` is handed it and calls it.
//
// The line between this and the host (`gpu.ts`) is WebGPU's own: this is the
// **content timeline**, and the host is the device and queue timelines. A
// `create…` answers at once with an object this realm numbers, and the host
// makes the engine's under the same number as it replays the queue of what the
// page did, which goes once a task, or ahead of anything asked of the engine.
// A validation error is the engine's, reported later through an error scope or
// `uncapturederror`, as the specification has it: nothing here validates past
// what a page reads synchronously (`mapState`, a buffer's size).
//
// **Nothing but primitives crosses.** A page's object is `{ $o: number }` on the
// wire, bytes `{ $b: base64, $t: tag }`, and what comes back is made here: the
// engine's objects are the host's, and a page that reached one would have the
// host's `Function`.
//
// **With no engine there is no `navigator.gpu`** (`available` false), which is
// what Firefox on Linux answers, and what a page that uses WebGPU tests for.

/** What `installDom` hands this. */
export interface WebGPUDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown, d?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  DOMException: unknown;
  EventTarget: unknown;
  Event: unknown;
  bytesOfBase64(text: string): Uint8Array;
  base64OfBytes(bytes: Uint8Array): string;
  /** The canvas as the host numbers it: null for one that is no element. */
  canvasId(canvas: unknown): number | null;
  /** A source's pixels, straight RGBA, for `copyExternalImageToTexture`. */
  pixelsOf(
    source: unknown,
  ): { width: number; height: number; data: Uint8Array } | null;
}

/** What `installDom` has of this. */
export interface WebGPUInternals {
  /** Whether the host has an engine: with none, no `navigator.gpu`. */
  available: boolean;
  /** `navigator.gpu`. */
  gpu: unknown;
  /** The interfaces, for the global. */
  classes: Record<string, unknown>;
  /** A canvas's `webgpu` context. */
  context(canvas: unknown): unknown;
}

// the page's, as `dom.ts`'s are: this runs in its context
declare const queueMicrotask: (fn: () => void) => void;

export function installWebGPU(deps: WebGPUDeps): WebGPUInternals {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const call: Any = D.call;
  const entry: Any = D.entry;
  const input: Any = D.input;
  const DOMException: Any = D.DOMException;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;

  // taken before any page code runs
  const P: Any = Promise;
  const stringify: Any = JSON.stringify;
  const parse: Any = JSON.parse;
  const isView: Any = ArrayBuffer.isView;
  const isArray: Any = Array.isArray;
  const freeze: Any = Object.freeze;
  const defineProperty: Any = Object.defineProperty;
  const getPrototypeOf: Any = Object.getPrototypeOf;
  const iterator: Any = Symbol.iterator;
  const tagOf: Any = Object.getOwnPropertyDescriptor(
    getPrototypeOf(Uint8Array.prototype),
    Symbol.toStringTag,
  )!.get;
  const TOKEN = Symbol('webgpu');

  const told = (() => {
    try {
      const answer = call('gpu', 'has');
      return typeof answer === 'string' && answer ? parse(answer) : null;
    } catch {
      return null;
    }
  })();

  // --- the slots ----------------------------------------------------------------

  /** What this realm keeps of each object: its number and its state on the
   *  content timeline. */
  const S = new WeakMap<object, Any>();
  const slot = (o: Any, where: string): Any => {
    const s = o !== null && typeof o === 'object' ? S.get(o) : undefined;
    if (!s) throw new TypeError(`${where}: Illegal invocation`);
    return s;
  };
  let ids = 0;
  const made = (Class: Any, extra: Any = {}): Any => {
    const o = new Class(TOKEN);
    ids += 1;
    S.set(o, { id: ids, label: '', ...extra });
    return o;
  };

  // --- what crosses -------------------------------------------------------------

  /** A value as the host revives it (`gpu.ts`'s `revive`). */
  const enc = (v: Any): Any => {
    if (v === undefined) return { $u: 1 };
    if (v === null || typeof v !== 'object') {
      return typeof v === 'function' ? null : v;
    }
    const s = S.get(v);
    if (s) return { $o: s.id };
    if (v instanceof ArrayBuffer) {
      return { $b: D.base64OfBytes(new Uint8Array(v)), $t: 'ArrayBuffer' };
    }
    if (isView(v)) {
      const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      return { $b: D.base64OfBytes(bytes), $t: tagOf.call(v) ?? 'DataView' };
    }
    if (isArray(v)) return v.map(enc);
    if (typeof v[iterator] === 'function' && !(v instanceof GPUBuffer)) {
      const out: Any[] = [];
      for (const item of v) out.push(enc(item));
      return out;
    }
    const out: Any = {};
    for (const name in v) {
      const value = v[name];
      if (value !== undefined) out[name] = enc(value);
    }
    return out;
  };

  /** What the page did, in order, sent once a task or ahead of an ask. */
  let queue: Any[] = [];
  let scheduled = false;
  const flush = (): void => {
    scheduled = false;
    if (!queue.length) return;
    const sent = queue;
    queue = [];
    call('gpu', 'run', stringify(sent));
  };
  const post = (command: Any[]): void => {
    queue.push(command);
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(flush);
    }
  };

  /** What the engine answers later, by the number it was asked under. */
  const pending = new Map<number, [Any, Any]>();
  let asks = 0;
  const ask = (request: Any[]): Any =>
    new P((resolve: Any, reject: Any) => {
      flush();
      asks += 1;
      const id = asks;
      pending.set(id, [resolve, reject]);
      try {
        call('gpu', 'ask', id, stringify(request));
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  entry('__gpu', () => {
    const [id, ok, value] = input() as [number, boolean, Any];
    const settle = pending.get(id);
    if (!settle) return false;
    pending.delete(id);
    settle[ok ? 0 : 1](value);
    return true;
  });

  // --- the interfaces -----------------------------------------------------------

  const illegal = (token: Any): void => {
    if (token !== TOKEN) throw new TypeError('Illegal constructor');
  };
  const tag = (Class: Any, name: string): void => {
    defineProperty(Class.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  };
  const method = (Class: Any, name: string, fn: Any): void => {
    defineProperty(fn, 'name', { value: name });
    defineProperty(Class.prototype, name, {
      value: fn,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  };
  const getter = (Class: Any, name: string, get: Any, set?: Any): void => {
    defineProperty(Class.prototype, name, {
      get,
      set,
      enumerable: true,
      configurable: true,
    });
  };
  /** Methods that only tell the engine something. */
  const commands = (Class: Any, names: string[]): void => {
    for (const name of names) {
      method(Class, name, function (this: Any, ...args: Any[]) {
        const s = slot(this, `Failed to execute '${name}'`);
        post(['c', s.id, name, enc(args)]);
      });
    }
  };
  /** Methods that make an object of `Result`'s. */
  const makers = (Class: Any, entries: [string, Any, Any?][]): void => {
    for (const [name, Result, extra] of entries) {
      method(Class, name, function (this: Any, ...args: Any[]) {
        const s = slot(this, `Failed to execute '${name}'`);
        const o = made(Result, {
          device: s.device ?? s.id,
          ...(extra ? extra(args[0] ?? {}, s) : {}),
        });
        post(['n', S.get(o).id, s.id, name, enc(args)]);
        return o;
      });
    }
  };
  /** `label`, on every object a device makes. */
  const labelled = (Class: Any): void => {
    getter(
      Class,
      'label',
      function (this: Any) {
        return slot(this, 'label').label;
      },
      function (this: Any, v: Any) {
        const s = slot(this, 'label');
        s.label = `${v}`;
        post(['s', s.id, 'label', s.label]);
      },
    );
  };
  const iface = (name: string, Base: Any = Object): Any => {
    const Class =
      Base === Object
        ? {
            [name]: class {
              constructor(token?: Any) {
                illegal(token);
              }
            },
          }[name]
        : {
            [name]: class extends Base {
              constructor(token?: Any) {
                illegal(token);
                super();
              }
            },
          }[name];
    tag(Class, name);
    return Class;
  };

  /** A set-like of strings (`GPUSupportedFeatures`, `WGSLLanguageFeatures`). */
  const setlike = (name: string): Any => {
    const Class = iface(name);
    const items = (o: Any): Set<string> => slot(o, name).items;
    getter(Class, 'size', function (this: Any) {
      return items(this).size;
    });
    method(Class, 'has', function (this: Any, v: Any) {
      return items(this).has(`${v}`);
    });
    for (const m of ['keys', 'values', 'entries'] as const) {
      method(Class, m, function (this: Any) {
        return items(this)[m]();
      });
    }
    method(Class, 'forEach', function (this: Any, fn: Any, that?: Any) {
      for (const v of items(this)) fn.call(that, v, v, this);
    });
    defineProperty(Class.prototype, iterator, {
      value: Class.prototype.values,
      writable: true,
      configurable: true,
    });
    return Class;
  };
  const GPUSupportedFeatures = setlike('GPUSupportedFeatures');
  const WGSLLanguageFeatures = setlike('WGSLLanguageFeatures');
  const features = (Class: Any, list: string[]): Any => {
    const o = new Class(TOKEN);
    S.set(o, { items: new Set(list) });
    return o;
  };

  const LIMIT_NAMES = [
    'maxTextureDimension1D',
    'maxTextureDimension2D',
    'maxTextureDimension3D',
    'maxTextureArrayLayers',
    'maxBindGroups',
    'maxBindGroupsPlusVertexBuffers',
    'maxBindingsPerBindGroup',
    'maxDynamicUniformBuffersPerPipelineLayout',
    'maxDynamicStorageBuffersPerPipelineLayout',
    'maxSampledTexturesPerShaderStage',
    'maxSamplersPerShaderStage',
    'maxStorageBuffersPerShaderStage',
    'maxStorageTexturesPerShaderStage',
    'maxUniformBuffersPerShaderStage',
    'maxUniformBufferBindingSize',
    'maxStorageBufferBindingSize',
    'minUniformBufferOffsetAlignment',
    'minStorageBufferOffsetAlignment',
    'maxVertexBuffers',
    'maxBufferSize',
    'maxVertexAttributes',
    'maxVertexBufferArrayStride',
    'maxInterStageShaderVariables',
    'maxColorAttachments',
    'maxColorAttachmentBytesPerSample',
    'maxComputeWorkgroupStorageSize',
    'maxComputeInvocationsPerWorkgroup',
    'maxComputeWorkgroupSizeX',
    'maxComputeWorkgroupSizeY',
    'maxComputeWorkgroupSizeZ',
    'maxComputeWorkgroupsPerDimension',
  ];
  const GPUSupportedLimits = iface('GPUSupportedLimits');
  for (const name of LIMIT_NAMES) {
    getter(GPUSupportedLimits, name, function (this: Any) {
      return slot(this, name).values[name];
    });
  }
  const limits = (values: Any): Any => {
    const o = new GPUSupportedLimits(TOKEN);
    S.set(o, { values: values ?? {} });
    return o;
  };

  const INFO_NAMES = [
    'vendor',
    'architecture',
    'device',
    'description',
    'subgroupMinSize',
    'subgroupMaxSize',
    'isFallbackAdapter',
  ];
  const GPUAdapterInfo = iface('GPUAdapterInfo');
  for (const name of INFO_NAMES) {
    getter(GPUAdapterInfo, name, function (this: Any) {
      return slot(this, name).values[name];
    });
  }
  const info = (values: Any): Any => {
    const o = new GPUAdapterInfo(TOKEN);
    S.set(o, { values: values ?? {} });
    return o;
  };

  // errors
  const GPUError = iface('GPUError');
  getter(GPUError, 'message', function (this: Any) {
    return slot(this, 'message').message;
  });
  const errorKind = (name: string): Any => {
    const Class = {
      [name]: class extends GPUError {
        constructor(message: Any) {
          super(TOKEN);
          S.set(this, { message: `${message}` });
        }
      },
    }[name];
    tag(Class, name);
    return Class;
  };
  const GPUValidationError = errorKind('GPUValidationError');
  const GPUOutOfMemoryError = errorKind('GPUOutOfMemoryError');
  const GPUInternalError = errorKind('GPUInternalError');
  const errorFrom = (e: Any): Any => {
    if (!e) return null;
    const Class =
      e.type === 'out-of-memory'
        ? GPUOutOfMemoryError
        : e.type === 'internal'
          ? GPUInternalError
          : GPUValidationError;
    return new Class(e.message ?? '');
  };
  class GPUPipelineError extends DOMException {
    reason: string;
    constructor(message: Any = '', options: Any = {}) {
      super(`${message}`, 'GPUPipelineError');
      this.reason = `${options?.reason ?? 'validation'}`;
    }
  }
  tag(GPUPipelineError, 'GPUPipelineError');
  class GPUUncapturedErrorEvent extends Event {
    error: Any;
    constructor(type: Any, init: Any = {}) {
      super(type, init);
      this.error = init.error;
    }
  }
  tag(GPUUncapturedErrorEvent, 'GPUUncapturedErrorEvent');
  const GPUDeviceLostInfo = iface('GPUDeviceLostInfo');
  for (const name of ['reason', 'message']) {
    getter(GPUDeviceLostInfo, name, function (this: Any) {
      return slot(this, name)[name];
    });
  }
  const GPUCompilationMessage = iface('GPUCompilationMessage');
  for (const name of [
    'message',
    'type',
    'lineNum',
    'linePos',
    'offset',
    'length',
  ]) {
    getter(GPUCompilationMessage, name, function (this: Any) {
      return slot(this, name)[name];
    });
  }
  const GPUCompilationInfo = iface('GPUCompilationInfo');
  getter(GPUCompilationInfo, 'messages', function (this: Any) {
    return slot(this, 'messages').messages;
  });

  // --- the objects a device makes -----------------------------------------------

  const GPUQueue = iface('GPUQueue');
  const GPUBuffer = iface('GPUBuffer');
  const GPUTexture = iface('GPUTexture');
  const GPUTextureView = iface('GPUTextureView');
  const GPUExternalTexture = iface('GPUExternalTexture');
  const GPUSampler = iface('GPUSampler');
  const GPUBindGroupLayout = iface('GPUBindGroupLayout');
  const GPUBindGroup = iface('GPUBindGroup');
  const GPUPipelineLayout = iface('GPUPipelineLayout');
  const GPUShaderModule = iface('GPUShaderModule');
  const GPUComputePipeline = iface('GPUComputePipeline');
  const GPURenderPipeline = iface('GPURenderPipeline');
  const GPUCommandEncoder = iface('GPUCommandEncoder');
  const GPUCommandBuffer = iface('GPUCommandBuffer');
  const GPUComputePassEncoder = iface('GPUComputePassEncoder');
  const GPURenderPassEncoder = iface('GPURenderPassEncoder');
  const GPURenderBundleEncoder = iface('GPURenderBundleEncoder');
  const GPURenderBundle = iface('GPURenderBundle');
  const GPUQuerySet = iface('GPUQuerySet');
  for (const Class of [
    GPUQueue,
    GPUBuffer,
    GPUTexture,
    GPUTextureView,
    GPUExternalTexture,
    GPUSampler,
    GPUBindGroupLayout,
    GPUBindGroup,
    GPUPipelineLayout,
    GPUShaderModule,
    GPUComputePipeline,
    GPURenderPipeline,
    GPUCommandEncoder,
    GPUCommandBuffer,
    GPUComputePassEncoder,
    GPURenderPassEncoder,
    GPURenderBundleEncoder,
    GPURenderBundle,
    GPUQuerySet,
  ]) {
    labelled(Class);
  }

  // GPUBuffer: its size and usage, and its mapping, are the content
  // timeline's: what a mapped range holds is this realm's until `unmap`
  // hands what was written to the host.
  for (const name of ['size', 'usage']) {
    getter(GPUBuffer, name, function (this: Any) {
      return slot(this, name)[name];
    });
  }
  getter(GPUBuffer, 'mapState', function (this: Any) {
    return slot(this, 'mapState').mapState;
  });
  const MAP_READ = 1;
  const MAP_WRITE = 2;
  method(
    GPUBuffer,
    'mapAsync',
    function (this: Any, mode: Any, offset: Any = 0, size?: Any) {
      const s = slot(this, "Failed to execute 'mapAsync' on 'GPUBuffer'");
      if (s.mapState !== 'unmapped' || s.destroyed) {
        flush();
        return P.reject(
          new DOMException(
            "Failed to execute 'mapAsync' on 'GPUBuffer': Buffer is already mapped or pending.",
            'OperationError',
          ),
        );
      }
      const at = Number(offset);
      const length =
        size === undefined ? Math.max(0, s.size - at) : Number(size);
      s.mapState = 'pending';
      const attempt = (s.attempt = (s.attempt ?? 0) + 1);
      return ask(['map', s.id, Number(mode), at, length]).then(
        (bytes: string) => {
          if (s.attempt !== attempt) {
            throw new DOMException('Mapping was aborted.', 'AbortError');
          }
          s.mapState = 'mapped';
          s.mapped = {
            mode: Number(mode),
            offset: at,
            data: D.bytesOfBase64(bytes),
            ranges: [],
          };
        },
        (message: Any) => {
          if (s.attempt === attempt) s.mapState = 'unmapped';
          throw new DOMException(`${message}`, 'OperationError');
        },
      );
    },
  );
  method(
    GPUBuffer,
    'getMappedRange',
    function (this: Any, offset: Any = 0, size?: Any) {
      const what = "Failed to execute 'getMappedRange' on 'GPUBuffer'";
      const s = slot(this, what);
      const m = s.mapped;
      if (s.mapState !== 'mapped' || !m) {
        throw new DOMException(
          `${what}: Buffer is not mapped.`,
          'OperationError',
        );
      }
      const at = Number(offset);
      const end = m.offset + m.data.length;
      const length = size === undefined ? Math.max(0, end - at) : Number(size);
      if (at < m.offset || at + length > end || at % 8 || length % 4) {
        throw new DOMException(
          `${what}: The range is outside the mapped range or misaligned.`,
          'OperationError',
        );
      }
      for (const r of m.ranges) {
        if (at < r.at + r.buffer.byteLength && r.at < at + length) {
          throw new DOMException(
            `${what}: The range overlaps one already got.`,
            'OperationError',
          );
        }
      }
      const out = new ArrayBuffer(length);
      new Uint8Array(out).set(
        m.data.subarray(at - m.offset, at - m.offset + length),
      );
      m.ranges.push({ at, buffer: out });
      return out;
    },
  );
  const unmapped = (s: Any): void => {
    const m = s.mapped;
    s.attempt = (s.attempt ?? 0) + 1;
    s.mapState = 'unmapped';
    s.mapped = null;
    if (!m) return;
    for (const r of m.ranges) {
      if (m.mode & MAP_WRITE && r.buffer.byteLength) {
        post(['w', s.id, r.at, D.base64OfBytes(new Uint8Array(r.buffer))]);
      }
      // a range a page holds is detached as it is let go
      try {
        r.buffer.transfer?.();
      } catch {}
    }
  };
  method(GPUBuffer, 'unmap', function (this: Any) {
    const s = slot(this, "Failed to execute 'unmap' on 'GPUBuffer'");
    unmapped(s);
    post(['c', s.id, 'unmap', []]);
  });
  method(GPUBuffer, 'destroy', function (this: Any) {
    const s = slot(this, "Failed to execute 'destroy' on 'GPUBuffer'");
    unmapped(s);
    s.destroyed = true;
    post(['c', s.id, 'destroy', []]);
  });

  // GPUTexture
  for (const name of [
    'width',
    'height',
    'depthOrArrayLayers',
    'mipLevelCount',
    'sampleCount',
    'dimension',
    'format',
    'usage',
    'textureBindingViewDimension',
  ]) {
    getter(GPUTexture, name, function (this: Any) {
      return slot(this, name)[name];
    });
  }
  makers(GPUTexture, [['createView', GPUTextureView]]);
  commands(GPUTexture, ['destroy']);
  const textureShape = (d: Any): Any => {
    const size = d?.size ?? [];
    const array = isArray(size) || typeof size[iterator] === 'function';
    const list = array ? [...size] : [];
    return {
      width: Number(array ? list[0] : size.width) || 0,
      height: Number((array ? list[1] : size.height) ?? 1) || 1,
      depthOrArrayLayers:
        Number((array ? list[2] : size.depthOrArrayLayers) ?? 1) || 1,
      mipLevelCount: Number(d?.mipLevelCount ?? 1),
      sampleCount: Number(d?.sampleCount ?? 1),
      dimension: `${d?.dimension ?? '2d'}`,
      format: `${d?.format}`,
      usage: Number(d?.usage),
    };
  };

  // GPUQuerySet
  for (const name of ['type', 'count']) {
    getter(GPUQuerySet, name, function (this: Any) {
      return slot(this, name)[name];
    });
  }
  commands(GPUQuerySet, ['destroy']);

  // pipelines and modules
  makers(GPUComputePipeline, [['getBindGroupLayout', GPUBindGroupLayout]]);
  makers(GPURenderPipeline, [['getBindGroupLayout', GPUBindGroupLayout]]);
  method(GPUShaderModule, 'getCompilationInfo', function (this: Any) {
    const s = slot(this, "Failed to execute 'getCompilationInfo'");
    return ask(['info', s.id]).then((list: Any[]) => {
      const o = new GPUCompilationInfo(TOKEN);
      const messages = (list ?? []).map((m: Any) => {
        const message = new GPUCompilationMessage(TOKEN);
        S.set(message, { ...m });
        return message;
      });
      S.set(o, { messages: freeze(messages) });
      return o;
    });
  });

  // encoders
  const DEBUG = ['pushDebugGroup', 'popDebugGroup', 'insertDebugMarker'];
  const BINDS = ['setBindGroup'];
  const RENDERS = [
    'setPipeline',
    'setIndexBuffer',
    'setVertexBuffer',
    'draw',
    'drawIndexed',
    'drawIndirect',
    'drawIndexedIndirect',
  ];
  makers(GPUCommandEncoder, [
    ['beginRenderPass', GPURenderPassEncoder],
    ['beginComputePass', GPUComputePassEncoder],
    ['finish', GPUCommandBuffer],
  ]);
  commands(GPUCommandEncoder, [
    'copyBufferToBuffer',
    'copyBufferToTexture',
    'copyTextureToBuffer',
    'copyTextureToTexture',
    'clearBuffer',
    'resolveQuerySet',
    ...DEBUG,
  ]);
  commands(GPUComputePassEncoder, [
    'setPipeline',
    'dispatchWorkgroups',
    'dispatchWorkgroupsIndirect',
    'end',
    ...BINDS,
    ...DEBUG,
  ]);
  commands(GPURenderPassEncoder, [
    'setViewport',
    'setScissorRect',
    'setBlendConstant',
    'setStencilReference',
    'beginOcclusionQuery',
    'endOcclusionQuery',
    'executeBundles',
    'end',
    ...RENDERS,
    ...BINDS,
    ...DEBUG,
  ]);
  commands(GPURenderBundleEncoder, [...RENDERS, ...BINDS, ...DEBUG]);
  makers(GPURenderBundleEncoder, [['finish', GPURenderBundle]]);

  // the queue
  commands(GPUQueue, ['submit', 'writeBuffer', 'writeTexture']);
  method(GPUQueue, 'onSubmittedWorkDone', function (this: Any) {
    const s = slot(this, "Failed to execute 'onSubmittedWorkDone'");
    return ask(['done', s.id]).then(() => undefined);
  });
  method(
    GPUQueue,
    'copyExternalImageToTexture',
    function (this: Any, source: Any, destination: Any, size: Any) {
      const what =
        "Failed to execute 'copyExternalImageToTexture' on 'GPUQueue'";
      const s = slot(this, what);
      const pixels = D.pixelsOf(source?.source);
      if (!pixels) {
        throw new DOMException(
          `${what}: The source has no pixels.`,
          'OperationError',
        );
      }
      post([
        'x',
        s.id,
        enc(destination),
        enc(size),
        pixels.width,
        pixels.height,
        D.base64OfBytes(pixels.data),
        !!source.flipY,
        !!destination?.premultipliedAlpha,
      ]);
    },
  );

  // the device
  const GPUDevice = iface('GPUDevice', EventTarget);
  getter(GPUDevice, 'features', function (this: Any) {
    return slot(this, 'features').features;
  });
  getter(GPUDevice, 'limits', function (this: Any) {
    return slot(this, 'limits').limits;
  });
  getter(GPUDevice, 'adapterInfo', function (this: Any) {
    return slot(this, 'adapterInfo').info;
  });
  getter(GPUDevice, 'queue', function (this: Any) {
    return slot(this, 'queue').queue;
  });
  getter(GPUDevice, 'lost', function (this: Any) {
    return slot(this, 'lost').lost;
  });
  labelled(GPUDevice);
  getter(
    GPUDevice,
    'onuncapturederror',
    function (this: Any) {
      return slot(this, 'onuncapturederror').handler ?? null;
    },
    function (this: Any, v: Any) {
      const s = slot(this, 'onuncapturederror');
      if (s.listener) this.removeEventListener('uncapturederror', s.listener);
      s.handler = typeof v === 'function' ? v : null;
      s.listener = s.handler ? (e: Any) => s.handler.call(this, e) : null;
      if (s.listener) this.addEventListener('uncapturederror', s.listener);
    },
  );
  method(GPUDevice, 'createBuffer', function (this: Any, d: Any) {
    const s = slot(this, "Failed to execute 'createBuffer' on 'GPUDevice'");
    const size = Number(d?.size);
    const usage = Number(d?.usage);
    const at = !!d?.mappedAtCreation;
    if (at && size % 4) {
      throw new RangeError(
        "Failed to execute 'createBuffer' on 'GPUDevice': size must be a multiple of 4 when mappedAtCreation is true.",
      );
    }
    const o = made(GPUBuffer, {
      device: s.id,
      size,
      usage,
      mapState: at ? 'mapped' : 'unmapped',
      mapped: at
        ? { mode: MAP_WRITE, offset: 0, data: new Uint8Array(size), ranges: [] }
        : null,
    });
    post(['n', S.get(o).id, s.id, 'createBuffer', [enc(d)]]);
    return o;
  });
  makers(GPUDevice, [
    ['createTexture', GPUTexture, textureShape],
    ['createSampler', GPUSampler],
    ['createBindGroupLayout', GPUBindGroupLayout],
    ['createPipelineLayout', GPUPipelineLayout],
    ['createBindGroup', GPUBindGroup],
    ['createShaderModule', GPUShaderModule],
    ['createComputePipeline', GPUComputePipeline],
    ['createRenderPipeline', GPURenderPipeline],
    ['createCommandEncoder', GPUCommandEncoder],
    ['createRenderBundleEncoder', GPURenderBundleEncoder],
    [
      'createQuerySet',
      GPUQuerySet,
      (d: Any) => ({ type: `${d?.type}`, count: Number(d?.count) }),
    ],
  ]);
  for (const [name, Result] of [
    ['createComputePipelineAsync', GPUComputePipeline],
    ['createRenderPipelineAsync', GPURenderPipeline],
  ] as [string, Any][]) {
    method(GPUDevice, name, function (this: Any, d: Any) {
      const s = slot(this, `Failed to execute '${name}' on 'GPUDevice'`);
      const o = made(Result, { device: s.id });
      return ask(['np', S.get(o).id, s.id, name, enc(d)]).then(
        () => o,
        (message: Any) => {
          throw new GPUPipelineError(message, { reason: 'validation' });
        },
      );
    });
  }
  method(GPUDevice, 'importExternalTexture', function () {
    throw new DOMException(
      "Failed to execute 'importExternalTexture' on 'GPUDevice': Not supported.",
      'NotSupportedError',
    );
  });
  method(GPUDevice, 'pushErrorScope', function (this: Any, filter: Any) {
    const s = slot(this, "Failed to execute 'pushErrorScope'");
    post(['c', s.id, 'pushErrorScope', [`${filter}`]]);
  });
  method(GPUDevice, 'popErrorScope', function (this: Any) {
    const s = slot(this, "Failed to execute 'popErrorScope'");
    return ask(['pop', s.id]).then(errorFrom, (message: Any) => {
      throw new DOMException(`${message}`, 'OperationError');
    });
  });
  method(GPUDevice, 'destroy', function (this: Any) {
    const s = slot(this, "Failed to execute 'destroy' on 'GPUDevice'");
    post(['c', s.id, 'destroy', []]);
    flush();
  });
  const devices = new Map<number, Any>();
  entry('__gpuEvent', () => {
    const [deviceId, kind, a, b] = input() as [number, string, Any, Any];
    const device = devices.get(deviceId);
    if (!device) return false;
    const s = S.get(device);
    if (kind === 'lost') {
      if (s.lostSettled) return true;
      s.lostSettled = true;
      devices.delete(deviceId);
      const lost = new GPUDeviceLostInfo(TOKEN);
      S.set(lost, { reason: `${a}`, message: `${b}` });
      s.resolveLost(lost);
      return true;
    }
    const event = new GPUUncapturedErrorEvent('uncapturederror', {
      error: errorFrom({ type: kind, message: a }),
      cancelable: true,
    });
    device.dispatchEvent(event);
    return true;
  });

  // the adapter
  const GPUAdapter = iface('GPUAdapter');
  getter(GPUAdapter, 'features', function (this: Any) {
    return slot(this, 'features').features;
  });
  getter(GPUAdapter, 'limits', function (this: Any) {
    return slot(this, 'limits').limits;
  });
  getter(GPUAdapter, 'info', function (this: Any) {
    return slot(this, 'info').info;
  });
  getter(GPUAdapter, 'isFallbackAdapter', function (this: Any) {
    return !!slot(this, 'isFallbackAdapter').fallback;
  });
  method(GPUAdapter, 'requestDevice', function (this: Any, d: Any = {}) {
    const s = slot(this, "Failed to execute 'requestDevice' on 'GPUAdapter'");
    const device = made(GPUDevice);
    const ds = S.get(device);
    const queue = made(GPUQueue, { device: ds.id });
    ds.queue = queue;
    ds.lost = new P((resolve: Any) => {
      ds.resolveLost = resolve;
    });
    if (d?.label !== undefined) ds.label = `${d.label}`;
    return ask(['device', s.id, ds.id, S.get(queue).id, enc(d)]).then(
      (answer: Any) => {
        ds.features = features(GPUSupportedFeatures, answer.features ?? []);
        ds.limits = limits(answer.limits);
        ds.info = s.info;
        devices.set(ds.id, device);
        return device;
      },
      (message: Any) => {
        throw new DOMException(`${message}`, 'OperationError');
      },
    );
  });

  // `navigator.gpu`
  const GPU = iface('GPU');
  getter(GPU, 'wgslLanguageFeatures', function (this: Any) {
    return slot(this, 'wgslLanguageFeatures').wgsl;
  });
  method(GPU, 'getPreferredCanvasFormat', function (this: Any) {
    slot(this, "Failed to execute 'getPreferredCanvasFormat'");
    return told?.format ?? 'bgra8unorm';
  });
  method(GPU, 'requestAdapter', function (this: Any, options: Any = {}) {
    slot(this, "Failed to execute 'requestAdapter' on 'GPU'");
    const adapter = made(GPUAdapter);
    const as = S.get(adapter);
    return ask(['adapter', as.id, enc(options ?? {})]).then(
      (answer: Any) => {
        if (!answer) return null;
        as.features = features(GPUSupportedFeatures, answer.features ?? []);
        as.limits = limits(answer.limits);
        as.info = info(answer.info);
        as.fallback = !!answer.info?.isFallbackAdapter;
        return adapter;
      },
      () => null,
    );
  });
  const gpu = new GPU(TOKEN);
  S.set(gpu, { wgsl: features(WGSLLanguageFeatures, told?.wgsl ?? []) });

  // --- a canvas -----------------------------------------------------------------
  //
  // `getCurrentTexture()` makes a texture of the canvas's size the first time a
  // task asks, the same one until the task ends, and at its end the host is
  // told to present it: it copies the texture out, and the canvas's pixels are
  // the frame a read later (`gpu.ts`).

  const GPUCanvasContext = iface('GPUCanvasContext');
  getter(GPUCanvasContext, 'canvas', function (this: Any) {
    return slot(this, 'canvas').canvas;
  });
  method(GPUCanvasContext, 'configure', function (this: Any, c: Any) {
    const what = "Failed to execute 'configure' on 'GPUCanvasContext'";
    const s = slot(this, what);
    const device = c?.device;
    const ds = device && S.get(device);
    if (!ds || !(device instanceof GPUDevice)) {
      throw new TypeError(`${what}: Required member is undefined.`);
    }
    s.config = freeze({
      device,
      format: `${c.format}`,
      usage: Number(c.usage ?? 0x10),
      viewFormats: freeze([...(c.viewFormats ?? [])]),
      colorSpace: `${c.colorSpace ?? 'srgb'}`,
      toneMapping: freeze({ mode: `${c.toneMapping?.mode ?? 'standard'}` }),
      alphaMode: `${c.alphaMode ?? 'opaque'}`,
    });
    s.current = null;
    post([
      'cfg',
      s.id,
      ds.id,
      s.config.format,
      s.config.usage,
      s.config.alphaMode,
    ]);
  });
  method(GPUCanvasContext, 'unconfigure', function (this: Any) {
    const s = slot(this, "Failed to execute 'unconfigure'");
    s.config = null;
    s.current = null;
    post(['ucfg', s.id]);
  });
  method(GPUCanvasContext, 'getConfiguration', function (this: Any) {
    return slot(this, "Failed to execute 'getConfiguration'").config ?? null;
  });
  const presentAll = new Set<Any>();
  let presenting = false;
  const present = (): void => {
    presenting = false;
    for (const s of presentAll) {
      const t = s.current;
      s.current = null;
      if (!t) continue;
      const ts = S.get(t);
      ts.destroyed = true;
      post(['present', s.id, ts.id, D.canvasId(s.canvas) ?? -1]);
    }
    presentAll.clear();
    flush();
  };
  method(GPUCanvasContext, 'getCurrentTexture', function (this: Any) {
    const what = "Failed to execute 'getCurrentTexture' on 'GPUCanvasContext'";
    const s = slot(this, what);
    if (!s.config) {
      throw new DOMException(
        `${what}: context is not configured.`,
        'InvalidStateError',
      );
    }
    if (s.current) return s.current;
    const width = Math.max(1, Number(s.canvas.width) || 0);
    const height = Math.max(1, Number(s.canvas.height) || 0);
    const t = made(GPUTexture, {
      device: S.get(s.config.device).id,
      width,
      height,
      depthOrArrayLayers: 1,
      mipLevelCount: 1,
      sampleCount: 1,
      dimension: '2d',
      format: s.config.format,
      usage: s.config.usage,
    });
    s.current = t;
    post(['ct', S.get(t).id, s.id, width, height]);
    presentAll.add(s);
    if (!presenting) {
      presenting = true;
      // after the task's own microtasks, which is as late as a realm can
      // tell the end of a task
      queueMicrotask(() => queueMicrotask(present));
    }
    return t;
  });
  const context = (canvas: Any): Any => {
    const o = made(GPUCanvasContext, { canvas, config: null, current: null });
    post(['ctx', S.get(o).id]);
    return o;
  };

  // --- the namespaces of flags --------------------------------------------------

  const flags = (name: string, values: Record<string, number>): Any => {
    const o: Any = {};
    for (const [k, v] of Object.entries(values)) {
      defineProperty(o, k, { value: v, enumerable: true });
    }
    defineProperty(o, Symbol.toStringTag, { value: name });
    return freeze(o);
  };

  const classes: Record<string, unknown> = {
    GPU,
    GPUAdapter,
    GPUAdapterInfo,
    GPUDevice,
    GPUQueue,
    GPUBuffer,
    GPUTexture,
    GPUTextureView,
    GPUExternalTexture,
    GPUSampler,
    GPUBindGroupLayout,
    GPUBindGroup,
    GPUPipelineLayout,
    GPUShaderModule,
    GPUComputePipeline,
    GPURenderPipeline,
    GPUCommandEncoder,
    GPUCommandBuffer,
    GPUComputePassEncoder,
    GPURenderPassEncoder,
    GPURenderBundleEncoder,
    GPURenderBundle,
    GPUQuerySet,
    GPUCanvasContext,
    GPUSupportedFeatures,
    GPUSupportedLimits,
    WGSLLanguageFeatures,
    GPUError,
    GPUValidationError,
    GPUOutOfMemoryError,
    GPUInternalError,
    GPUPipelineError,
    GPUUncapturedErrorEvent,
    GPUDeviceLostInfo,
    GPUCompilationInfo,
    GPUCompilationMessage,
    GPUBufferUsage: flags('GPUBufferUsage', {
      MAP_READ: 0x1,
      MAP_WRITE: 0x2,
      COPY_SRC: 0x4,
      COPY_DST: 0x8,
      INDEX: 0x10,
      VERTEX: 0x20,
      UNIFORM: 0x40,
      STORAGE: 0x80,
      INDIRECT: 0x100,
      QUERY_RESOLVE: 0x200,
    }),
    GPUMapMode: flags('GPUMapMode', { READ: MAP_READ, WRITE: MAP_WRITE }),
    GPUTextureUsage: flags('GPUTextureUsage', {
      COPY_SRC: 0x1,
      COPY_DST: 0x2,
      TEXTURE_BINDING: 0x4,
      STORAGE_BINDING: 0x8,
      RENDER_ATTACHMENT: 0x10,
    }),
    GPUShaderStage: flags('GPUShaderStage', {
      VERTEX: 0x1,
      FRAGMENT: 0x2,
      COMPUTE: 0x4,
    }),
    GPUColorWrite: flags('GPUColorWrite', {
      RED: 0x1,
      GREEN: 0x2,
      BLUE: 0x4,
      ALPHA: 0x8,
      ALL: 0xf,
    }),
  };

  return { available: !!told, gpu, classes, context };
}
