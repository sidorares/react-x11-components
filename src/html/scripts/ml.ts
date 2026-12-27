// The host's half of a page's WebNN (`webnn.ts` in the realm): the tensors, the
// order things happen to them in, and the check a graph passes before an engine
// (`HtmlWebNN`, `../webnn.ts`) sees it.
//
// **A context's timeline is a promise.** What the specification enqueues on it
// — a write, a dispatch, a read, a build — starts once what was enqueued before
// it is done, so a read after a dispatch is of what the dispatch wrote, and a
// tensor destroyed after a dispatch outlives it.
//
// **What crossed is a page's word for it, and is checked whole.** A page can
// replace what the realm's half calls and send any graph, so here every operand
// is held to the engine's limits, every option to its type, and every operator
// to `webnn-ops.ts`'s rules, whose outputs have to be the ones described. An
// engine is native code: a shape that does not come of its operator, an operand
// nothing made or an axis past the end is what it would read out of bounds by.
// What is not checked is the numbers in a tensor, an index for one, which are
// the engine's to hold to its bounds as it runs.
//
// **Memory is counted, not trusted.** A document's tensors and the constants of
// its graphs come out of one budget (`HtmlWebNN.maxMemory`), and a graph whose
// operands would take more than it at any one moment is not built. A graph
// counts for a megabyte besides, since what an engine keeps of one is no small
// thing however small the graph.

import type {
  HtmlWebNN,
  HtmlWebNNContext,
  HtmlWebNNGraph,
  HtmlWebNNGraphDescription,
  HtmlWebNNOperand,
  HtmlWebNNOperator,
} from '../webnn.js';
import type { BufferClass } from './platform.js';
import { webnnOperations } from './webnn-ops.js';
import type { WebNNDescriptor, WebNNLimits } from './webnn-ops.js';

declare const Buffer: BufferClass;

/** The one set of rules, which the realm has its own copy of. */
let rules: ReturnType<typeof webnnOperations> | null = null;
export const operations = (): ReturnType<typeof webnnOperations> =>
  (rules ??= webnnOperations());

const MEMORY = 2 ** 31;
const GRAPH_COST = 2 ** 20;
/** The most operators a graph may have: far past any model there is, and what
 *  bounds the walks here. */
const MOST_OPERATORS = 100_000;

/** A graph as the realm sends it: `HtmlWebNNGraphDescription`, a constant's
 *  bytes sent ahead of it or a constant tensor's. */
interface WebNNGraphMessage {
  operands: (WebNNDescriptor & { tensor?: number })[];
  operators: HtmlWebNNOperator[];
  inputs: number[];
  outputs: number[];
}

const isIndex = (value: unknown, below: number): value is number =>
  Number.isInteger(value) &&
  (value as number) >= 0 &&
  (value as number) < below;
const bad = (message: string): never => {
  throw new TypeError(message);
};
const list = (value: unknown, most: number): unknown[] =>
  Array.isArray(value) && value.length <= most
    ? value
    : bad('The graph is malformed.');

/** A descriptor that crossed, as one of ours. */
const descriptorOf = (value: unknown): WebNNDescriptor => {
  const { dataType, shape } = (value ?? {}) as Partial<WebNNDescriptor>;
  if (typeof dataType !== 'string') return bad('A descriptor is malformed.');
  return {
    dataType,
    shape: list(shape, 32).map((n) =>
      isIndex(n, 2 ** 32) ? n : bad('A shape is malformed.'),
    ),
  };
};

const sameDescriptor = (a: WebNNDescriptor, b: WebNNDescriptor): boolean =>
  a.dataType === b.dataType &&
  a.shape.length === b.shape.length &&
  a.shape.every((size, i) => size === b.shape[i]);

/**
 * The graph a page described, held to every rule there is, or a `TypeError`
 * that says which it breaks. `constant` is the bytes of an operand the page
 * said is a constant, or null where it is none.
 */
export function checkGraph(
  message: WebNNGraphMessage,
  limits: WebNNLimits,
  maxMemory: number,
  constant: (index: number, tensor: number | undefined) => Uint8Array | null,
): HtmlWebNNGraphDescription {
  const rule = operations();
  const operators = list(message.operators, MOST_OPERATORS);
  const inputs = list(message.inputs, MOST_OPERATORS);
  const operands = list(message.operands, MOST_OPERATORS * 8).map(
    (one): HtmlWebNNOperand => descriptorOf(one),
  );
  const count = operands.length;
  const index = (value: unknown): number =>
    isIndex(value, count) ? value : bad('The graph names no operand of its.');

  /** What each operand is had from: nothing yet, or before which operator. */
  const ready = new Array<boolean>(count).fill(false);
  for (const value of inputs) {
    const i = index(value);
    if (ready[i]) bad('An input is there twice.');
    rule.checkDescriptor(operands[i]!, limits, 'input');
    ready[i] = true;
  }
  operands.forEach((operand, i) => {
    const said = (message.operands[i] as { tensor?: unknown }).tensor;
    const tensor = said === undefined ? undefined : Number(said);
    const data = constant(i, tensor);
    if (!data) return;
    if (ready[i]) bad('An input is a constant.');
    rule.checkDescriptor(operand, limits, 'constant');
    if (data.byteLength !== rule.byteLength(operand)) {
      bad('A constant is not of its length.');
    }
    operand.data = data;
    ready[i] = true;
  });

  const made: HtmlWebNNOperator[] = [];
  const isOutput = new Array<boolean>(count).fill(false);
  for (const value of operators) {
    const one = (value ?? {}) as HtmlWebNNOperator;
    const name = String(one.name);
    const signature = rule.signatureOf(name);
    const taken: Record<string, number | number[]> = {};
    const described: Record<string, WebNNDescriptor | WebNNDescriptor[]> = {};
    const known = [...signature.arguments, ...signature.options].filter((a) =>
      a.type.startsWith('operand'),
    );
    const given = (one.operands ?? {}) as Record<string, unknown>;
    for (const key of Object.keys(given)) {
      const argument = known.find((a) => a.name === key);
      if (!argument) return bad(`'${name}' takes no operand ${key}.`);
      const use = (n: unknown): number => {
        const i = index(n);
        if (!ready[i]) bad(`'${name}' takes an operand nothing has made.`);
        return i;
      };
      if (argument.type === 'operands') {
        const all = list(given[key], 8192).map(use);
        taken[key] = all;
        described[key] = all.map((i) => operands[i]!);
      } else {
        const i = use(given[key]);
        taken[key] = i;
        described[key] = operands[i]!;
      }
    }
    const result = rule.infer(
      name,
      described,
      rule.checkOptions(name, one.options),
      limits,
    );
    const outputs = list(one.outputs, 8192).map(index);
    if (outputs.length !== result.outputs.length) {
      bad(`'${name}' has ${result.outputs.length} outputs.`);
    }
    outputs.forEach((i, n) => {
      if (ready[i]) bad('An operand is made twice.');
      if (!sameDescriptor(operands[i]!, result.outputs[n]!)) {
        bad(`An output of '${name}' is not what comes of it.`);
      }
      ready[i] = true;
      isOutput[i] = true;
    });
    made.push({
      name,
      label: String(one.label ?? '').slice(0, 1000),
      operands: taken,
      options: result.options,
      outputs,
    });
  }
  const outputs = list(message.outputs, MOST_OPERATORS).map(index);
  if (!outputs.length) bad('The graph has no output.');
  for (const i of outputs) {
    if (!isOutput[i]) bad('An output is no operator’s.');
    rule.checkDescriptor(operands[i]!, limits, 'output');
  }
  const description: HtmlWebNNGraphDescription = {
    operands,
    operators: made,
    inputs: inputs as number[],
    outputs,
  };
  const peak = peakOf(description);
  if (peak > maxMemory) {
    bad(
      `The graph takes ${peak} bytes to run, past the ${maxMemory} there are.`,
    );
  }
  return description;
}

/** The most bytes a graph's operands take at once, each kept from the operator
 *  that makes it to the last that takes it. */
function peakOf(graph: HtmlWebNNGraphDescription): number {
  const rule = operations();
  const last = new Map<number, number>();
  /** What an operator made, and is let go of: a tensor and a constant stay. */
  const own = new Set(graph.operators.flatMap((operator) => operator.outputs));
  graph.operators.forEach((operator, at) => {
    for (const i of Object.values(operator.operands).flat()) last.set(i, at);
  });
  for (const i of graph.outputs) last.set(i, Infinity);
  let live = 0;
  for (const i of graph.inputs) live += rule.byteLength(graph.operands[i]!);
  for (const operand of graph.operands) live += operand.data?.byteLength ?? 0;
  let peak = live;
  graph.operators.forEach((operator, at) => {
    for (const i of operator.outputs) {
      live += rule.byteLength(graph.operands[i]!);
    }
    peak = Math.max(peak, live);
    const done = new Set([
      ...Object.values(operator.operands).flat(),
      ...operator.outputs,
    ]);
    for (const i of done) {
      // an output nothing takes goes at once
      if (own.has(i) && (last.get(i) ?? at) === at)
        live -= rule.byteLength(graph.operands[i]!);
    }
  });
  return peak;
}

interface Context {
  id: number;
  engine: HtmlWebNNContext | null;
  /** The timeline: settled once everything enqueued so far is done. */
  tail: Promise<void>;
  gone: boolean;
}

interface Tensor {
  context: Context;
  descriptor: WebNNDescriptor;
  bytes: Uint8Array;
  constant: boolean;
  gone: boolean;
}

interface Graph {
  context: Context;
  engine: HtmlWebNNGraph | null;
  inputs: WebNNDescriptor[];
  outputs: WebNNDescriptor[];
  /** What it took of the budget. */
  cost: number;
  gone: boolean;
}

/** What the host gives this. */
export interface MLSeams {
  engine(): HtmlWebNN | undefined;
  /** Answer the realm, through `__ml`. */
  tell(value: unknown[]): void;
  /** Something a page has no other way to hear of (WebNN issue 778). */
  warn(message: string): void;
}

const messageOf = (error: unknown): string => {
  try {
    return String((error as Error)?.message ?? error).slice(0, 2000);
  } catch {
    return 'The engine failed.';
  }
};

const bytesOf = (text: string): Uint8Array => {
  const from = Buffer.from(text, 'base64');
  // a copy of its own: a small `Buffer` is a view on a pool others share
  const bytes = new Uint8Array(from.length);
  bytes.set(from);
  return bytes;
};
const base64Of = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64',
  );

export class PageML {
  private readonly _contexts = new Map<number, Context>();
  private readonly _tensors = new Map<number, Tensor>();
  private readonly _graphs = new Map<number, Graph>();
  /** The constants of a graph on its way, by its number and the operand's. */
  private readonly _constants = new Map<number, Map<number, Uint8Array>>();
  private _used = 0;
  private _limits: WebNNLimits | null = null;
  private _disposed = false;

  constructor(private readonly _seams: MLSeams) {}

  private get _engine(): HtmlWebNN | undefined {
    return this._seams.engine();
  }

  /** What `opSupportLimits()` answers, as JSON, or '' with no engine. */
  has(): string {
    const engine = this._engine;
    if (!engine) return '';
    this._limits ??= operations().limits(engine.support);
    return JSON.stringify(this._limits);
  }

  private _need(): WebNNLimits {
    if (!this._limits) this.has();
    return this._limits ?? bad('There is no engine.');
  }

  private get _budget(): number {
    return this._engine?.maxMemory ?? MEMORY;
  }

  /** Takes bytes of the budget, or throws. */
  private _take(bytes: number): void {
    if (this._used + bytes > this._budget) {
      throw new Error(
        `The document's tensors and graphs would take more than the ${this._budget} bytes there are.`,
      );
    }
    this._used += bytes;
  }

  private _answer(id: number, value: unknown): void {
    if (!this._disposed) this._seams.tell([id, true, value]);
  }

  private _refuse(id: number, name: string, error: unknown): void {
    if (!this._disposed) this._seams.tell([id, false, messageOf(error), name]);
  }

  /** Enqueues steps on a context's timeline. They run whatever became of what
   *  was before them, but not once the context is lost. */
  private _enqueue(context: Context, steps: () => unknown): void {
    context.tail = context.tail.then(async () => {
      if (context.gone || this._disposed) return;
      try {
        await steps();
      } catch (error) {
        this._seams.warn(`WebNN: ${messageOf(error)}`);
      }
    });
  }

  /** What the realm asks and waits for the answer of. */
  ask(id: number, json: string, base64: string): void {
    const request = JSON.parse(json) as Record<string, unknown>;
    const kind = request.ask;
    if (kind === 'context') {
      this._createContext(id, request);
      return;
    }
    if (kind === 'read') {
      const tensor = this._tensors.get(Number(request.tensor));
      if (!tensor) {
        this._later(id, 'InvalidStateError', 'The tensor is gone.');
        return;
      }
      this._enqueue(tensor.context, () => {
        if (!tensor.gone) this._answer(id, base64Of(tensor.bytes));
      });
      return;
    }
    const context = this._contexts.get(Number(request.context));
    if (!context) {
      this._later(id, 'InvalidStateError', 'The context is gone.');
      return;
    }
    const own = Number(request.id);
    if (this._tensors.has(own) || this._graphs.has(own)) return;
    if (kind === 'tensor')
      this._createTensor(id, own, context, request, base64);
    else if (kind === 'graph') this._build(id, own, context, request);
  }

  /** A refusal known at once is told in its turn all the same: the realm is in
   *  the op that asks. */
  private _later(
    id: number,
    name: string,
    error: unknown,
    context?: Context,
  ): void {
    const tell = (): void => this._refuse(id, name, error);
    if (context) this._enqueue(context, tell);
    else void Promise.resolve().then(tell);
  }

  private _createContext(id: number, request: Record<string, unknown>): void {
    const own = Number(request.id);
    const engine = this._engine;
    if (!engine || this._contexts.has(own)) {
      this._later(id, 'NotSupportedError', 'There is no engine.');
      return;
    }
    const power = request.powerPreference;
    const context: Context = {
      id: own,
      engine: null,
      tail: Promise.resolve(),
      gone: false,
    };
    this._contexts.set(own, context);
    context.tail = Promise.resolve()
      .then(() =>
        engine.createContext({
          powerPreference:
            power === 'high-performance' || power === 'low-power'
              ? power
              : 'default',
          accelerated: request.accelerated !== false,
        }),
      )
      .then(
        (made) => {
          if (context.gone || this._disposed) {
            made.destroy();
            return;
          }
          context.engine = made;
          this._answer(id, made.accelerated === true);
        },
        (error) => {
          context.gone = true;
          this._contexts.delete(own);
          this._refuse(id, 'NotSupportedError', error);
        },
      );
  }

  private _createTensor(
    id: number,
    own: number,
    context: Context,
    request: Record<string, unknown>,
    base64: string,
  ): void {
    const constant = request.constant === true;
    let tensor: Tensor;
    try {
      const descriptor = descriptorOf(request.descriptor);
      const rule = operations();
      rule.checkDescriptor(
        descriptor,
        this._need(),
        constant ? 'constant' : 'input',
      );
      const length = rule.byteLength(descriptor);
      const given = constant ? bytesOf(base64) : null;
      if (given && given.length !== length)
        bad('The data is of another length.');
      this._take(length);
      try {
        const bytes = given ?? new Uint8Array(length);
        tensor = { context, descriptor, bytes, constant, gone: false };
      } catch (error) {
        this._used -= length;
        throw error;
      }
    } catch (error) {
      this._later(id, 'UnknownError', error, context);
      return;
    }
    this._tensors.set(own, tensor);
    this._enqueue(context, () => this._answer(id, null));
  }

  /** A constant of a graph that is about to be asked for. */
  constant(graph: number, index: number, base64: string): void {
    let all = this._constants.get(graph);
    if (!all) this._constants.set(graph, (all = new Map()));
    const bytes = bytesOf(base64);
    // counted as they come, and handed on to the graph's own count
    this._take(bytes.length);
    if (all.has(index)) this._used -= all.get(index)!.length;
    all.set(index, bytes);
  }

  private _build(
    id: number,
    own: number,
    context: Context,
    request: Record<string, unknown>,
  ): void {
    const constants = this._constants.get(own) ?? new Map<number, Uint8Array>();
    this._constants.delete(own);
    let cost = 0;
    for (const bytes of constants.values()) cost += bytes.length;
    let description: HtmlWebNNGraphDescription;
    try {
      this._take(GRAPH_COST);
      cost += GRAPH_COST;
      description = checkGraph(
        request as unknown as WebNNGraphMessage,
        this._need(),
        this._budget,
        (index, tensor) => {
          if (tensor === undefined) return constants.get(index) ?? null;
          const from = this._tensors.get(tensor);
          return from?.constant && from.context === context
            ? from.bytes
            : bad('There is no such constant tensor.');
        },
      );
    } catch (error) {
      this._used -= cost;
      this._later(id, 'OperationError', error, context);
      return;
    }
    const at = (i: number): WebNNDescriptor => description.operands[i]!;
    const graph: Graph = {
      context,
      engine: null,
      inputs: description.inputs.map(at),
      outputs: description.outputs.map(at),
      cost,
      gone: false,
    };
    this._graphs.set(own, graph);
    this._enqueue(context, async () => {
      try {
        const made = await context.engine!.build(description);
        if (graph.gone || context.gone || this._disposed) made.destroy();
        else graph.engine = made;
      } catch (error) {
        this._graphs.delete(own);
        this._dropGraph(graph);
        this._refuse(id, 'OperationError', error);
        return;
      }
      this._answer(id, null);
    });
  }

  write(id: number, base64: string): void {
    const tensor = this._tensors.get(id);
    if (!tensor || tensor.constant) return;
    const bytes = bytesOf(base64);
    if (bytes.length !== tensor.bytes.length) return;
    this._enqueue(tensor.context, () => {
      tensor.bytes = bytes;
    });
  }

  dispatch(id: number, json: string): void {
    const graph = this._graphs.get(id);
    if (!graph) return;
    const [inputs, outputs] = JSON.parse(json) as [unknown, unknown];
    const seen = new Set<Tensor>();
    const tensors = (ids: unknown, wanted: WebNNDescriptor[]): Tensor[] =>
      list(ids, wanted.length).map((one, i) => {
        const tensor = this._tensors.get(Number(one));
        if (
          !tensor ||
          tensor.constant ||
          tensor.context !== graph.context ||
          seen.has(tensor) ||
          !sameDescriptor(tensor.descriptor, wanted[i]!)
        ) {
          return bad('The graph is dispatched with a tensor not of its own.');
        }
        seen.add(tensor);
        return tensor;
      });
    const from = tensors(inputs, graph.inputs);
    const to = tensors(outputs, graph.outputs);
    if (from.length !== graph.inputs.length) return;
    if (to.length !== graph.outputs.length) return;
    this._enqueue(graph.context, async () => {
      if (!graph.engine) return;
      const made = await graph.engine.compute(from.map((one) => one.bytes));
      to.forEach((tensor, i) => {
        const bytes = made[i];
        if (bytes?.byteLength === tensor.bytes.length) tensor.bytes = bytes;
        else bad('The engine made an output of another length.');
      });
    });
  }

  /** Lets go of something once what was asked before it is done, which goes on
   *  for a context that is lost too. */
  private _release(context: Context, drop: () => void): void {
    context.tail = context.tail.then(drop);
  }

  free(kind: string, id: number): void {
    if (kind === 'context') {
      const context = this._contexts.get(id);
      if (!context) return;
      this._contexts.delete(id);
      // what is under way ends first, and nothing after it starts
      context.gone = true;
      for (const [own, one] of this._tensors) {
        if (one.context === context) this.free('tensor', own);
      }
      for (const [own, one] of this._graphs) {
        if (one.context === context) this.free('graph', own);
      }
      this._release(context, () => context.engine?.destroy());
    } else if (kind === 'tensor') {
      const tensor = this._tensors.get(id);
      if (!tensor) return;
      this._tensors.delete(id);
      this._release(tensor.context, () => {
        tensor.gone = true;
        this._used -= tensor.bytes.length;
      });
    } else if (kind === 'graph') {
      const graph = this._graphs.get(id);
      if (!graph) return;
      this._graphs.delete(id);
      this._release(graph.context, () => this._dropGraph(graph));
    }
  }

  private _dropGraph(graph: Graph): void {
    if (graph.gone) return;
    graph.gone = true;
    this._used -= graph.cost;
    graph.engine?.destroy();
    graph.engine = null;
  }

  /** The bytes of the budget taken, for a test. */
  get used(): number {
    return this._used;
  }

  dispose(): void {
    if (this._disposed) return;
    for (const id of [...this._contexts.keys()]) this.free('context', id);
    this._disposed = true;
    this._constants.clear();
  }
}
