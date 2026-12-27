// WebNN over ONNX Runtime: `onnxWebNN()` is an engine for `HtmlScripts.webnn`
// out of the `onnxruntime-node` package, which runs a graph on the CPU, or on
// what else its build for the platform has.
//
// **`onnxruntime-node` is optional, its types are ours, and it is asked for by
// a name the compiler cannot see**, as `webgpu` is in `webgpu.ts`: an app that
// did not install it type-checks against this package, and `onnxWebNN` answers
// null. It is 307 MB, every platform's build in one tarball, and never
// installed for anyone.
//
// **It runs on a thread of its own.** Its `run()` answers a promise and works
// on the thread that called it, for as long as the model takes, which on a
// page's thread is every frame the page would have drawn. So one worker holds
// every session of the process (`onnx-thread.ts`), is started with the first
// context and ended a while after the last, and is what makes a graph a model
// too (`onnx-model.ts`).
//
// **What it is handed is native code's to read.** The host has checked the
// graph and counted its memory (`scripts/ml.ts`); what is left is ONNX
// Runtime's own soundness, in the page's process, with no sandbox round it, as
// a page's WebGPU has Dawn's. That is why it is a host's to turn on.

import { ONNX_DATA_TYPES, ONNX_OPERATIONS } from './onnx-model.js';
import { nodeModule, runtimeProcess, threadEntry } from './scripts/platform.js';
import type {
  SetTimeout,
  WorkerLike,
  WorkerThreadsModule,
} from './scripts/platform.js';
import type {
  HtmlWebNN,
  HtmlWebNNContext,
  HtmlWebNNGraph,
  HtmlWebNNGraphDescription,
} from './webnn.js';

declare const setTimeout: SetTimeout;
declare const clearTimeout: (id: unknown) => void;

export interface OnnxWebNNOptions {
  /**
   * ONNX Runtime's execution providers, in the order they are tried for each
   * of a graph's operators: `cpu` runs all of them and is what is left. Default
   * `['cpu']`. What the package has besides is the platform's: `coreml` on
   * macOS, `dml` and `webgpu` on Windows, `cuda` on Linux.
   */
  providers?: readonly string[];
  /** The threads one operator runs over. Default half the processor's, four at
   *  most: a page is one of the things a machine is doing. */
  threads?: number;
  /** The most bytes a document's tensors and graphs may take. Default two
   *  gigabytes. */
  maxMemory?: number;
}

/** What the thread is asked. `n` is the ask's number, and a session's is that
 *  of the ask that made it. */
export type ToOnnxThread =
  | {
      op: 'build';
      n: number;
      graph: HtmlWebNNGraphDescription;
      providers: readonly string[];
      threads: number;
    }
  | { op: 'run'; n: number; session: number; inputs: Uint8Array[] }
  | { op: 'free'; session: number }
  | { op: 'end' };

/** What it answers: `n` 0 is that it is up, or why it is not. */
export type FromOnnxThread = {
  n: number;
  error?: string;
  outputs?: Uint8Array[];
};

/** How long the thread outlives its last context: a page that makes one after
 *  another does not load the library for each. */
const LINGER_MS = 10_000;

/** The thread every context of the process runs on. */
class OnnxThread {
  private _worker: WorkerLike | null = null;
  private _up: Promise<void> | null = null;
  private _contexts = 0;
  private _linger: unknown = null;
  private _seq = 0;
  private readonly _asked = new Map<
    number,
    { resolve(m: FromOnnxThread): void; reject(error: Error): void }
  >();

  /** A context is made: the thread is there until it leaves. */
  async enter(): Promise<void> {
    this._contexts += 1;
    clearTimeout(this._linger);
    this._up ??= this._start();
    try {
      await this._up;
    } catch (error) {
      this.leave();
      throw error;
    }
  }

  leave(): void {
    this._contexts -= 1;
    if (this._contexts) return;
    clearTimeout(this._linger);
    this._linger = setTimeout(() => {
      this._post({ op: 'end' });
      this._worker = null;
      this._up = null;
    }, LINGER_MS);
    (this._linger as { unref?(): void }).unref?.();
  }

  private async _start(): Promise<void> {
    const { Worker } = await nodeModule<WorkerThreadsModule>('worker_threads');
    const source = threadEntry(
      (import.meta as { url: string }).url,
      'onnx-thread',
    )();
    const worker = new Worker(source, {
      name: 'onnx runtime',
      eval: typeof source === 'string',
    });
    this._worker = worker;
    const lost = (error: string): void => {
      if (this._worker === worker) {
        this._worker = null;
        this._up = null;
      }
      for (const asked of this._asked.values()) asked.reject(new Error(error));
      this._asked.clear();
    };
    const up = new Promise<FromOnnxThread>((resolve, reject) =>
      this._asked.set(0, { resolve, reject }),
    );
    worker.on('message', (m: never) => this._heard(m as FromOnnxThread));
    worker.on('error', (error) => lost(error.message));
    worker.on('exit', () => {
      // one that was told to end, and another started since, is not the last
      if (this._worker === worker) lost('ONNX Runtime ended.');
    });
    // a listener for `message` refs the worker, so what it is held by is said
    // after
    this._hold();
    await up;
  }

  /** The process waits for an answer, and for nothing else of the thread's. */
  private _hold(): void {
    if (this._asked.size) this._worker?.ref();
    else this._worker?.unref();
  }

  private _heard(m: FromOnnxThread): void {
    const asked = this._asked.get(m.n);
    this._asked.delete(m.n);
    this._hold();
    if (m.error !== undefined) asked?.reject(new Error(m.error));
    else asked?.resolve(m);
  }

  private _post(m: ToOnnxThread): void {
    this._worker?.postMessage(m);
  }

  ask(of: (n: number) => ToOnnxThread): Promise<FromOnnxThread> {
    return new Promise((resolve, reject) => {
      if (!this._worker) {
        reject(new Error('ONNX Runtime ended.'));
        return;
      }
      const n = ++this._seq;
      this._asked.set(n, { resolve, reject });
      this._hold();
      this._post(of(n));
    });
  }

  free(session: number): void {
    this._post({ op: 'free', session });
  }
}

const thread = new OnnxThread();

interface ModuleModule {
  createRequire(from: string): {
    resolve(name: string): string;
  };
}
interface FsModule {
  existsSync(path: string): boolean;
  readdirSync(path: string): string[];
}
interface PathModule {
  join(...parts: string[]): string;
  dirname(path: string): string;
}
interface OsModule {
  availableParallelism?(): number;
  cpus(): unknown[];
}

/** Whether the package is there, with a build for this platform. */
async function installed(): Promise<boolean> {
  try {
    const { createRequire } = await nodeModule<ModuleModule>('module');
    const fs = await nodeModule<FsModule>('fs');
    const path = await nodeModule<PathModule>('path');
    const entry = createRequire((import.meta as { url: string }).url).resolve(
      'onnxruntime-node',
    );
    const process = runtimeProcess() as unknown as {
      platform: string;
      arch: string;
    };
    // `bin/napi-v6/darwin/arm64`: there is no build for an Intel Mac, where a
    // page is better off with no `navigator.ml` than with one that fails
    const bin = path.join(path.dirname(entry), '..', 'bin');
    if (!fs.existsSync(bin)) return true;
    return fs
      .readdirSync(bin)
      .some((napi) =>
        fs.existsSync(path.join(bin, napi, process.platform, process.arch)),
      );
  } catch {
    return false;
  }
}

/**
 * An engine for a page's WebNN over ONNX Runtime, or null where
 * `onnxruntime-node` is not installed or has no build for the platform. The
 * library is loaded as a page makes its first context.
 */
export async function onnxWebNN(
  options: OnnxWebNNOptions = {},
): Promise<HtmlWebNN | null> {
  if (!(await installed())) return null;
  const os = await nodeModule<OsModule>('os');
  const processors = os.availableParallelism?.() ?? os.cpus().length;
  const providers = options.providers ?? ['cpu'];
  const threads =
    options.threads ?? Math.max(1, Math.min(4, Math.floor(processors / 2)));
  return {
    support: {
      dataTypes: ONNX_DATA_TYPES,
      // what every one of its operators takes, and Chromium's
      maxRank: 8,
      // a page's bytes cross to the host as text, whose longest is half a
      // gigabyte
      maxTensorByteLength: 2 ** 28,
      preferredInputLayout: 'nchw',
      operations: ONNX_OPERATIONS,
    },
    maxMemory: options.maxMemory,
    async createContext(): Promise<HtmlWebNNContext> {
      await thread.enter();
      let gone = false;
      return {
        accelerated: providers.some((one) => one !== 'cpu'),
        async build(graph): Promise<HtmlWebNNGraph> {
          const { n: session } = await thread.ask((n) => ({
            op: 'build',
            n,
            graph,
            providers,
            threads,
          }));
          return {
            compute: async (inputs) =>
              (await thread.ask((n) => ({ op: 'run', n, session, inputs })))
                .outputs ?? [],
            destroy: () => thread.free(session),
          };
        },
        destroy() {
          if (gone) return;
          gone = true;
          thread.leave();
        },
      };
    },
  };
}
