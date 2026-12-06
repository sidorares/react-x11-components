// The host's half of a page's WebGPU (`webgpu.ts` in the realm): the engine's
// objects behind the numbers the realm gave them, the queue of what the page
// did replayed on the engine in order, what is asynchronous settled through
// `__gpu`, and a canvas's frames read back into its pixels.
//
// **The replay is the page's order, and an ask starts in the op that asks.**
// The realm sends what it queued before it asks anything, so by the time an
// ask arrives everything before it has been replayed, and the engine call it
// makes (`popErrorScope`, `mapAsync`) is made then, synchronously: an error
// scope pops what was pushed before it, as on the device timeline.
//
// **A frame is read back a frame late.** A presented texture is copied to a
// buffer and mapped, which a paint cannot wait for, so the canvas's pixels are
// the last frame that landed: when a read lands they are written and the box is
// marked for painting (`drawn`). One read a canvas is in flight; a frame
// presented while one is is kept, and only the newest is read next.
//
// **An engine's exception is a validation error.** Where Dawn throws on a
// descriptor a browser would have refused in the page — a type, a missing
// member — the page has already gone on, so what the engine threw is told to
// the device as an `uncapturederror`.

import type { Element } from 'domhandler';

import type { HtmlWebGPU } from '../webgpu.js';

declare const Buffer: {
  from(text: string, encoding: 'base64'): Uint8Array;
  from(
    buffer: ArrayBufferLike,
    offset?: number,
    length?: number,
  ): { toString(encoding: 'base64'): string };
};

type Any = any;

/** What the host gives this. */
export interface GPUSeams {
  webgpu(): HtmlWebGPU | undefined;
  /** The element's pixels, of this size, for a frame to be read into. */
  pixels(element: Element, width: number, height: number): Uint8ClampedArray;
  /** A new frame was written into them. */
  drawn(element: Element): void;
  /** The element a number is. */
  element(id: number): Element | null;
  /** Something the realm is to hear: `__gpu` or `__gpuEvent`. */
  tell(entry: string, value: unknown[]): void;
}

const TYPED: Record<string, Any> = {
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
};

/** GPUBufferUsage's and GPUTextureUsage's, as numbers the engine reads. */
const COPY_SRC_TEXTURE = 0x1;
const COPY_DST_BUFFER = 0x8;
const MAP_READ_BUFFER = 0x1;
const MAP_READ = 1;

interface Canvas {
  device: number;
  format: string;
  usage: number;
  alphaMode: string;
  /** The texture being read, and a newer one waiting. */
  reading: boolean;
  waiting: {
    texture: Any;
    element: Element;
    width: number;
    height: number;
  } | null;
  /** The element its frames go to, and their opacity. */
  element: Element | null;
}

export class PageGPU {
  /** The engine's objects, by the realm's numbers. */
  private readonly _objects = new Map<number, Any>();
  /** The device each object is of, for an error to be told to. */
  private readonly _deviceOf = new Map<number, number>();
  /** What the host has of a mapped buffer's range, which a write goes into. */
  private readonly _mapped = new Map<
    number,
    { at: number; range: ArrayBuffer }
  >();
  private readonly _canvases = new Map<number, Canvas>();
  private readonly _opaque = new WeakMap<Element, boolean>();
  private _disposed = false;

  constructor(private readonly _seams: GPUSeams) {}

  /** What the realm reads at once as it starts, as JSON, or '' with no engine. */
  has(): string {
    const gpu = this._seams.webgpu();
    if (!gpu) return '';
    let wgsl: string[] = [];
    try {
      wgsl = [...(gpu.wgslLanguageFeatures ?? [])];
    } catch {}
    let format = 'bgra8unorm';
    try {
      format = gpu.getPreferredCanvasFormat?.() ?? format;
    } catch {}
    return JSON.stringify({ wgsl, format });
  }

  private _revive = (v: Any): Any => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(this._revive);
    if ('$u' in v) return undefined;
    if ('$o' in v) return this._objects.get(v.$o);
    if ('$b' in v) {
      const bytes = Buffer.from(v.$b, 'base64');
      const copy = new Uint8Array(bytes.length);
      copy.set(bytes);
      const Typed = TYPED[v.$t];
      if (v.$t === 'ArrayBuffer') return copy.buffer;
      if (v.$t === 'DataView') return new DataView(copy.buffer);
      return Typed
        ? new Typed(copy.buffer, 0, copy.length / Typed.BYTES_PER_ELEMENT)
        : copy;
    }
    const out: Any = {};
    for (const name of Object.keys(v)) {
      const value = this._revive(v[name]);
      if (value !== undefined) out[name] = value;
    }
    return out;
  };

  private _fail(id: number, error: unknown): void {
    const device = this._deviceOf.get(id) ?? id;
    const message = error instanceof Error ? error.message : `${error}`;
    // told after the op that replayed it: an entry is no op's to call
    void Promise.resolve().then(() => {
      if (!this._disposed) {
        this._seams.tell('__gpuEvent', [device, 'validation', message]);
      }
    });
  }

  /** Replays what the page did, in order. */
  run(text: string): void {
    const commands = JSON.parse(text) as Any[][];
    for (const command of commands) {
      const [kind, id] = command;
      try {
        this._command(command);
      } catch (error) {
        this._fail(Number(id), error);
      }
      void kind;
    }
  }

  private _command(command: Any[]): void {
    switch (command[0]) {
      // an object made: ['n', new, of, method, args]
      case 'n': {
        const [, id, of, name, args] = command;
        const target = this._objects.get(of);
        this._deviceOf.set(id, this._deviceOf.get(of) ?? of);
        const made = target[name](...this._revive(args));
        this._objects.set(id, made);
        // a buffer made mapped is written into as `unmap` hands it over
        if (name === 'createBuffer' && args[0]?.mappedAtCreation) {
          this._mapped.set(id, { at: 0, range: made.getMappedRange() });
        }
        return;
      }
      // a method that only tells: ['c', of, method, args]
      case 'c': {
        const [, of, name, args] = command;
        const target = this._objects.get(of);
        if (!target) return;
        if (name === 'unmap' || name === 'destroy') this._mapped.delete(of);
        target[name](...this._revive(args));
        return;
      }
      // a property set: ['s', of, name, value]
      case 's': {
        const target = this._objects.get(command[1]);
        if (target) target[command[2]] = command[3];
        return;
      }
      // what a page wrote into a mapped range: ['w', buffer, at, bytes]
      case 'w': {
        const [, of, at, text] = command;
        const mapped = this._mapped.get(of);
        if (!mapped) return;
        const bytes = Buffer.from(text, 'base64');
        new Uint8Array(mapped.range).set(bytes, at - mapped.at);
        return;
      }
      // an image's pixels into a texture: ['x', queue, destination, size, w, h, rgba, flipY, premultiplied]
      case 'x': {
        const [, of, dest, size, width, height, text, flipY, premultiplied] =
          command;
        const queue = this._objects.get(of);
        const destination = this._revive(dest);
        const rgba = Buffer.from(text, 'base64');
        const data = new Uint8Array(width * height * 4);
        const bgra = `${destination.texture?.format}`.startsWith('bgra');
        for (let y = 0; y < height; y += 1) {
          const from = (flipY ? height - 1 - y : y) * width * 4;
          for (let x = 0; x < width; x += 1) {
            const i = from + x * 4;
            const o = (y * width + x) * 4;
            let r = rgba[i]!;
            let g = rgba[i + 1]!;
            let b = rgba[i + 2]!;
            const a = rgba[i + 3]!;
            if (premultiplied) {
              r = Math.round((r * a) / 255);
              g = Math.round((g * a) / 255);
              b = Math.round((b * a) / 255);
            }
            data[o] = bgra ? b : r;
            data[o + 1] = g;
            data[o + 2] = bgra ? r : b;
            data[o + 3] = a;
          }
        }
        const copy = this._revive(size) ?? [width, height];
        queue.writeTexture(
          {
            texture: destination.texture,
            mipLevel: destination.mipLevel,
            origin: destination.origin,
            aspect: destination.aspect,
          },
          data,
          { bytesPerRow: width * 4, rowsPerImage: height },
          copy,
        );
        return;
      }
      // a canvas's context: ['ctx', id]
      case 'ctx':
        return;
      // configured: ['cfg', context, device, format, usage, alphaMode]
      case 'cfg': {
        const [, id, device, format, usage, alphaMode] = command;
        const old = this._canvases.get(id);
        this._canvases.set(id, {
          device,
          format,
          usage,
          alphaMode,
          reading: old?.reading ?? false,
          waiting: null,
          element: old?.element ?? null,
        });
        return;
      }
      case 'ucfg':
        this._canvases.delete(command[1]);
        return;
      // this frame's texture: ['ct', texture, context, width, height]
      case 'ct': {
        const [, id, of, width, height] = command;
        const canvas = this._canvases.get(of);
        if (!canvas) return;
        const device = this._objects.get(canvas.device);
        this._deviceOf.set(id, canvas.device);
        this._objects.set(
          id,
          device.createTexture({
            size: [width, height],
            format: canvas.format,
            usage: canvas.usage | COPY_SRC_TEXTURE,
            label: 'canvas texture',
          }),
        );
        return;
      }
      // presented: ['present', context, texture, element]
      case 'present': {
        const [, of, id, elementId] = command;
        const canvas = this._canvases.get(of);
        const texture = this._objects.get(id);
        this._objects.delete(id);
        this._deviceOf.delete(id);
        const element = this._seams.element(elementId);
        if (!canvas || !texture || !element) {
          texture?.destroy?.();
          return;
        }
        canvas.element = element;
        this._opaque.set(element, canvas.alphaMode === 'opaque');
        canvas.waiting?.texture.destroy?.();
        canvas.waiting = {
          texture,
          element,
          width: texture.width,
          height: texture.height,
        };
        if (!canvas.reading) this._read(canvas);
        return;
      }
      default:
        throw new Error(`webgpu: unknown command ${command[0]}`);
    }
  }

  /** The waiting frame copied out, mapped, and written into the canvas's
   *  pixels as straight RGBA, top row first. */
  private _read(canvas: Canvas): void {
    const frame = canvas.waiting;
    if (!frame) return;
    canvas.waiting = null;
    canvas.reading = true;
    const device = this._objects.get(canvas.device);
    const { width, height, texture, element } = frame;
    const stride = Math.ceil((width * 4) / 256) * 256;
    let buffer: Any;
    try {
      buffer = device.createBuffer({
        size: stride * height,
        usage: COPY_DST_BUFFER | MAP_READ_BUFFER,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture },
        { buffer, bytesPerRow: stride },
        [width, height],
      );
      device.queue.submit([encoder.finish()]);
    } catch {
      canvas.reading = false;
      texture.destroy?.();
      return;
    }
    texture.destroy?.();
    const bgra = canvas.format.startsWith('bgra');
    const alphaMode = canvas.alphaMode;
    buffer.mapAsync(MAP_READ).then(
      () => {
        if (!this._disposed) {
          const from = new Uint8Array(buffer.getMappedRange());
          const into = this._seams.pixels(element, width, height);
          for (let y = 0; y < height; y += 1) {
            let i = y * stride;
            let o = y * width * 4;
            for (let x = 0; x < width; x += 1, i += 4, o += 4) {
              const a = alphaMode === 'opaque' ? 255 : from[i + 3]!;
              let r = from[bgra ? i + 2 : i]!;
              const g = from[i + 1]!;
              let b = from[bgra ? i : i + 2]!;
              // a premultiplied frame is made straight, as the canvas's
              // pixels are
              if (alphaMode === 'premultiplied' && a && a < 255) {
                r = Math.min(255, Math.round((r * 255) / a));
                b = Math.min(255, Math.round((b * 255) / a));
                into[o + 1] = Math.min(255, Math.round((g * 255) / a));
              } else into[o + 1] = g;
              into[o] = r;
              into[o + 2] = b;
              into[o + 3] = a;
            }
          }
          this._seams.drawn(element);
        }
        buffer.unmap();
        buffer.destroy();
        canvas.reading = false;
        if (!this._disposed) this._read(canvas);
      },
      () => {
        buffer.destroy?.();
        canvas.reading = false;
        if (!this._disposed) this._read(canvas);
      },
    );
  }

  /** Whether a WebGPU canvas's frames are opaque. */
  opaque(element: Element): boolean | undefined {
    return this._opaque.get(element);
  }

  /** Something the page waits on: answered through `__gpu` as `[id, ok,
   *  value]`. The engine is asked here, in the op, so the order holds. */
  ask(id: number, text: string): void {
    const [kind, ...args] = JSON.parse(text) as Any[];
    let answer: Promise<unknown>;
    try {
      answer = this._ask(kind, args);
    } catch (error) {
      answer = Promise.reject(error);
    }
    answer.then(
      (value) => {
        if (!this._disposed)
          this._seams.tell('__gpu', [id, true, value ?? null]);
      },
      (error) => {
        if (this._disposed) return;
        const message = error instanceof Error ? error.message : `${error}`;
        this._seams.tell('__gpu', [id, false, message]);
      },
    );
  }

  private _ask(kind: string, args: Any[]): Promise<unknown> {
    switch (kind) {
      case 'adapter': {
        const [id, options] = args;
        const gpu = this._seams.webgpu();
        if (!gpu) return Promise.resolve(null);
        return Promise.resolve(gpu.requestAdapter(this._revive(options))).then(
          (adapter: Any) => {
            if (!adapter) return null;
            this._objects.set(id, adapter);
            const info: Any = {};
            const from = adapter.info ?? {};
            for (const name of [
              'vendor',
              'architecture',
              'device',
              'description',
              'subgroupMinSize',
              'subgroupMaxSize',
              'isFallbackAdapter',
            ]) {
              if (from[name] !== undefined) info[name] = from[name];
            }
            return {
              features: [...(adapter.features ?? [])],
              limits: limitsOf(adapter.limits),
              info,
            };
          },
        );
      }
      case 'device': {
        const [of, id, queueId, descriptor] = args;
        const adapter = this._objects.get(of);
        if (!adapter) return Promise.reject(new Error('No adapter.'));
        return adapter
          .requestDevice(this._revive(descriptor))
          .then((device: Any) => {
            this._objects.set(id, device);
            this._objects.set(queueId, device.queue);
            this._deviceOf.set(queueId, id);
            device.addEventListener?.('uncapturederror', (e: Any) => {
              const error = e.error;
              const type =
                error?.constructor?.name === 'GPUOutOfMemoryError'
                  ? 'out-of-memory'
                  : error?.constructor?.name === 'GPUInternalError'
                    ? 'internal'
                    : 'validation';
              const message = `${error?.message ?? ''}`;
              void Promise.resolve().then(() => {
                if (!this._disposed) {
                  this._seams.tell('__gpuEvent', [id, type, message]);
                }
              });
            });
            Promise.resolve(device.lost).then((info: Any) => {
              if (this._disposed) return;
              this._seams.tell('__gpuEvent', [
                id,
                'lost',
                `${info?.reason ?? 'unknown'}`,
                `${info?.message ?? ''}`,
              ]);
            });
            return {
              features: [...(device.features ?? [])],
              limits: limitsOf(device.limits),
            };
          });
      }
      case 'map': {
        const [of, mode, at, length] = args;
        const buffer = this._objects.get(of);
        if (!buffer) return Promise.reject(new Error('No buffer.'));
        return buffer.mapAsync(mode, at, length).then(() => {
          const range: ArrayBuffer = buffer.getMappedRange(at, length);
          this._mapped.set(of, { at, range });
          return Buffer.from(range, 0, range.byteLength).toString('base64');
        });
      }
      case 'pop': {
        const device = this._objects.get(args[0]);
        return device.popErrorScope().then((error: Any) =>
          error
            ? {
                type:
                  error.constructor?.name === 'GPUOutOfMemoryError'
                    ? 'out-of-memory'
                    : error.constructor?.name === 'GPUInternalError'
                      ? 'internal'
                      : 'validation',
                message: `${error.message ?? ''}`,
              }
            : null,
        );
      }
      case 'done':
        return this._objects.get(args[0]).onSubmittedWorkDone();
      case 'info':
        return this._objects
          .get(args[0])
          .getCompilationInfo()
          .then((info: Any) =>
            [...(info?.messages ?? [])].map((m: Any) => ({
              message: `${m.message}`,
              type: `${m.type}`,
              lineNum: m.lineNum,
              linePos: m.linePos,
              offset: m.offset,
              length: m.length,
            })),
          );
      // a pipeline made asynchronously: ['np', new, device, method, descriptor]
      case 'np': {
        const [id, of, name, descriptor] = args;
        const device = this._objects.get(of);
        this._deviceOf.set(id, of);
        return device[name](this._revive(descriptor)).then((made: Any) => {
          this._objects.set(id, made);
        });
      }
      default:
        return Promise.reject(new Error(`webgpu: unknown ask ${kind}`));
    }
  }

  dispose(): void {
    this._disposed = true;
    for (const [id, object] of this._objects) {
      if (!this._deviceOf.has(id) && typeof object?.destroy === 'function') {
        try {
          object.destroy();
        } catch {}
      }
    }
    this._objects.clear();
    this._canvases.clear();
  }
}

/** A `GPUSupportedLimits` as a plain record: its attributes are on its
 *  prototype, so a spread finds none. */
const limitsOf = (limits: Any): Record<string, number> => {
  const out: Record<string, number> = {};
  if (!limits) return out;
  for (
    let p = limits;
    p && p !== Object.prototype;
    p = Object.getPrototypeOf(p)
  ) {
    for (const name of Object.getOwnPropertyNames(p)) {
      if (name in out || name === 'constructor') continue;
      const value = limits[name];
      if (typeof value === 'number') out[name] = value;
    }
  }
  return out;
};
