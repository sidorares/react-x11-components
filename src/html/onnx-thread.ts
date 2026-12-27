// The thread ONNX Runtime runs on (`./onnx.ts`): it loads `onnxruntime-node`,
// says it is up or why it is not, and then holds a session a graph, by number,
// making each graph a model (`./onnx-model.ts`) and running it as it is asked.
//
// It is started from this file beside its module (`threadEntry`), the
// JavaScript in `dist/` and the TypeScript run from source, and ends itself
// when it is told to: a thread terminated from outside in the middle of a
// native call takes the process with it.
import { onnxModel } from './onnx-model.js';
import type { OnnxModel, OnnxType } from './onnx-model.js';
import type { FromOnnxThread, ToOnnxThread } from './onnx.js';
import { nodeModule } from './scripts/platform.js';
import type { WorkerThreadsModule } from './scripts/platform.js';

/** The slice of `onnxruntime-node` used here. */
interface OrtTensor {
  readonly data: ArrayBufferView;
}
interface OrtSession {
  run(
    feeds: Record<string, OrtTensor>,
    fetches: string[],
  ): Promise<Record<string, OrtTensor>>;
  release(): Promise<void>;
}
interface OrtModule {
  Tensor: new (
    type: string,
    data: ArrayBufferView,
    dims: readonly number[],
  ) => OrtTensor;
  InferenceSession: {
    create(model: Uint8Array, options: unknown): Promise<OrtSession>;
  };
}

const { parentPort } = await nodeModule<WorkerThreadsModule>('worker_threads');
const port = parentPort!;

const tell = (m: FromOnnxThread, transfer: ArrayBufferLike[] = []): void =>
  port.postMessage(m, transfer);

const messageOf = (error: unknown): string =>
  String((error as Error)?.message ?? error);

let ort: OrtModule | null = null;
try {
  const name = 'onnxruntime-node';
  const loaded = (await import(/* @vite-ignore */ name)) as OrtModule & {
    default?: OrtModule;
  };
  ort = loaded.InferenceSession ? loaded : loaded.default!;
  tell({ n: 0 });
} catch (error) {
  tell({ n: 0, error: messageOf(error) });
}

/** The array a feed of a type is, over bytes that are their own buffer's. */
const typed = (type: OnnxType, bytes: Uint8Array): ArrayBufferView => {
  const { buffer, byteOffset, byteLength } =
    bytes.byteOffset % 8 ? bytes.slice() : bytes;
  const of = <T>(
    Class: new (buffer: ArrayBufferLike, at: number, length: number) => T,
    size: number,
  ): T => new Class(buffer, byteOffset, byteLength / size);
  switch (type) {
    case 'float32':
      return of(Float32Array, 4);
    case 'float16':
      return of(Uint16Array, 2);
    case 'int32':
      return of(Int32Array, 4);
    case 'uint32':
      return of(Uint32Array, 4);
    case 'int64':
      return of(BigInt64Array, 8);
    case 'uint64':
      return of(BigUint64Array, 8);
    case 'int8':
      return of(Int8Array, 1);
    default:
      return of(Uint8Array, 1);
  }
};

/** A feed. `float16`'s is no `Tensor` of the library's: where the runtime has a
 *  `Float16Array`, that class holds one, which the native half reads as no
 *  bytes at all (1.31.1). It reads a feed by its members, and takes one that is
 *  the bits. */
const feed = (
  { type, shape }: OnnxModel['inputs'][number],
  bytes: Uint8Array,
): OrtTensor => {
  const data = typed(type, bytes);
  if (type !== 'float16') return new ort!.Tensor(type, data, shape);
  const size = data.byteLength / 2;
  return { type, dims: shape, data, location: 'cpu', size } as OrtTensor;
};

const sessions = new Map<number, { session: OrtSession; model: OnnxModel }>();

async function heard(m: ToOnnxThread): Promise<void> {
  switch (m.op) {
    case 'build': {
      const model = onnxModel(m.graph);
      const session = await ort!.InferenceSession.create(model.model, {
        executionProviders: m.providers,
        intraOpNumThreads: m.threads,
        interOpNumThreads: 1,
        // an error is an exception, and nothing else is anyone's to read
        logSeverityLevel: 4,
      });
      // the bytes are the session's now
      model.model = new Uint8Array(0);
      sessions.set(m.n, { session, model });
      tell({ n: m.n });
      return;
    }
    case 'run': {
      const had = sessions.get(m.session);
      if (!had) throw new Error('The graph is gone.');
      const { session, model } = had;
      const feeds: Record<string, OrtTensor> = {};
      model.inputs.forEach((input, i) => {
        feeds[input.name] = feed(input, m.inputs[i]!);
      });
      const names = [...new Set(model.outputs.map((one) => one.name))];
      const made = await session.run(feeds, names);
      const outputs = model.outputs.map(({ name }) => {
        const { buffer, byteOffset, byteLength } = made[name]!.data;
        const bytes = new Uint8Array(byteLength);
        bytes.set(new Uint8Array(buffer, byteOffset, byteLength));
        return bytes;
      });
      tell(
        { n: m.n, outputs },
        outputs.map((one) => one.buffer),
      );
      return;
    }
    case 'free': {
      const had = sessions.get(m.session);
      sessions.delete(m.session);
      await had?.session.release();
      return;
    }
    case 'end':
      for (const { session } of sessions.values()) await session.release();
      sessions.clear();
      port.close();
  }
}

// one at a time, in the order they were asked: a session is let go of after
// the run before it
let tail: Promise<void> = Promise.resolve();
port.on('message', (m: never) => {
  const asked = m as ToOnnxThread;
  tail = tail.then(() =>
    heard(asked).catch((error: unknown) => {
      if ('n' in asked) tell({ n: asked.n, error: messageOf(error) });
    }),
  );
});
