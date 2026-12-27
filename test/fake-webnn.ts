// A WebNN engine that computes a handful of operations over float32, one
// element at a time, and says what it was asked: `HtmlScripts.webnn` on a
// machine with no engine, for the page's half and the host's.
import type {
  HtmlWebNN,
  HtmlWebNNContextOptions,
  HtmlWebNNGraphDescription,
  WebNNSupport,
} from '../src/html/index.js';

export interface FakeWebNN extends HtmlWebNN {
  contexts: HtmlWebNNContextOptions[];
  graphs: HtmlWebNNGraphDescription[];
  /** What was let go of, in order. */
  destroyed: string[];
}

const COMPUTED: Record<string, (a: number, b: number) => number> = {
  add: (a, b) => a + b,
  mul: (a, b) => a * b,
  sub: (a, b) => a - b,
  identity: (a) => a,
  relu: (a) => Math.max(0, a),
};

export function fakeWebNN(
  more: {
    support?: Partial<WebNNSupport>;
    maxMemory?: number;
    /** Awaited before a graph is computed. */
    before?: () => Promise<void>;
    refuse?: string;
  } = {},
): FakeWebNN {
  const contexts: HtmlWebNNContextOptions[] = [];
  const graphs: HtmlWebNNGraphDescription[] = [];
  const destroyed: string[] = [];
  return {
    contexts,
    graphs,
    destroyed,
    support: {
      dataTypes: ['float32', 'float16', 'int32', 'int64', 'uint8'],
      maxRank: 5,
      maxTensorByteLength: 2 ** 20,
      ...more.support,
    },
    maxMemory: more.maxMemory,
    async createContext(options) {
      if (more.refuse) throw new Error(more.refuse);
      contexts.push(options);
      return {
        accelerated: false,
        async build(graph) {
          if (graph.operators.some((one) => one.name === 'erf')) {
            throw new Error('no erf here');
          }
          graphs.push(graph);
          return {
            async compute(inputs) {
              await more.before?.();
              const at = new Map<number, Float32Array>();
              const floats = (bytes: Uint8Array): Float32Array =>
                new Float32Array(
                  bytes.buffer,
                  bytes.byteOffset,
                  bytes.byteLength / 4,
                );
              graph.inputs.forEach((n, i) => at.set(n, floats(inputs[i]!)));
              graph.operands.forEach((one, n) => {
                if (one.data) at.set(n, floats(one.data));
              });
              for (const one of graph.operators) {
                const [a, b] = Object.values(one.operands).map((n) =>
                  at.get(n as number)!,
                );
                const out = one.outputs[0]!;
                const size = graph.operands[out]!.shape.reduce(
                  (all, n) => all * n,
                  1,
                );
                at.set(
                  out,
                  Float32Array.from({ length: size }, (_, i) =>
                    COMPUTED[one.name]!(
                      a![i % a!.length]!,
                      b ? b[i % b.length]! : 0,
                    ),
                  ),
                );
              }
              return graph.outputs.map(
                (n) => new Uint8Array(Float32Array.from(at.get(n)!).buffer),
              );
            },
            destroy: () => destroyed.push('graph'),
          };
        },
        destroy: () => destroyed.push('context'),
      };
    },
  };
}
