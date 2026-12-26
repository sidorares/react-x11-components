// A worker's WebNN, over its page's engine: an engine is the page process's,
// loaded once and holding what it compiled, so a worker's thread asks for what
// it needs of it, a message each way. The worker's own host checks a graph and
// keeps its tensors (`ml.ts`), as a page's does; what crosses is the checked
// graph and the bytes of a run.

import type {
  HtmlWebNN,
  HtmlWebNNContext,
  HtmlWebNNContextOptions,
  HtmlWebNNGraph,
  HtmlWebNNGraphDescription,
  WebNNSupport,
} from '../webnn.js';

/** What a worker's thread asks of the page process. `n` is the ask's number,
 *  which is that of what it makes. */
export type MLAsk =
  | { kind: 'ml'; op: 'context'; n: number; options: HtmlWebNNContextOptions }
  | {
      kind: 'ml';
      op: 'build';
      n: number;
      context: number;
      graph: HtmlWebNNGraphDescription;
    }
  | {
      kind: 'ml';
      op: 'compute';
      n: number;
      graph: number;
      inputs: Uint8Array[];
    }
  | { kind: 'ml'; op: 'free'; id: number };

/** What the page process answers. */
export type MLTell = {
  kind: 'ml';
  n: number;
  error?: string;
  accelerated?: boolean;
  outputs?: Uint8Array[];
};

// --- the worker's side ------------------------------------------------------

/** What a worker is told of its page's engine as it starts. */
export interface MLInit {
  support: WebNNSupport;
  maxMemory?: number;
}

export const mlInit = (engine: HtmlWebNN | undefined): MLInit | null =>
  engine
    ? {
        // a copy: an engine's own object may hold what no message carries
        support: JSON.parse(JSON.stringify(engine.support)) as WebNNSupport,
        maxMemory: engine.maxMemory,
      }
    : null;

export class MLProxy implements HtmlWebNN {
  readonly support: WebNNSupport;
  readonly maxMemory?: number;
  private _seq = 0;
  private readonly _asked = new Map<
    number,
    { resolve(m: MLTell): void; reject(error: Error): void }
  >();

  constructor(
    init: MLInit,
    private readonly _post: (m: MLAsk) => void,
  ) {
    this.support = init.support;
    this.maxMemory = init.maxMemory;
  }

  private _ask(of: (n: number) => MLAsk): Promise<MLTell> {
    const n = ++this._seq;
    return new Promise((resolve, reject) => {
      this._asked.set(n, { resolve, reject });
      this._post(of(n));
    });
  }

  private _free(id: number): void {
    this._post({ kind: 'ml', op: 'free', id });
  }

  async createContext(
    options: HtmlWebNNContextOptions,
  ): Promise<HtmlWebNNContext> {
    const made = await this._ask((n) => ({
      kind: 'ml',
      op: 'context',
      n,
      options,
    }));
    return {
      accelerated: made.accelerated === true,
      build: async (graph): Promise<HtmlWebNNGraph> => {
        const built = await this._ask((n) => ({
          kind: 'ml',
          op: 'build',
          n,
          context: made.n,
          graph,
        }));
        return {
          compute: async (inputs) => {
            const ran = await this._ask((n) => ({
              kind: 'ml',
              op: 'compute',
              n,
              graph: built.n,
              inputs,
            }));
            return ran.outputs ?? [];
          },
          destroy: () => this._free(built.n),
        };
      },
      destroy: () => this._free(made.n),
    };
  }

  /** What the page process answered. */
  heard(m: MLTell): void {
    const asked = this._asked.get(m.n);
    this._asked.delete(m.n);
    if (m.error !== undefined) asked?.reject(new Error(m.error));
    else asked?.resolve(m);
  }
}

// --- the page process's side ------------------------------------------------

export class MLRelay {
  private readonly _contexts = new Map<number, HtmlWebNNContext>();
  private readonly _graphs = new Map<number, HtmlWebNNGraph>();
  private _disposed = false;

  constructor(
    private readonly _engine: () => HtmlWebNN | undefined,
    private readonly _post: (m: MLTell) => void,
  ) {}

  /** What the worker's thread asked. */
  heard(m: MLAsk): void {
    if (this._disposed) return;
    if (m.op === 'free') {
      this._contexts.get(m.id)?.destroy();
      this._graphs.get(m.id)?.destroy();
      this._contexts.delete(m.id);
      this._graphs.delete(m.id);
      return;
    }
    this._do(m).then(
      (answer) => this._tell({ kind: 'ml', n: m.n, ...answer }),
      (error: unknown) =>
        this._tell({
          kind: 'ml',
          n: m.n,
          error: String((error as Error)?.message ?? error),
        }),
    );
  }

  private _tell(m: MLTell): void {
    if (!this._disposed) this._post(m);
  }

  private async _do(
    m: Exclude<MLAsk, { op: 'free' }>,
  ): Promise<Partial<MLTell>> {
    switch (m.op) {
      case 'context': {
        const engine = this._engine();
        if (!engine) throw new Error('There is no engine.');
        const made = await engine.createContext(m.options);
        if (this._disposed) made.destroy();
        else this._contexts.set(m.n, made);
        return { accelerated: made.accelerated === true };
      }
      case 'build': {
        const context = this._contexts.get(m.context);
        if (!context) throw new Error('The context is gone.');
        const made = await context.build(m.graph);
        if (this._disposed) made.destroy();
        else this._graphs.set(m.n, made);
        return {};
      }
      case 'compute': {
        const graph = this._graphs.get(m.graph);
        if (!graph) throw new Error('The graph is gone.');
        return { outputs: await graph.compute(m.inputs) };
      }
    }
  }

  /** The worker ended, and what it made goes with it. */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    for (const graph of this._graphs.values()) graph.destroy();
    for (const context of this._contexts.values()) context.destroy();
    this._graphs.clear();
    this._contexts.clear();
  }
}
