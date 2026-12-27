// A page's WebNN: the seam `navigator.ml` runs on (`HtmlScripts.webnn`). With
// no seam a page has no `navigator.ml`, as in Firefox and Safari, and a page
// that uses it runs its model in WebAssembly instead.
//
// **The seam is an engine of graphs, and knows nothing of a page.** The realm
// has WebNN's own classes, validates what a page builds and describes the graph
// it comes to (`scripts/webnn.ts`); the host holds that description to the same
// rules again, keeps the tensors, their order and how much memory they take
// (`scripts/ml.ts`); and what is left is this: compile a graph that is known to
// be well formed, and work out its outputs from its inputs.
//
// **Everything is a `Uint8Array` or a plain object**, so an engine can be a
// thread or a process away, and one for a worker's realm is (`scripts/
// ml-relay.ts`).

import type {
  WebNNDescriptor,
  WebNNOptions,
  WebNNSupport,
} from './scripts/webnn-ops.js';

export type { WebNNDescriptor, WebNNOptions, WebNNSupport };

/** What a page asked of a context (`MLContextOptions`), which an engine is
 *  free to take as the preference it is. */
export interface HtmlWebNNContextOptions {
  powerPreference: 'default' | 'high-performance' | 'low-power';
  accelerated: boolean;
}

/** An operand of a graph: a constant where it has its bytes. */
export interface HtmlWebNNOperand extends WebNNDescriptor {
  /** The constant's elements, little endian. Not to be changed. */
  data?: Uint8Array;
}

/** An operation: the names are the specification's, of the methods of
 *  `MLGraphBuilder`, their arguments and their options. */
export interface HtmlWebNNOperator {
  name: string;
  /** What the page called it, for a message. */
  label: string;
  /** The operands it takes, as indexes in the graph's: a list for `concat`'s
   *  `inputs`, and one an application left out is not there. */
  operands: Record<string, number | number[]>;
  /** Its other arguments and its options, every default filled in. A number is
   *  cast to the data type of the operator's input, and may be text: see
   *  `WebNNOptions`. */
  options: WebNNOptions;
  outputs: number[];
}

/** A graph, checked: every operator is after those whose outputs it takes, and
 *  every shape is what the specification says comes of it. */
export interface HtmlWebNNGraphDescription {
  operands: HtmlWebNNOperand[];
  operators: HtmlWebNNOperator[];
  /** The operands that are inputs and outputs, in the order `compute` has
   *  them. One operand may be two outputs. */
  inputs: number[];
  outputs: number[];
}

/** A compiled graph. */
export interface HtmlWebNNGraph {
  /** The outputs' elements, of the inputs'. An input is not to be changed, or
   *  read once the promise has settled; an output is the caller's. */
  compute(inputs: Uint8Array[]): Promise<Uint8Array[]>;
  destroy(): void;
}

export interface HtmlWebNNContext {
  /** Whether it runs on a parallel accelerator, whatever was asked for: what
   *  `MLContext.accelerated` answers. */
  readonly accelerated: boolean;
  /** Compiles a graph. A rejection is the page's `OperationError`. */
  build(graph: HtmlWebNNGraphDescription): Promise<HtmlWebNNGraph>;
  destroy(): void;
}

export interface HtmlWebNN {
  /** What it runs, from which `opSupportLimits()` is worked out. */
  readonly support: WebNNSupport;
  /**
   * The most bytes a document's tensors and constants may take together, and a
   * graph's operands at any one moment of its run. Default two gigabytes.
   */
  readonly maxMemory?: number;
  /** A rejection is the page's `NotSupportedError`. */
  createContext(options: HtmlWebNNContextOptions): Promise<HtmlWebNNContext>;
}
