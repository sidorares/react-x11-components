// WebNN, as a page's scripts see it: `navigator.ml`, a context and its tensors,
// a graph's builder and the graph it builds
// (https://www.w3.org/TR/webnn/), over an engine the host hands in
// (`HtmlScripts.webnn`, `src/html/webnn.ts`).
//
// **This function is source text**, as `installDom` is (`dom.ts`): the engine
// hands it to the context through `Function.prototype.toString()`, so it closes
// over nothing.
//
// The line between this and the host (`ml.ts`) is the specification's: this is
// everything a method does before it "enqueues steps to the timeline". A graph
// is built here, whole, out of descriptors: every `MLOperand` is a number, and
// nothing crosses until `build()`, which sends the operators the outputs come
// of and the bytes of the constants among them. What an operation takes is
// `webnn-ops.ts`'s to say, which the host asks again over what crossed.
//
// **Nothing but primitives crosses**: a description is JSON, bytes are base64,
// and an answer comes back through `__ml` under the number it was asked by.
//
// **With no engine there is no `navigator.ml`** (`available` false). Firefox
// and Safari have none, and what a page that uses WebNN does about it is to run
// its model in WebAssembly. A `navigator.ml` whose `createContext()` rejects is
// allowed by the specification and is no browser's: a page that tests for the
// attribute, as ONNX Runtime Web does, would pick WebNN and fail.

import type {
  WebNNArgument,
  WebNNDescriptor,
  WebNNLimits,
  webnnOperations,
} from './webnn-ops.js';

/** What `installDom` hands this. */
export interface WebNNDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown, d?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  DOMException: unknown;
  /** Web IDL's checks, put on an interface's members. */
  idlAttributes(Interface: unknown): void;
  idlOperations(
    Interface: unknown,
    required?: Record<string, number>,
    promised?: readonly string[],
  ): void;
  /** Whether the realm's document may use the `webnn` feature. */
  allowed(): boolean;
  isGPUDevice(value: unknown): boolean;
  bytesOfBase64(text: string): Uint8Array;
  base64OfBytes(bytes: Uint8Array): string;
  /** Call `fn`, which must not hold `object`, once nothing holds `object`. */
  collected(object: object, fn: () => void): void;
  /** What each operation takes (`webnn-ops.ts`). */
  operations: typeof webnnOperations;
}

/** What `installDom` has of this. */
export interface WebNNInternals {
  /** Whether the host has an engine: with none, no `navigator.ml`. */
  available: boolean;
  /** `navigator.ml`. */
  ml: unknown;
  /** The interfaces, for the global. */
  interfaces: Record<string, unknown>;
}

export function installWebNN(deps: WebNNDeps): WebNNInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const call: Any = D.call;
  const DOMException: Any = D.DOMException;

  // taken before any page code runs
  const P: Any = Promise;
  const stringify: Any = JSON.stringify;
  const parse: Any = JSON.parse;
  const freeze: Any = Object.freeze;
  const isView: Any = ArrayBuffer.isView;
  const getter = (of: Any, name: Any): Any =>
    Object.getOwnPropertyDescriptor(of, name)!.get;
  const typed: Any = Object.getPrototypeOf(Uint8Array.prototype);
  const tagOf = getter(typed, Symbol.toStringTag);
  const typedPart = {
    buffer: getter(typed, 'buffer'),
    offset: getter(typed, 'byteOffset'),
    length: getter(typed, 'byteLength'),
  };
  const viewPart = {
    buffer: getter(DataView.prototype, 'buffer'),
    offset: getter(DataView.prototype, 'byteOffset'),
    length: getter(DataView.prototype, 'byteLength'),
  };
  const bufferLength = getter(ArrayBuffer.prototype, 'byteLength');
  // by its tag and no `instanceof`: a shared `WebAssembly.Memory`'s buffer is
  // one where the global is gone (docs/prd-cross-origin-isolation.md)
  let sharedLength: Any = null;
  const lengthOfShared = (value: Any): number | null => {
    try {
      sharedLength ??= getter(Object.getPrototypeOf(value), 'byteLength');
      return sharedLength.call(value);
    } catch {
      return null;
    }
  };

  const told = (() => {
    try {
      const answer = call('ml', 'has');
      return typeof answer === 'string' && answer ? parse(answer) : null;
    } catch {
      return null;
    }
  })();
  if (!told) return { available: false, ml: null, interfaces: {} };
  const limits = told as WebNNLimits;
  const OPS = D.operations() as ReturnType<typeof webnnOperations>;

  // --- the slots ----------------------------------------------------------------

  const S = new WeakMap<object, Any>();
  const slotOf = (value: Any, Class: Any): Any =>
    value !== null && typeof value === 'object' && value instanceof Class
      ? S.get(value)
      : undefined;
  let making = false;
  const illegal = (): void => {
    if (!making) throw new TypeError('Illegal constructor');
  };
  const made = (Class: Any, slot: Any): Any => {
    making = true;
    let object: Any;
    try {
      object = new Class();
    } finally {
      making = false;
    }
    S.set(object, slot);
    return object;
  };
  let ids = 0;
  const nextId = (): number => {
    ids += 1;
    return ids;
  };

  // --- what is asked of the host --------------------------------------------------

  interface Asked {
    context: Any;
    /** A tensor whose `destroy()` rejects it, and its object, which has to
     *  outlive the answer or being collected would destroy it. */
    tensor: Any;
    holds: Any;
    resolve(value: Any): void;
    reject(error: Any): void;
  }
  const pending = new Map<number, Asked>();
  const lostError = (): Any =>
    new DOMException('The context is lost.', 'InvalidStateError');
  /** Ask the engine something: the promise a method answers, settled with what
   *  `done` makes of the answer, and rejected as soon as the context is lost. */
  const ask = (
    context: Any,
    request: Any,
    bytes: Uint8Array | null,
    done: (answer: Any) => Any,
    tensor: Any = null,
    holds: Any = null,
  ): Any =>
    new P((resolve: Any, reject: Any) => {
      const id = nextId();
      const settled: Asked = {
        context,
        tensor,
        holds,
        resolve: (answer) => {
          try {
            resolve(done(answer));
          } catch (error) {
            reject(error);
          }
        },
        reject,
      };
      pending.set(id, settled);
      try {
        call(
          'ml',
          'ask',
          id,
          stringify(request),
          bytes ? D.base64OfBytes(bytes) : '',
        );
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  D.entry('__ml', () => {
    const [id, ok, value, name] = D.input() as [number, boolean, Any, string];
    // a context's engine is gone, which nobody asked
    if (id === 0) {
      contexts.get(Number(value))?.lose(String(name));
      return;
    }
    const asked = pending.get(id);
    if (!asked) return;
    pending.delete(id);
    if (ok) asked.resolve(value);
    else asked.reject(new DOMException(String(value), String(name)));
  });
  const settleAll = (of: (asked: Asked) => boolean): void => {
    for (const [id, asked] of [...pending]) {
      if (!of(asked)) continue;
      pending.delete(id);
      asked.reject(lostError());
    }
  };

  // --- Web IDL ----------------------------------------------------------------------

  const type = (message: string): never => {
    throw new TypeError(message);
  };
  const MOST = 4294967295;
  /** `[EnforceRange]` of a type from `low` to `high`. */
  const enforced = (value: Any, low: number, high: number): number => {
    const n = +value;
    const whole = Math.trunc(n);
    if (n - n !== 0 || whole < low || whole > high) {
      type(`The value ${String(value)} is outside the range of its type.`);
    }
    return whole + 0;
  };
  const enumerated = (value: Any, name: string): string => {
    const text = `${value}`;
    if (!OPS.enums[name]!.includes(text)) {
      type(`The provided value '${text}' is not a valid enum value.`);
    }
    return text;
  };
  const sequence = (value: Any, each: (item: Any) => Any): Any[] => {
    const iterate =
      value !== null &&
      (typeof value === 'object' || typeof value === 'function')
        ? value[Symbol.iterator]
        : undefined;
    if (typeof iterate !== 'function') type('The value is no sequence.');
    const iterator = iterate.call(value);
    const next = iterator.next;
    const out: Any[] = [];
    for (;;) {
      const step = next.call(iterator);
      if (step === null || typeof step !== 'object')
        type('No iterator result.');
      if (step.done) return out;
      out.push(each(step.value));
    }
  };
  const dictionary = (value: Any): Any => {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' && typeof value !== 'function') {
      type('The provided value is not an object.');
    }
    return value;
  };
  const usv = (value: Any): string => {
    if (typeof value === 'symbol') type('A symbol is no string.');
    const text = `${value}`;
    let out = '';
    for (const one of text) {
      const code = one.codePointAt(0)!;
      out += code >= 0xd800 && code <= 0xdfff ? '\ufffd' : one;
    }
    return out;
  };
  /** `MLNumber`: a bigint or an unrestricted double. */
  const mlNumber = (value: Any): number | bigint =>
    typeof value === 'bigint' ? value : +value;
  const operandOf = (value: Any): Any => {
    if (!slotOf(value, MLOperand)) {
      type("The provided value is not of type 'MLOperand'.");
    }
    return value;
  };
  const converted = (value: Any, of: string): Any => {
    switch (of) {
      case 'operand':
        return operandOf(value);
      case 'operands':
        return sequence(value, operandOf);
      case 'u32':
        return enforced(value, 0, MOST);
      case 'i32':
        return enforced(value, -2147483648, 2147483647);
      case 'wrap32':
        return +value >>> 0;
      case 'u32s':
        return sequence(value, (item) => enforced(item, 0, MOST));
      case 'wrap32s':
        return sequence(value, (item) => +item >>> 0);
      case 'splits':
        return value !== null &&
          (typeof value === 'object' || typeof value === 'function') &&
          typeof value[Symbol.iterator] === 'function'
          ? converted(value, 'u32s')
          : enforced(value, 0, MOST);
      case 'boolean':
        return !!value;
      case 'double': {
        const n = +value;
        if (n - n !== 0) type('The provided double value is non-finite.');
        return n;
      }
      case 'floats':
        return sequence(value, (item) => {
          const n = Math.fround(+item);
          if (n - n !== 0) type('The provided float value is non-finite.');
          return n;
        });
      case 'number':
        return mlNumber(value);
      case 'activations':
        return sequence(value, (item) => enumerated(item, 'activation'));
    }
    return enumerated(value, of);
  };
  /** An option's number, as JSON carries one. */
  const carried = (value: Any): Any => {
    if (typeof value === 'bigint') {
      // past every type's range, one is as good as another
      const most = 2n ** 64n;
      return `${value > most ? most : value < -most ? -most : value}n`;
    }
    if (typeof value !== 'number') return value;
    if (value - value !== 0) return String(value);
    return value === 0 && 1 / value < 0 ? '-0' : value;
  };

  const descriptorOf = (value: Any): Any => {
    const from = dictionary(value);
    const dataType = from.dataType;
    if (dataType === undefined) type('The member dataType is required.');
    const of = enumerated(dataType, 'dataType');
    const shape = from.shape;
    if (shape === undefined) type('The member shape is required.');
    return { dataType: of, shape: converted(shape, 'u32s') };
  };

  /** What a view of each kind may hold (WebNN, "MLOperandDataType and
   *  ArrayBufferView compatibility"). `Uint16Array` is float16's too: a
   *  runtime with no `Float16Array` has no other, and pages that shipped
   *  before it was there hand one in, which every implementation takes. */
  const VIEWS: Record<string, string[]> = {
    float32: ['Float32Array'],
    float16: ['Float16Array', 'Uint16Array'],
    bfloat16: ['Uint16Array'],
    float8e4m3: ['Uint8Array'],
    int32: ['Int32Array'],
    uint32: ['Uint32Array'],
    int64: ['BigInt64Array'],
    uint64: ['BigUint64Array'],
    int8: ['Int8Array'],
    uint8: ['Uint8Array', 'Uint8ClampedArray'],
  };
  interface Source {
    buffer: Any;
    offset: number;
    length: number;
    /** A view's kind, or '' for a buffer. */
    kind: string;
  }
  /** `AllowSharedBufferSource`: the bytes a value is of, read once. */
  const sourceOf = (value: Any): Source => {
    if (value !== null && typeof value === 'object') {
      if (isView(value)) {
        const kind = tagOf.call(value) ?? 'DataView';
        const part = kind === 'DataView' ? viewPart : typedPart;
        try {
          return {
            buffer: part.buffer.call(value),
            offset: part.offset.call(value),
            length: part.length.call(value),
            kind,
          };
        } catch {
          // a `DataView` of a detached buffer throws where a typed array says 0
          return { buffer: null, offset: 0, length: 0, kind };
        }
      }
      let length: number | null = null;
      try {
        length = bufferLength.call(value);
      } catch {
        if (Object.prototype.toString.call(value).includes('SharedArray')) {
          length = lengthOfShared(value);
        }
      }
      if (length !== null)
        return { buffer: value, offset: 0, length, kind: '' };
    }
    return type(
      "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
    );
  };
  /** "Validate buffer with descriptor". A tensor is written from and read into
   *  a view of any kind, as its tests and Chromium have it, where the
   *  specification asks for one of the tensor's data type, and what it is
   *  read into may have room to spare. */
  const fits = (from: Source, descriptor: WebNNDescriptor, use = ''): void => {
    const length = OPS.byteLength(descriptor);
    if (use === 'read' ? from.length < length : from.length !== length) {
      type(
        `The buffer has ${from.length} bytes, and the descriptor ${length} bytes.`,
      );
    }
    if (
      !use &&
      from.kind &&
      from.kind !== 'Uint8Array' &&
      !VIEWS[descriptor.dataType]!.includes(from.kind)
    ) {
      type(`A ${from.kind} does not hold ${descriptor.dataType}.`);
    }
  };
  const copied = (from: Source): Uint8Array => {
    const bytes = new Uint8Array(from.length);
    bytes.set(new Uint8Array(from.buffer, from.offset, from.length));
    return bytes;
  };

  // --- the context --------------------------------------------------------------------

  /** Each context that is not lost, for the host to say one is: a context
   *  holds its engine until it is destroyed or its document goes. */
  const contexts = new Map<number, Any>();

  const contextOf = (value: Any): Any => {
    const slot = slotOf(value, MLContext);
    if (!slot) type("The provided value is not of type 'MLContext'.");
    return slot;
  };
  const alive = (slot: Any): void => {
    if (slot.lost) throw lostError();
  };
  const tensorIn = (value: Any): Any => {
    const tensor = slotOf(value, MLTensor);
    if (!tensor) type("The provided value is not of type 'MLTensor'.");
    return tensor;
  };
  /** Holds a tensor to be this context's, and there to be used. */
  const usable = (slot: Any, tensor: Any): Any => {
    if (tensor.context !== slot) type('The tensor is of another context.');
    alive(slot);
    // the specification has a TypeError; its tests, and Chromium, have this
    if (tensor.destroyed) {
      throw new DOMException('The tensor is destroyed.', 'InvalidStateError');
    }
    return tensor;
  };
  const destroyTensor = (tensor: Any): void => {
    if (tensor.destroyed) return;
    tensor.destroyed = true;
    settleAll((asked) => asked.tensor === tensor);
    call('ml', 'free', 'tensor', tensor.id);
  };
  const dropTensor = (tensor: Any): void => {
    destroyTensor(tensor);
    tensor.context.tensors.delete(tensor);
  };
  const destroyGraph = (graph: Any): void => {
    if (graph.destroyed) return;
    graph.destroyed = true;
    call('ml', 'free', 'graph', graph.id);
  };

  const dropGraph = (graph: Any): void => {
    destroyGraph(graph);
    graph.context.graphs.delete(graph);
  };

  /** `record<USVString, …>`, by name. */
  const named = (value: Any, each: (item: Any) => Any): Map<string, Any> => {
    if (
      value === null ||
      (typeof value !== 'object' && typeof value !== 'function')
    ) {
      type('The provided value is not an object.');
    }
    const out = new Map<string, Any>();
    for (const key of Reflect.ownKeys(value)) {
      const own = Reflect.getOwnPropertyDescriptor(value, key);
      if (!own?.enumerable) continue;
      out.set(usv(key), each(value[key as string]));
    }
    return out;
  };

  const sameDescriptor = (a: WebNNDescriptor, b: WebNNDescriptor): boolean =>
    a.dataType === b.dataType &&
    a.shape.length === b.shape.length &&
    a.shape.every((size, i) => size === b.shape[i]);

  class MLContext {
    constructor() {
      illegal();
    }
    dispatch(graph: Any, inputs: Any, outputs: Any): void {
      const slot = S.get(this);
      const of = slotOf(graph, MLGraph);
      if (!of) type("The provided value is not of type 'MLGraph'.");
      const given = [
        named(inputs, tensorIn),
        named(outputs, tensorIn),
      ] as const;
      if (of.context !== slot) type('The graph is of another context.');
      if (of.destroyed || slot.lost) {
        throw new DOMException('The graph is destroyed.', 'InvalidStateError');
      }
      const all = new Set<Any>();
      for (const one of [...given[0].values(), ...given[1].values()]) {
        if (all.has(one)) type('A tensor is there twice.');
        all.add(one);
        usable(slot, one);
      }
      const sent = given.map((map, i) => {
        const wanted: Map<string, WebNNDescriptor> = i ? of.outputs : of.inputs;
        if (map.size !== wanted.size) {
          type(`The graph has ${wanted.size} ${i ? 'outputs' : 'inputs'}.`);
        }
        const ids: number[] = [];
        for (const [name, descriptor] of wanted) {
          const one = map.get(name);
          if (!one) type(`There is no tensor for '${name}'.`);
          if (one.constant) type('A constant tensor is no input or output.');
          if (!sameDescriptor(one.descriptor, descriptor)) {
            type(`The tensor for '${name}' is not of its descriptor.`);
          }
          ids.push(one.id);
        }
        return ids;
      });
      call('ml', 'dispatch', of.id, stringify(sent));
    }
    createTensor(descriptor: Any): Any {
      const slot = S.get(this);
      const from = dictionary(descriptor);
      const of = descriptorOf(from);
      of.readable = !!from.readable;
      of.writable = !!from.writable;
      return makeTensor(slot, of, null);
    }
    createExportableTensor(descriptor: Any, gpuDevice: Any): Any {
      const slot = S.get(this);
      descriptorOf(descriptor);
      if (!D.isGPUDevice(gpuDevice)) {
        type("The provided value is not of type 'GPUDevice'.");
      }
      alive(slot);
      throw new DOMException(
        'This context exports no tensor to a GPUDevice.',
        'NotSupportedError',
      );
    }
    createConstantTensor(descriptor: Any, inputData: Any): Any {
      const slot = S.get(this);
      const of = descriptorOf(descriptor);
      const from = sourceOf(inputData);
      alive(slot);
      OPS.checkDescriptor(of, limits, 'constant');
      fits(from, of);
      return makeTensor(slot, of, copied(from));
    }
    readTensor(tensor: Any): Any {
      const slot = S.get(this);
      const byob = arguments.length > 1;
      const from = usable(slot, tensorIn(tensor));
      const into = byob ? arguments[1] : null;
      const to = byob ? sourceOf(into) : null;
      if (!from.descriptor.readable) type('The tensor is not readable.');
      if (to) fits(to, from.descriptor, 'read');
      return ask(
        slot,
        { ask: 'read', tensor: from.id },
        null,
        (answer) => {
          const bytes: Uint8Array = D.bytesOfBase64(answer);
          if (!to) {
            const whole = new Uint8Array(bytes.length);
            whole.set(bytes);
            return whole.buffer;
          }
          const now = sourceOf(into);
          if (now.length < bytes.length) type('The buffer is detached.');
          new Uint8Array(now.buffer, now.offset, bytes.length).set(bytes);
          return undefined;
        },
        from,
        tensor,
      );
    }
    writeTensor(tensor: Any, inputData: Any): void {
      const slot = S.get(this);
      const to = usable(slot, tensorIn(tensor));
      const from = sourceOf(inputData);
      if (!to.descriptor.writable) type('The tensor is not writable.');
      fits(from, to.descriptor, 'write');
      call('ml', 'write', to.id, D.base64OfBytes(copied(from)));
    }
    exportToGPU(tensor: Any): Any {
      usable(S.get(this), tensorIn(tensor));
      return type('The tensor is not exportable.');
    }
    opSupportLimits(): Any {
      // a new one each time, as a dictionary is
      return parse(stringify(limits));
    }
    destroy(): void {
      S.get(this).lose('destroy() was called.');
    }
    get accelerated(): boolean {
      return S.get(this).accelerated;
    }
  }

  const makeTensor = (slot: Any, of: Any, bytes: Uint8Array | null): Any => {
    alive(slot);
    if (!bytes) OPS.checkDescriptor(of, limits, 'input');
    const id = nextId();
    const descriptor = {
      dataType: of.dataType,
      shape: freeze([...of.shape]),
      readable: !bytes && of.readable,
      writable: !bytes && of.writable,
    };
    return ask(
      slot,
      {
        ask: 'tensor',
        id,
        context: slot.id,
        descriptor: { dataType: of.dataType, shape: of.shape },
        constant: !!bytes,
      },
      bytes,
      () => {
        const tensor: Any = {
          id,
          context: slot,
          descriptor,
          constant: !!bytes,
          destroyed: false,
        };
        const object = made(MLTensor, tensor);
        slot.tensors.add(tensor);
        D.collected(object, () => dropTensor(tensor));
        return object;
      },
    );
  };

  const makeContext = (options: Any): Any => {
    const id = nextId();
    return ask(null, { ask: 'context', id, ...options }, null, (answer) => {
      let lose: Any;
      const slot: Any = {
        id,
        accelerated: !!answer,
        lost: false,
        lostPromise: new P((resolve: Any) => {
          lose = resolve;
        }),
        tensors: new Set<Any>(),
        graphs: new Set<Any>(),
        lose(message: string) {
          if (slot.lost) return;
          slot.lost = true;
          contexts.delete(id);
          lose({ message });
          settleAll((asked) => asked.context === slot);
          for (const graph of slot.graphs) destroyGraph(graph);
          for (const tensor of slot.tensors) destroyTensor(tensor);
          slot.graphs.clear();
          slot.tensors.clear();
          call('ml', 'free', 'context', id);
        },
      };
      contexts.set(id, slot);
      return made(MLContext, slot);
    });
  };

  const forbidden = (): void => {
    if (!D.allowed()) {
      throw new DOMException(
        'The document may not use the feature webnn.',
        'SecurityError',
      );
    }
  };

  class ML {
    constructor() {
      illegal();
    }
    createContext(options: Any = undefined): Any {
      if (D.isGPUDevice(options)) {
        forbidden();
        throw new DOMException(
          'No context runs on a GPUDevice here.',
          'NotSupportedError',
        );
      }
      const from = dictionary(options);
      const accelerated = from.accelerated;
      // no member of the specification's any more, and one its tests and
      // Chromium still hold to its values
      const device = from.deviceType;
      if (device !== undefined && !/^(cpu|gpu|npu)$/.test(`${device}`)) {
        type(`The provided value '${device}' is not a valid enum value.`);
      }
      const power = from.powerPreference;
      const powerPreference = power === undefined ? 'default' : `${power}`;
      if (!/^(default|high-performance|low-power)$/.test(powerPreference)) {
        type(
          `The provided value '${powerPreference}' is not a valid enum value.`,
        );
      }
      forbidden();
      return makeContext({
        powerPreference,
        accelerated: accelerated === undefined ? true : !!accelerated,
      });
    }
  }

  class MLTensor {
    constructor() {
      illegal();
    }
    get dataType(): string {
      return S.get(this).descriptor.dataType;
    }
    get shape(): readonly number[] {
      return S.get(this).descriptor.shape;
    }
    get readable(): boolean {
      return S.get(this).descriptor.readable;
    }
    get writable(): boolean {
      return S.get(this).descriptor.writable;
    }
    get constant(): boolean {
      return S.get(this).constant;
    }
    destroy(): void {
      dropTensor(S.get(this));
    }
  }

  class MLGraph {
    constructor() {
      illegal();
    }
    destroy(): void {
      dropGraph(S.get(this));
    }
  }

  class MLOperand {
    constructor() {
      illegal();
    }
    get dataType(): string {
      return S.get(this).descriptor.dataType;
    }
    get shape(): readonly number[] {
      return S.get(this).descriptor.shape;
    }
  }

  // --- the builder ----------------------------------------------------------------------

  class MLGraphBuilder {
    constructor(context: Any) {
      if (arguments.length < 1) {
        type(
          "Failed to construct 'MLGraphBuilder': 1 argument required, but only 0 present.",
        );
      }
      const slot = contextOf(context);
      forbidden();
      alive(slot);
      S.set(this, { context: slot, built: false });
    }
    input(name: Any, descriptor: Any): Any {
      const builder = S.get(this);
      const own = usv(name);
      const of = descriptorOf(descriptor);
      canBuild(builder);
      if (!own) type('The name of an input is empty.');
      OPS.checkDescriptor(of, limits, 'input');
      return makeOperand(builder, of, { name: own });
    }
    constant(first: Any): Any {
      const builder = S.get(this);
      if (arguments.length < 2) {
        const tensor = tensorIn(first);
        if (tensor.context !== builder.context) {
          type('The tensor is of another context.');
        }
        canBuild(builder);
        if (tensor.destroyed) type('The tensor is destroyed.');
        if (!tensor.constant) type('The tensor is not constant.');
        const { dataType, shape } = tensor.descriptor;
        // the tensor is kept by what is made of it, or it would be collected
        // before the graph that reads it is built
        return makeOperand(builder, { dataType, shape }, { tensor, first });
      }
      const second = arguments[1];
      const described =
        first === undefined ||
        first === null ||
        typeof first === 'object' ||
        typeof first === 'function';
      if (described) {
        const of = descriptorOf(first);
        const from = sourceOf(second);
        canBuild(builder);
        OPS.checkDescriptor(of, limits, 'constant');
        fits(from, of);
        return makeOperand(builder, of, { bytes: copied(from) });
      }
      const dataType = enumerated(first, 'dataType');
      const value = mlNumber(second);
      canBuild(builder);
      // not in the specification, which casts it: its tests and Chromium
      if (typeof value === 'bigint' && /float/.test(dataType)) {
        type(`A bigint is no ${dataType}.`);
      }
      const of = { dataType, shape: [] };
      OPS.checkDescriptor(of, limits, 'constant');
      const bytes = OPS.bytesOf(OPS.cast(value, dataType), dataType);
      return makeOperand(builder, of, { bytes });
    }
    build(outputs: Any): Any {
      const builder = S.get(this);
      const given = named(outputs, operandOf);
      canBuild(builder);
      if (!given.size) type('A graph has to have an output.');
      const wanted = new Map<string, WebNNDescriptor>();
      for (const [name, operand] of given) {
        if (!name) type('The name of an output is empty.');
        const of = S.get(operand);
        if (of.builder !== builder) type('An output is of another builder.');
        if (!of.operator) type(`'${name}' is an input or a constant.`);
        wanted.set(name, of.descriptor);
      }
      builder.built = true;
      return buildGraph(builder.context, given, wanted);
    }
  }

  const canBuild = (builder: Any): void => {
    if (builder.built) {
      throw new DOMException(
        'The graph is built already.',
        'InvalidStateError',
      );
    }
    alive(builder.context);
  };

  const makeOperand = (builder: Any, of: WebNNDescriptor, what: Any): Any =>
    made(MLOperand, {
      builder,
      descriptor: { dataType: of.dataType, shape: freeze([...of.shape]) },
      ...what,
    });

  /** Everything the outputs come of, in an order each operator is after what
   *  it takes, as the host reads it (`WebNNGraphMessage`, `ml.ts`). */
  const buildGraph = (
    context: Any,
    given: Map<string, Any>,
    outputs: Map<string, WebNNDescriptor>,
  ): Any => {
    const id = nextId();
    const operands: Any[] = [];
    const operators: Any[] = [];
    const inputs = new Map<string, WebNNDescriptor>();
    const inputIds: number[] = [];
    const numbers = new Map<Any, number>();
    const constants: [number, Any][] = [];
    const numberOf = (slot: Any): number => {
      const had = numbers.get(slot);
      if (had !== undefined) return had;
      const n = operands.length;
      numbers.set(slot, n);
      const one: Any = {
        dataType: slot.descriptor.dataType,
        shape: slot.descriptor.shape,
      };
      if (slot.name !== undefined) {
        // the specification refuses it as the second is made: its tests make
        // many of a name and build none, and Chromium refuses it here
        if (inputs.has(slot.name)) {
          type(`Two inputs of the graph are '${slot.name}'.`);
        }
        inputs.set(slot.name, slot.descriptor);
        inputIds.push(n);
      } else if (slot.tensor) {
        if (slot.tensor.destroyed) type('A constant tensor is destroyed.');
        one.tensor = slot.tensor.id;
      } else if (slot.bytes) constants.push([n, slot]);
      operands.push(one);
      return n;
    };
    // without recursion: a chain of operators is as long as a page makes it
    const done = new Set<Any>();
    const stack: Any[] = [...given.values()].map((one) => S.get(one)).reverse();
    while (stack.length) {
      const slot = stack[stack.length - 1];
      const operator = slot.operator;
      if (!operator || done.has(operator)) {
        stack.pop();
        continue;
      }
      const waits = operator.takes.filter(
        (one: Any) => one.operator && !done.has(one.operator),
      );
      if (waits.length) {
        stack.push(...waits.reverse());
        continue;
      }
      stack.pop();
      done.add(operator);
      const operandsOf: Any = {};
      for (const [name, one] of operator.operands) {
        operandsOf[name] = Array.isArray(one)
          ? one.map(numberOf)
          : numberOf(one);
      }
      operators.push({
        name: operator.name,
        label: operator.label,
        operands: operandsOf,
        options: operator.options,
        outputs: operator.gives.map(numberOf),
      });
    }
    for (const [n, slot] of constants) {
      call('ml', 'constant', id, n, D.base64OfBytes(slot.bytes));
      // the builder builds no more, and the host has them now
      slot.bytes = null;
    }
    return ask(
      context,
      {
        ask: 'graph',
        id,
        context: context.id,
        operands,
        operators,
        inputs: inputIds,
        outputs: [...given.values()].map((one) => numbers.get(S.get(one))),
      },
      null,
      () => {
        const graph = { id, context, inputs, outputs, destroyed: false };
        const object = made(MLGraph, graph);
        context.graphs.add(graph);
        D.collected(object, () => dropGraph(graph));
        return object;
      },
    );
  };

  for (const name of OPS.names) {
    const { arguments: taken, options: optional } = OPS.signatureOf(name);
    const operate = function (this: Any, args: Any[]): Any {
      const builder = S.get(this);
      let label = '';
      const prefix = (message: string): string =>
        `Failed to execute '${name}' on 'MLGraphBuilder': ${label ? `[${label}] ` : ''}${message}`;
      const operands: [string, Any][] = [];
      const options: Any = {};
      let bigints = false;
      const put = (one: WebNNArgument, value: Any): void => {
        const to = converted(value, one.type);
        bigints ||= typeof to === 'bigint';
        if (one.type === 'operand') operands.push([one.name, S.get(to)]);
        else if (one.type === 'operands') {
          operands.push([one.name, to.map((each: Any) => S.get(each))]);
        } else {
          options[one.name] = Array.isArray(to) ? to : carried(to);
        }
      };
      taken.forEach((one, i) => put(one, args[i]));
      const from = dictionary(args[taken.length]);
      const labelled = from.label;
      if (labelled !== undefined) label = usv(labelled);
      for (const one of optional) {
        const value = from[one.name];
        if (value !== undefined) put(one, value);
      }
      canBuild(builder);
      // as with a constant, its tests' and Chromium's and not the text's
      if (name === 'clamp') {
        const { dataType } = operands[0]![1].descriptor;
        if (!/64$/.test(dataType) && bigints) {
          type(prefix(`A bigint is no ${dataType}.`));
        }
      }
      const takes = operands.flatMap(([, one]) => one);
      for (const one of takes) {
        if (one.builder !== builder) {
          type(prefix('An operand is of another builder.'));
        }
      }
      const described: Any = {};
      for (const [key, one] of operands) {
        described[key] = Array.isArray(one)
          ? one.map((each: Any) => each.descriptor)
          : one.descriptor;
      }
      let result: ReturnType<typeof OPS.infer>;
      try {
        result = OPS.infer(name, described, options, limits);
      } catch (error) {
        return type(prefix((error as Error).message));
      }
      const operator: Any = {
        name,
        label,
        operands,
        options: result.options,
        takes,
        gives: [],
      };
      const outputs = result.outputs.map((of) =>
        makeOperand(builder, of, { operator }),
      );
      operator.gives = outputs.map((one) => S.get(one));
      return /^(gru|lstm|lstmCell|split)$/.test(name) ? outputs : outputs[0];
    };
    Object.defineProperty(MLGraphBuilder.prototype, name, {
      value: {
        [name](this: Any, ...args: Any[]): Any {
          return operate.call(this, args);
        },
      }[name],
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }

  const required: Record<string, number> = { input: 2, constant: 1, build: 1 };
  for (const name of OPS.names) {
    required[name] = OPS.signatureOf(name).arguments.length;
  }
  const interfaces: Any = {
    ML,
    MLContext,
    MLGraph,
    MLOperand,
    MLTensor,
    MLGraphBuilder,
  };
  for (const name of Object.keys(interfaces)) {
    D.idlAttributes(interfaces[name]);
    Object.defineProperty(interfaces[name].prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  }
  // an attribute that is a promise rejects where another throws (Web IDL 3.7.6)
  const lost = {
    get lost(): Any {
      const slot = slotOf(this, MLContext);
      return slot
        ? slot.lostPromise
        : P.reject(new TypeError('Illegal invocation'));
    },
  };
  Object.defineProperty(MLContext.prototype, 'lost', {
    get: getter(lost, 'lost'),
    set: undefined,
    enumerable: true,
    configurable: true,
  });
  D.idlOperations(ML, { createContext: 0 }, ['createContext']);
  D.idlOperations(
    MLContext,
    {
      dispatch: 3,
      createTensor: 1,
      createExportableTensor: 2,
      createConstantTensor: 2,
      readTensor: 1,
      writeTensor: 2,
      exportToGPU: 1,
      opSupportLimits: 0,
    },
    [
      'createTensor',
      'createExportableTensor',
      'createConstantTensor',
      'readTensor',
    ],
  );
  D.idlOperations(MLGraph);
  D.idlOperations(MLTensor);
  D.idlOperations(MLGraphBuilder, required, ['build']);

  return { available: true, ml: made(ML, {}), interfaces };
}
