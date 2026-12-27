// A WebNN graph as an ONNX model: the bytes ONNX Runtime loads, written here,
// since `onnxruntime-node` has no way to make a graph but to be handed one
// (`onnx.ts`). A model is a protocol buffer of a handful of messages, and what
// is written of them is a page of code (`Proto`); the rest is each of WebNN's
// operations in ONNX's operators, of opset 21.
//
// **Not every operator runs over every type.** ONNX says what an operator may
// take, and ONNX Runtime's CPU provider has kernels for fewer: `Add` has none
// for `uint8`, and next to nothing has one for `float16`. So an operation is
// computed in a type its kernels have that holds every value of its own
// (`working`), and cast back: `float16` in `float32`, whose sums, products,
// quotients and square roots round to the same `float16`, and a small integer
// in a larger one, which wraps to the same bits.
//
// **A model that would trap is not written.** An integer division by zero, and
// the least integer divided by -1, are a signal on x86 that ends the process,
// and a page may divide by what it likes, so a divisor that is not a constant
// of other values is replaced first (`divided`). An index out of range is
// ONNX Runtime's to refuse as it runs, which it does.

import type { HtmlWebNNGraphDescription, HtmlWebNNOperator } from './webnn.js';

// --- protocol buffers -------------------------------------------------------

/** A message being written: its fields one after another. */
class Proto {
  private readonly _parts: Uint8Array[] = [];
  private _length = 0;

  private _push(part: Uint8Array): void {
    this._parts.push(part);
    this._length += part.length;
  }

  private _varint(value: number | bigint): void {
    const out: number[] = [];
    let rest = BigInt.asUintN(64, BigInt(value));
    while (rest > 127n) {
      out.push(Number(rest & 127n) | 128);
      rest >>= 7n;
    }
    out.push(Number(rest));
    this._push(Uint8Array.from(out));
  }

  int(field: number, value: number | bigint): this {
    this._varint(field * 8);
    this._varint(value);
    return this;
  }

  float(field: number, value: number): this {
    this._varint(field * 8 + 5);
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setFloat32(0, value, true);
    this._push(bytes);
    return this;
  }

  bytes(field: number, value: Uint8Array): this {
    this._varint(field * 8 + 2);
    this._varint(value.length);
    this._push(value);
    return this;
  }

  /** Text of ASCII: the names here are our own. */
  text(field: number, value: string): this {
    return this.bytes(
      field,
      Uint8Array.from(value, (one) => one.charCodeAt(0)),
    );
  }

  message(field: number, value: Proto): this {
    this._varint(field * 8 + 2);
    this._varint(value._length);
    for (const part of value._parts) this._push(part);
    return this;
  }

  done(): Uint8Array {
    const out = new Uint8Array(this._length);
    let at = 0;
    for (const part of this._parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }
}

/** `TensorProto.DataType`. */
const TYPES = {
  float32: 1,
  uint8: 2,
  int8: 3,
  int32: 6,
  int64: 7,
  bool: 9,
  float16: 10,
  float64: 11,
  uint32: 12,
  uint64: 13,
} as const;
export type OnnxType = keyof typeof TYPES;

const IR_VERSION = 10;
const OPSET = 21;

type Attribute = number | bigint | string | number[] | string[] | { f: number };

/** A tensor in the graph being written: its name, type and shape. */
interface Value {
  name: string;
  type: OnnxType;
  shape: readonly number[];
}

const countOf = (shape: readonly number[]): number =>
  shape.reduce((all, size) => all * size, 1);
const range = (count: number): number[] =>
  Array.from({ length: count }, (_, i) => i);

class Writer {
  private readonly _graph = new Proto();
  private readonly _constants = new Map<string, Value>();
  private _names = 0;

  name(): string {
    this._names += 1;
    return `t${this._names}`;
  }

  /** Nodes, each output's type and shape said by the caller. */
  nodes(
    op: string,
    inputs: (Value | null)[],
    outputs: { type: OnnxType; shape: readonly number[] }[],
    attributes: Record<string, Attribute | undefined> = {},
  ): Value[] {
    const node = new Proto();
    // an input left out is an empty name, and one at the end is not there
    let last = inputs.length;
    while (last && !inputs[last - 1]) last -= 1;
    for (const input of inputs.slice(0, last)) node.text(1, input?.name ?? '');
    const made = outputs.map((one) => ({ ...one, name: this.name() }));
    for (const one of made) node.text(2, one.name);
    node.text(4, op);
    for (const [name, value] of Object.entries(attributes)) {
      if (value === undefined) continue;
      const a = new Proto().text(1, name);
      if (typeof value === 'number' || typeof value === 'bigint') {
        a.int(3, value).int(20, 2);
      } else if (typeof value === 'string') a.text(4, value).int(20, 3);
      else if (!Array.isArray(value)) a.float(2, value.f).int(20, 1);
      else if (typeof value[0] === 'string') {
        for (const one of value) a.text(9, one as string);
        a.int(20, 8);
      } else {
        for (const one of value) a.int(8, one as number);
        a.int(20, 7);
      }
      node.message(5, a);
    }
    this._graph.message(1, node);
    return made;
  }

  node(
    op: string,
    inputs: (Value | null)[],
    type: OnnxType,
    shape: readonly number[],
    attributes: Record<string, Attribute | undefined> = {},
  ): Value {
    return this.nodes(op, inputs, [{ type, shape }], attributes)[0]!;
  }

  constant(type: OnnxType, shape: readonly number[], data: Uint8Array): Value {
    const name = this.name();
    const tensor = new Proto();
    for (const size of shape) tensor.int(1, size);
    tensor.int(2, TYPES[type]).text(8, name).bytes(9, data);
    this._graph.message(5, tensor);
    return { name, type, shape };
  }

  /** A constant of ours, there once however often it is wanted. */
  private _shared(key: string, make: () => Value): Value {
    let had = this._constants.get(key);
    if (!had) this._constants.set(key, (had = make()));
    return had;
  }

  /** An `int64` tensor: shapes, axes and the like. */
  ints(values: readonly number[], shape: number[] = [values.length]): Value {
    return this._shared(`${shape}:${values}`, () =>
      this.constant(
        'int64',
        shape,
        new Uint8Array(BigInt64Array.from(values, BigInt).buffer),
      ),
    );
  }

  scalar(type: OnnxType, value: number | bigint): Value {
    return this._shared(`${type}=${Object.is(value, -0) ? '-0' : value}`, () =>
      this.constant(type, [], scalarBytes(type, value)),
    );
  }

  value(field: 11 | 12, value: Value): void {
    const shape = new Proto();
    for (const size of value.shape) shape.message(1, new Proto().int(1, size));
    const tensor = new Proto().int(1, TYPES[value.type]).message(2, shape);
    this._graph.message(
      field,
      new Proto()
        .text(1, value.name)
        .message(2, new Proto().message(1, tensor)),
    );
  }

  done(): Uint8Array {
    this._graph.text(2, 'webnn');
    return new Proto()
      .int(1, IR_VERSION)
      .message(8, new Proto().text(1, '').int(2, OPSET))
      .message(7, this._graph)
      .done();
  }
}

function scalarBytes(type: OnnxType, value: number | bigint): Uint8Array {
  const n = Number(value);
  switch (type) {
    case 'float32':
      return new Uint8Array(Float32Array.of(n).buffer);
    case 'float64':
      return new Uint8Array(Float64Array.of(n).buffer);
    case 'int32':
      return new Uint8Array(Int32Array.of(n).buffer);
    case 'uint32':
      return new Uint8Array(Uint32Array.of(n).buffer);
    case 'int64':
      return new Uint8Array(BigInt64Array.of(BigInt(value)).buffer);
    case 'uint64':
      return new Uint8Array(BigUint64Array.of(BigInt(value)).buffer);
    case 'int8':
    case 'uint8':
    case 'bool':
      return Uint8Array.of(n & 255);
    default:
      throw new Error(`No scalar of ${type} is written.`);
  }
}

// --- types ------------------------------------------------------------------

/** What an operation is computed in, where its own type is not among those
 *  that have a kernel. */
const WIDER: Partial<Record<OnnxType, OnnxType[]>> = {
  float16: ['float32'],
  int8: ['int32', 'int64', 'float32'],
  uint8: ['int32', 'int64', 'float32'],
  int32: ['int64', 'float64'],
  uint32: ['int64', 'float64'],
  uint64: ['int64'],
  float32: ['float64'],
};
const working = (type: OnnxType, kernels: readonly OnnxType[]): OnnxType => {
  if (kernels.includes(type)) return type;
  const wider = WIDER[type]?.find((one) => kernels.includes(one));
  if (!wider) throw new Error(`There is no kernel for ${type}.`);
  return wider;
};

/** The least 64-bit integer, which is its sign bit. */
const LEAST = -(2n ** 63n);
const FLOAT: OnnxType[] = ['float32'];
const ARITHMETIC: OnnxType[] = ['float32', 'int32', 'int64'];

/** What a tensor of WebNN may be here. `bfloat16` and `float8e4m3` have next to
 *  no kernels, and no typed array of a feed's. */
export const ONNX_DATA_TYPES = [
  'float32',
  'float16',
  'int32',
  'uint32',
  'int64',
  'uint64',
  'int8',
  'uint8',
] as const;

/** Where an operation has fewer types than the specification allows: those
 *  whose every value nothing here computes with exactly. */
export const ONNX_OPERATIONS: Record<string, Record<string, string[]>> = {
  // through `double`, which holds no 64-bit integer
  maxPool2d: {
    input: ['float32', 'float16', 'int32', 'uint32', 'int8', 'uint8'],
  },
  pow: { a: ['float32', 'float16', 'int32', 'int8', 'uint8'] },
  // `int64` in place of `uint64` is the same bits, and not the same quotient
  div: { a: ONNX_DATA_TYPES.filter((type) => type !== 'uint64') },
};

// --- the operations ---------------------------------------------------------

/** An option's number: `webnn-ops.ts` keeps what JSON has no number for as
 *  text. */
const numberOf = (value: unknown): number | bigint =>
  typeof value === 'number'
    ? value
    : /^-?\d+n$/.test(String(value))
      ? BigInt(String(value).slice(0, -1))
      : Number(value);

const UNARY: Record<string, [string, OnnxType[]]> = {
  abs: ['Abs', [...ARITHMETIC, 'int8']],
  ceil: ['Ceil', FLOAT],
  cos: ['Cos', FLOAT],
  erf: ['Erf', FLOAT],
  exp: ['Exp', FLOAT],
  floor: ['Floor', FLOAT],
  log: ['Log', FLOAT],
  neg: ['Neg', [...ARITHMETIC, 'int8']],
  reciprocal: ['Reciprocal', FLOAT],
  roundEven: ['Round', FLOAT],
  sin: ['Sin', FLOAT],
  sign: ['Sign', [...ARITHMETIC, 'int8']],
  sqrt: ['Sqrt', FLOAT],
  tan: ['Tan', FLOAT],
  softplus: ['Softplus', FLOAT],
  softsign: ['Softsign', FLOAT],
  tanh: ['Tanh', FLOAT],
};
const BINARY: Record<string, string> = {
  add: 'Add',
  sub: 'Sub',
  mul: 'Mul',
  max: 'Max',
  min: 'Min',
  pow: 'Pow',
};
const COMPARED: Record<string, string> = {
  equal: 'Equal',
  notEqual: 'Equal',
  greater: 'Greater',
  greaterOrEqual: 'GreaterOrEqual',
  lesser: 'Less',
  lesserOrEqual: 'LessOrEqual',
};
const REDUCED: Record<string, [string, OnnxType[]]> = {
  reduceL1: ['ReduceL1', ARITHMETIC],
  reduceL2: ['ReduceL2', FLOAT],
  reduceLogSum: ['ReduceLogSum', FLOAT],
  reduceLogSumExp: ['ReduceLogSumExp', FLOAT],
  reduceMax: ['ReduceMax', ARITHMETIC],
  reduceMean: ['ReduceMean', FLOAT],
  reduceMin: ['ReduceMin', ARITHMETIC],
  reduceProduct: ['ReduceProd', ARITHMETIC],
  reduceSum: ['ReduceSum', ARITHMETIC],
  reduceSumSquare: ['ReduceSumSquare', ARITHMETIC],
};

const both = (a: readonly number[], b: readonly number[]): number[] => {
  const rank = Math.max(a.length, b.length);
  return range(rank).map((i) =>
    Math.max(a[i - rank + a.length] ?? 1, b[i - rank + b.length] ?? 1),
  );
};

/** The operations of one graph, written as their operators. */
class Operations {
  constructor(
    private readonly _w: Writer,
    /** The elements of a constant, where a value is one. */
    private readonly _dataOf: (value: Value) => Uint8Array | undefined,
  ) {}

  // the operators used throughout, by what comes of them

  cast(value: Value, type: OnnxType): Value {
    return value.type === type
      ? value
      : this._w.node('Cast', [value], type, value.shape, { to: TYPES[type] });
  }

  private _op(op: string, a: Value, b: Value): Value {
    return this._w.node(op, [a, b], a.type, both(a.shape, b.shape));
  }

  private _one(op: string, a: Value): Value {
    return this._w.node(op, [a], a.type, a.shape);
  }

  /** A comparison, or a logical operator. */
  private _is(op: string, a: Value, b?: Value): Value {
    return this._w.node(
      op,
      b ? [a, b] : [a],
      'bool',
      b ? both(a.shape, b.shape) : a.shape,
    );
  }

  private _pick(condition: Value, yes: Value, no: Value): Value {
    const type = working(yes.type, ['float32', 'int32', 'int64', 'uint8']);
    const shape = both(condition.shape, both(yes.shape, no.shape));
    return this.cast(
      this._w.node(
        'Where',
        [condition, this.cast(yes, type), this.cast(no, type)],
        type,
        shape,
      ),
      yes.type,
    );
  }

  private _reshape(value: Value, shape: readonly number[]): Value {
    return value.shape.length === shape.length &&
      value.shape.every((size, i) => size === shape[i])
      ? value
      : this._w.node(
          'Reshape',
          [value, this._w.ints(shape)],
          value.type,
          shape,
        );
  }

  private _transpose(value: Value, perm: number[]): Value {
    return perm.every((axis, i) => axis === i)
      ? value
      : this._w.node(
          'Transpose',
          [value],
          value.type,
          perm.map((axis) => value.shape[axis]!),
          { perm },
        );
  }

  private _expand(value: Value, shape: readonly number[]): Value {
    const type = working(value.type, [
      'float32',
      'int32',
      'int64',
      'int8',
      'uint8',
      'uint32',
      'uint64',
      'bool',
    ]);
    return this.cast(
      this._w.node(
        'Expand',
        [this.cast(value, type), this._w.ints(shape)],
        type,
        shape,
      ),
      value.type,
    );
  }

  private _gather(value: Value, indices: Value, axis: number): Value {
    return this._w.node(
      'Gather',
      [value, indices],
      value.type,
      [
        ...value.shape.slice(0, axis),
        ...indices.shape,
        ...value.shape.slice(axis + 1),
      ],
      { axis },
    );
  }

  private _concat(values: Value[], axis: number): Value {
    const shape = [...values[0]!.shape];
    shape[axis] = values.reduce((sum, one) => sum + one.shape[axis]!, 0);
    return this._w.node('Concat', values, values[0]!.type, shape, { axis });
  }

  private _split(value: Value, sizes: number[], axis: number): Value[] {
    return this._w.nodes(
      'Split',
      [value, this._w.ints(sizes)],
      sizes.map((size) => ({
        type: value.type,
        shape: value.shape.map((n, i) => (i === axis ? size : n)),
      })),
      { axis },
    );
  }

  private _mean(value: Value, axes: number[]): Value {
    return axes.length
      ? this._w.node(
          'ReduceMean',
          [value, this._w.ints(axes)],
          value.type,
          value.shape.map((size, i) => (axes.includes(i) ? 1 : size)),
          { keepdims: 1 },
        )
      : value;
  }

  private _number(like: Value, value: unknown): Value {
    return this._w.scalar(like.type, numberOf(value));
  }

  /** A value of `channels` elements, to broadcast along an axis of a rank. */
  private _along(value: Value, axis: number, rank: number): Value {
    const shape = range(rank).map((i) => (i === axis ? value.shape[0]! : 1));
    return this._reshape(value, shape);
  }

  /** Repeats each element in blocks, up to a shape whose every size is a
   *  multiple of its own, as `quantizeLinear` has its scale broadcast. */
  private _blocks(value: Value, to: readonly number[]): Value {
    if (value.shape.every((size, i) => size === 1 || size === to[i])) {
      return value;
    }
    const at: number[] = [];
    const wide: number[] = [];
    value.shape.forEach((size, i) => {
      at.push(size, 1);
      wide.push(size, to[i]! / size);
    });
    // a rank of twice as many dimensions, one axis at a time, is what
    // ONNX Runtime has no bound on
    return this._reshape(this._expand(this._reshape(value, at), wide), to);
  }

  /** Whether a constant has none of some values, which a division by it then
   *  need not look for. */
  private _never(value: Value, values: number[]): boolean {
    const data = this._dataOf(value);
    if (!data) return false;
    const copy = data.slice().buffer;
    const elements: ArrayLike<number | bigint> | null =
      value.type === 'int32'
        ? new Int32Array(copy)
        : value.type === 'uint32'
          ? new Uint32Array(copy)
          : value.type === 'int64'
            ? new BigInt64Array(copy)
            : value.type === 'int8'
              ? new Int8Array(copy)
              : value.type === 'uint8'
                ? new Uint8Array(copy)
                : null;
    return (
      !!elements &&
      Array.prototype.every.call(
        elements,
        (one: number | bigint) => !values.includes(Number(one)),
      )
    );
  }

  private _divided(a: Value, b: Value): Value {
    if (a.type === 'float32') return this._op('Div', a, b);
    if (a.type === 'float16') {
      const wide = this._op(
        'Div',
        this.cast(a, 'float32'),
        this.cast(b, 'float32'),
      );
      return this.cast(wide, 'float16');
    }
    // in 64 bits only the least of 64 bits overflows
    const x = this.cast(a, 'int64');
    let y = this.cast(b, 'int64');
    const one = this._w.scalar('int64', 1);
    const patches: [Value, (quotient: Value) => Value][] = [];
    if (!this._never(b, [0])) {
      const zero = this._w.scalar('int64', 0);
      const is = this._is('Equal', y, zero);
      patches.push([is, () => zero]);
      y = this._pick(is, one, y);
    }
    if (a.type === 'int64' && !this._never(b, [-1])) {
      const is = this._is('Equal', y, this._w.scalar('int64', -1));
      patches.push([is, (quotient) => this._one('Neg', quotient)]);
      y = this._pick(is, one, y);
    }
    let out = this._op('Div', x, y);
    for (const [is, make] of patches) out = this._pick(is, make(out), out);
    return this.cast(out, a.type);
  }

  /** A value in a type that compares as it did: an unsigned 64-bit integer has
   *  its sign bit turned over, and turned back by adding the same again. */
  private _ordered(value: Value): Value {
    const type = working(value.type, ['float32', 'int32', 'int64']);
    const wide = this.cast(value, type);
    return value.type === 'uint64' ? this._turned(wide) : wide;
  }

  private _turned(value: Value): Value {
    return this._op('Add', value, this._w.scalar('int64', LEAST));
  }

  /** What picks among a value's elements by their order, whose own it answers. */
  private _picked(value: Value, make: (value: Value) => Value): Value {
    const made = make(this._ordered(value));
    return this.cast(
      value.type === 'uint64' ? this._turned(made) : made,
      value.type,
    );
  }

  /** Indices of `int64`, each in the range of its dimension of `sizes`, a size
   *  a coordinate: ONNX Runtime refuses a run with one that is not, and the
   *  specification has nothing go wrong by it. As in Chromium, it is the
   *  nearest that is. */
  private _held(indices: Value, sizes: number[]): Value {
    const at = this.cast(indices, 'int64');
    const shape = sizes.length > 1 ? [sizes.length] : [];
    const low = this._w.ints(
      sizes.map((size) => -size),
      shape,
    );
    const high = this._w.ints(
      sizes.map((size) => size - 1),
      shape,
    );
    return this._op('Min', this._op('Max', at, low), high);
  }

  /** The operator over a type its kernels have, cast back. */
  private _over(
    value: Value,
    kernels: OnnxType[],
    make: (value: Value) => Value,
  ): Value {
    const type = working(value.type, kernels);
    return this.cast(make(this.cast(value, type)), value.type);
  }

  // the operations

  write(operator: HtmlWebNNOperator, p: Record<string, Value>, all: Value[]) {
    const { name, options } = operator;
    const o = options as Record<string, never> & Record<string, unknown>;
    const w = this._w;
    const input = p.input ?? p.a ?? p.condition ?? all[0]!;
    const shape = input.shape;
    const rank = shape.length;
    const list = (key: string): number[] => o[key] as number[];

    const unary = UNARY[name];
    if (unary)
      return [this._over(input, unary[1], (x) => this._one(unary[0], x))];
    if (name === 'max' || name === 'min') {
      const other = this._ordered(p.b!);
      return [this._picked(input, (x) => this._op(BINARY[name]!, x, other))];
    }
    if (BINARY[name]) {
      const kernels: OnnxType[] = ['float32', 'int32', 'int64'];
      const type = working(input.type, kernels);
      return [
        this.cast(
          this._op(BINARY[name], this.cast(input, type), this.cast(p.b!, type)),
          input.type,
        ),
      ];
    }
    if (COMPARED[name]) {
      const is = this._is(
        COMPARED[name],
        this._ordered(input),
        this._ordered(p.b!),
      );
      return [
        this.cast(name === 'notEqual' ? this._is('Not', is) : is, 'uint8'),
      ];
    }
    if (REDUCED[name]) return [this._reduced(name, input, o)];

    switch (name) {
      case 'identity':
        return [this._one('Identity', input)];
      case 'div':
        return [this._divided(input, p.b!)];
      case 'logicalNot':
        return [this.cast(this._is('Not', this.cast(input, 'bool')), 'uint8')];
      case 'logicalAnd':
      case 'logicalOr':
      case 'logicalXor': {
        const is = this._is(
          name.slice(7),
          this.cast(input, 'bool'),
          this.cast(p.b!, 'bool'),
        );
        return [this.cast(is, 'uint8')];
      }
      case 'isNaN':
      case 'isInfinite':
        return [
          this.cast(
            this._is(
              name === 'isNaN' ? 'IsNaN' : 'IsInf',
              this.cast(input, 'float32'),
            ),
            'uint8',
          ),
        ];
      case 'argMin':
      case 'argMax': {
        const keep = shape.map((size, i) => (i === o.axis ? 1 : size));
        const made = w.node(
          name === 'argMin' ? 'ArgMin' : 'ArgMax',
          [this._ordered(input)],
          'int64',
          keep,
          { axis: o.axis, keepdims: 1 },
        );
        const to = o.keepDimensions
          ? keep
          : keep.filter((_, i) => i !== (o.axis as number));
        return [
          this.cast(this._reshape(made, to), o.outputDataType as OnnxType),
        ];
      }
      case 'batchNormalization': {
        const x = this.cast(input, 'float32');
        const at = (key: string): Value | null =>
          p[key]
            ? this._along(this.cast(p[key], 'float32'), o.axis as number, rank)
            : null;
        return [
          this.cast(
            this._normalized(
              x,
              at('mean')!,
              at('variance')!,
              at('scale'),
              at('bias'),
              o.epsilon,
            ),
            input.type,
          ),
        ];
      }
      case 'instanceNormalization':
      case 'layerNormalization': {
        const x = this.cast(input, 'float32');
        const nhwc = o.layout === 'nhwc';
        const axes =
          name === 'layerNormalization' ? list('axes') : nhwc ? [1, 2] : [2, 3];
        const mean = this._mean(x, axes);
        const off = this._op('Sub', x, mean);
        const variance = this._mean(this._op('Mul', off, off), axes);
        const at = (value: Value | undefined): Value | null => {
          if (!value) return null;
          const f = this.cast(value, 'float32');
          if (name === 'instanceNormalization') {
            return this._along(f, nhwc ? 3 : 1, rank);
          }
          // its dimensions are the axes' in the order they were given
          const order = range(axes.length).sort((a, b) => axes[a]! - axes[b]!);
          return this._reshape(
            this._transpose(f, order),
            shape.map((size, i) => (axes.includes(i) ? size : 1)),
          );
        };
        return [
          this.cast(
            this._normalized(
              x,
              mean,
              variance,
              at(p.scale),
              at(p.bias),
              o.epsilon,
            ),
            input.type,
          ),
        ];
      }
      case 'cast':
        return [this._casted(input, o.dataType as OnnxType)];
      case 'clamp':
        return [
          this._picked(input, (x) => {
            // turned over with the value, as its elements are
            const bound = (value: number | bigint): Value =>
              this._w.scalar(
                x.type,
                input.type === 'uint64' ? BigInt(value) + LEAST : value,
              );
            const low = numberOf(o.minValue);
            const high = numberOf(o.maxValue);
            let out = x;
            // a bound of no number is none
            if (low === low && low !== -Infinity) {
              out = this._op('Max', out, bound(low));
            }
            if (high === high && high !== Infinity) {
              out = this._op('Min', out, bound(high));
            }
            return out === x ? this._one('Identity', x) : out;
          }),
        ];
      case 'concat':
        return [this._concat(all, o.axis as number)];
      case 'conv2d':
      case 'convTranspose2d':
        return [this._convolved(name, p, o)];
      case 'cumulativeSum':
        return [
          this._over(input, ARITHMETIC, (x) =>
            w.node(
              'CumSum',
              [x, w.ints([o.axis as number], [])],
              x.type,
              shape,
              {
                exclusive: o.exclusive ? 1 : 0,
                reverse: o.reversed ? 1 : 0,
              },
            ),
          ),
        ];
      case 'dequantizeLinear': {
        const type = p.scale!.type;
        const scale = this._blocks(this.cast(p.scale!, 'float32'), shape);
        const zero = this._blocks(this.cast(p.zeroPoint!, 'float32'), shape);
        const off = this._op('Sub', this.cast(input, 'float32'), zero);
        return [this.cast(this._op('Mul', off, scale), type)];
      }
      case 'quantizeLinear': {
        const type = p.zeroPoint!.type;
        // a float holds every 8-bit integer and not every 32-bit one
        const wide: OnnxType = /32/.test(type) ? 'float64' : 'float32';
        const scale = this._blocks(this.cast(p.scale!, 'float32'), shape);
        const zero = this._blocks(this.cast(p.zeroPoint!, wide), shape);
        const scaled = this._op('Div', this.cast(input, 'float32'), scale);
        const whole = this.cast(this._one('Round', scaled), wide);
        const [low, high] = {
          uint8: [0, 255],
          int8: [-128, 127],
          uint32: [0, 2 ** 32 - 1],
          int32: [-(2 ** 31), 2 ** 31 - 1],
        }[type as 'uint8'] as [number, number];
        const at = this._op(
          'Max',
          this._op('Add', whole, zero),
          w.scalar(wide, low),
        );
        return [this.cast(this._op('Min', at, w.scalar(wide, high)), type)];
      }
      case 'elu':
      case 'leakyRelu':
        return [
          this._over(input, FLOAT, (x) =>
            w.node(name === 'elu' ? 'Elu' : 'LeakyRelu', [x], x.type, shape, {
              alpha: { f: Number(numberOf(o.alpha)) },
            }),
          ),
        ];
      case 'gelu':
        return [
          this._over(input, FLOAT, (x) => {
            const inner = this._op('Div', x, w.scalar(x.type, Math.SQRT2));
            const by = this._op(
              'Add',
              this._one('Erf', inner),
              w.scalar(x.type, 1),
            );
            return this._op(
              'Mul',
              this._op('Mul', x, w.scalar(x.type, 0.5)),
              by,
            );
          }),
        ];
      case 'sigmoid':
        // `Sigmoid` has a kernel, exact to a millionth of 1 and not of what it
        // comes to, which far below 0 is less than that
        return [
          this._over(input, FLOAT, (x) => {
            const by = this._one('Exp', this._one('Neg', x));
            return this._one(
              'Reciprocal',
              this._op('Add', by, w.scalar(x.type, 1)),
            );
          }),
        ];
      case 'hardSigmoid':
        return [
          this._over(input, FLOAT, (x) => {
            const line = this._line(x, o.alpha, o.beta);
            const low = this._op('Max', line, w.scalar(x.type, 0));
            return this._op('Min', low, w.scalar(x.type, 1));
          }),
        ];
      case 'hardSwish':
        return [
          this._over(input, FLOAT, (x) => {
            const up = this._op('Add', x, w.scalar(x.type, 3));
            const low = this._op('Max', up, w.scalar(x.type, 0));
            const by = this._op('Min', low, w.scalar(x.type, 6));
            return this._op('Div', this._op('Mul', x, by), w.scalar(x.type, 6));
          }),
        ];
      case 'linear':
        return [
          this._over(input, FLOAT, (x) => this._line(x, o.alpha, o.beta)),
        ];
      case 'relu':
        return [
          this._over(input, ARITHMETIC, (x) =>
            x.type === 'float32'
              ? this._one('Relu', x)
              : this._op('Max', x, w.scalar(x.type, 0)),
          ),
        ];
      case 'prelu': {
        const type = working(input.type, ARITHMETIC);
        const x = this.cast(input, type);
        const is = this._is('Less', x, w.scalar(type, 0));
        const by = this._op('Mul', x, this.cast(p.slope!, type));
        return [this.cast(this._pick(is, by, x), input.type)];
      }
      case 'expand':
        return [this._expand(input, list('newShape'))];
      case 'gather':
        return [
          this._gather(
            input,
            this._held(p.indices!, [shape[o.axis as number]!]),
            o.axis as number,
          ),
        ];
      case 'gatherElements':
        return [
          w.node(
            'GatherElements',
            [input, this._held(p.indices!, [shape[o.axis as number]!])],
            input.type,
            p.indices!.shape,
            { axis: o.axis },
          ),
        ];
      case 'gatherND': {
        const at = p.indices!.shape;
        return [
          w.node(
            'GatherND',
            [input, this._held(p.indices!, shape.slice(0, at[at.length - 1]))],
            input.type,
            [...at.slice(0, -1), ...shape.slice(at[at.length - 1])],
          ),
        ];
      }
      case 'scatterElements':
      case 'scatterND': {
        const at = p.indices!.shape;
        const held = this._held(
          p.indices!,
          name === 'scatterND'
            ? shape.slice(0, at[at.length - 1])
            : [shape[o.axis as number]!],
        );
        return [
          w.node(
            name === 'scatterND' ? 'ScatterND' : 'ScatterElements',
            [input, held, p.updates!],
            input.type,
            shape,
            name === 'scatterND' ? {} : { axis: o.axis },
          ),
        ];
      }
      case 'gemm': {
        const f = (value: Value | undefined): Value | null =>
          value ? this.cast(value, 'float32') : null;
        const to = [
          shape[o.aTranspose ? 1 : 0]!,
          p.b!.shape[o.bTranspose ? 0 : 1]!,
        ];
        const made = w.node('Gemm', [f(input), f(p.b), f(p.c)], 'float32', to, {
          alpha: { f: Number(numberOf(o.alpha)) },
          beta: { f: Number(numberOf(o.beta)) },
          transA: o.aTranspose ? 1 : 0,
          transB: o.bTranspose ? 1 : 0,
        });
        return [this.cast(made, input.type)];
      }
      case 'gru':
      case 'gruCell':
      case 'lstm':
      case 'lstmCell':
        return this._recurrent(name, p, o);
      case 'matmul': {
        const b = p.b!.shape;
        const to = [
          ...both(shape.slice(0, -2), b.slice(0, -2)),
          shape[rank - 2]!,
          b[b.length - 1]!,
        ];
        const made = w.node(
          'MatMul',
          [this.cast(input, 'float32'), this.cast(p.b!, 'float32')],
          'float32',
          to,
        );
        return [this.cast(made, input.type)];
      }
      case 'pad': {
        if (!rank) return [this._one('Identity', input)];
        const before = list('beginningPadding');
        const after = list('endingPadding');
        const mode = {
          constant: 'constant',
          edge: 'edge',
          reflection: 'reflect',
        }[o.mode as 'edge'];
        return [
          this._over(
            input,
            ['float32', 'int32', 'int64', 'uint32', 'uint64', 'int8', 'uint8'],
            (x) =>
              w.node(
                'Pad',
                [
                  x,
                  w.ints([...before, ...after]),
                  mode === 'constant' ? this._number(x, o.value) : null,
                ],
                x.type,
                shape.map((size, i) => size + before[i]! + after[i]!),
                { mode },
              ),
          ),
        ];
      }
      case 'averagePool2d':
      case 'l2Pool2d':
      case 'maxPool2d':
        return [this._pooled(name, input, o, operator)];
      case 'resample2d':
        return [this._resampled(input, o)];
      case 'reshape':
        return [this._reshape(this._one('Identity', input), list('newShape'))];
      case 'reverse': {
        const axes = list('axes');
        if (!axes.length) return [this._one('Identity', input)];
        const least = Number.MIN_SAFE_INTEGER;
        return [
          w.node(
            'Slice',
            [
              input,
              w.ints(axes.map(() => -1)),
              w.ints(axes.map(() => least)),
              w.ints(axes),
              w.ints(axes.map(() => -1)),
            ],
            input.type,
            shape,
          ),
        ];
      }
      case 'slice': {
        if (!rank) return [this._one('Identity', input)];
        const starts = list('starts');
        const sizes = list('sizes');
        const strides = list('strides');
        return [
          w.node(
            'Slice',
            [
              input,
              w.ints(starts),
              w.ints(starts.map((start, i) => start + sizes[i]!)),
              w.ints(range(rank)),
              w.ints(strides),
            ],
            input.type,
            sizes.map((size, i) => Math.ceil(size / strides[i]!)),
          ),
        ];
      }
      case 'softmax':
        return [
          this._over(input, FLOAT, (x) =>
            w.node('Softmax', [x], x.type, shape, { axis: o.axis }),
          ),
        ];
      case 'split':
        return this._split(input, list('splits'), o.axis as number);
      case 'tile': {
        if (!rank) return [this._one('Identity', input)];
        const by = list('repetitions');
        return [
          this._over(
            input,
            ['float32', 'int32', 'int64', 'uint32', 'uint64', 'int8', 'uint8'],
            (x) =>
              w.node(
                'Tile',
                [x, w.ints(by)],
                x.type,
                shape.map((size, i) => size * by[i]!),
              ),
          ),
        ];
      }
      case 'transpose':
        return [
          this._transpose(this._one('Identity', input), list('permutation')),
        ];
      case 'triangular': {
        const [rows, columns] = shape.slice(-2) as [number, number];
        const mask = new Uint8Array(rows * columns);
        for (let y = 0; y < rows; y += 1) {
          for (let x = 0; x < columns; x += 1) {
            const off = x - y - (o.diagonal as number);
            mask[y * columns + x] = (o.upper ? off >= 0 : off <= 0) ? 1 : 0;
          }
        }
        const keep = w.constant('bool', [rows, columns], mask);
        return [
          this._over(input, ['float32', 'int32', 'int64', 'uint8'], (x) =>
            this._pick(keep, x, w.scalar(x.type, 0)),
          ),
        ];
      }
      case 'where': {
        // a tensor of 0s and 1s, and any other value is as true
        const is = this.cast(p.condition!, 'bool');
        const made = this._pick(is, p.trueValue!, p.falseValue!);
        return [made];
      }
    }
    throw new Error(`The operation ${name} is not supported.`);
  }

  private _line(x: Value, alpha: unknown, beta: unknown): Value {
    return this._op(
      'Add',
      this._op('Mul', x, this._number(x, alpha)),
      this._number(x, beta),
    );
  }

  private _normalized(
    x: Value,
    mean: Value,
    variance: Value,
    scale: Value | null,
    bias: Value | null,
    epsilon: unknown,
  ): Value {
    const off = this._op('Sub', x, mean);
    const root = this._one(
      'Sqrt',
      this._op('Add', variance, this._number(x, epsilon)),
    );
    let out = this._op('Div', off, root);
    if (scale) out = this._op('Mul', out, scale);
    return bias ? this._op('Add', out, bias) : out;
  }

  private _casted(input: Value, to: OnnxType): Value {
    if (input.type === to) return this._one('Identity', input);
    if (/float/.test(input.type) && !/float/.test(to)) {
      // the bits of a number past the integer's range are the platform's, and
      // no processor's: toward zero, and to 64 bits first, whose low bits an
      // integer of fewer has the same on every one
      return this.cast(this.cast(this.cast(input, 'float32'), 'int64'), to);
    }
    return this.cast(input, to);
  }

  private _reduced(
    name: string,
    input: Value,
    o: Record<string, unknown>,
  ): Value {
    const [op, kernels] = REDUCED[name]!;
    const axes = o.axes as number[];
    const { shape } = input;
    const kept = shape.map((size, i) => (axes.includes(i) ? 1 : size));
    const to = o.keepDimensions
      ? kept
      : shape.filter((_, i) => !axes.includes(i));
    // over no axis at all it is still the operation of each element, which
    // ONNX has as every axis or as nothing: over one more, of one element
    const from = axes.length ? input : this._reshape(input, [...shape, 1]);
    const over = axes.length ? axes : [shape.length];
    const reduce = (x: Value): Value =>
      this._w.node(
        op,
        [x, this._w.ints(over)],
        x.type,
        axes.length ? kept : [...shape, 1],
        { keepdims: 1 },
      );
    const made = /M(ax|in)$/.test(name)
      ? this._picked(from, reduce)
      : this._over(from, kernels, reduce);
    return this._reshape(made, to);
  }

  private _convolved(
    name: string,
    p: Record<string, Value>,
    o: Record<string, unknown>,
  ): Value {
    const nhwc = o.inputLayout === 'nhwc';
    const letters = String(o.filterLayout);
    const wanted = name === 'conv2d' ? 'oihw' : 'iohw';
    const x = this._transpose(
      this.cast(p.input!, 'float32'),
      nhwc ? [0, 3, 1, 2] : [0, 1, 2, 3],
    );
    const filter = this._transpose(
      this.cast(p.filter!, 'float32'),
      [...wanted].map((letter) => letters.indexOf(letter)),
    );
    const [t, b, l, r] = o.padding as [number, number, number, number];
    const strides = o.strides as number[];
    const dilations = o.dilations as number[];
    const groups = o.groups as number;
    const spans = filter.shape.slice(2);
    const pads = [
      [t, b],
      [l, r],
    ] as [number, number][];
    let to: number[];
    let more: number[] | undefined;
    if (name === 'conv2d') {
      to = spans.map((span, i) =>
        Math.floor(
          (x.shape[i + 2]! -
            ((span - 1) * dilations[i]! + 1) +
            pads[i]![0] +
            pads[i]![1]) /
            strides[i]! +
            1,
        ),
      );
    } else {
      const least = spans.map(
        (span, i) =>
          (x.shape[i + 2]! - 1) * strides[i]! +
          (span - 1) * dilations[i]! +
          1 -
          pads[i]![0] -
          pads[i]![1],
      );
      const sizes = o.outputSizes as number[] | undefined;
      more = sizes
        ? sizes.map((size, i) => size - least[i]!)
        : (o.outputPadding as number[]);
      to = least.map((size, i) => size + more![i]!);
    }
    const channels =
      name === 'conv2d' ? filter.shape[0]! : filter.shape[1]! * groups;
    const made = this._w.node(
      name === 'conv2d' ? 'Conv' : 'ConvTranspose',
      [x, filter, p.bias ? this.cast(p.bias, 'float32') : null],
      'float32',
      [x.shape[0]!, channels, ...to],
      {
        group: groups,
        strides,
        dilations,
        pads: [t, l, b, r],
        output_padding: more,
      },
    );
    return this.cast(
      this._transpose(made, nhwc ? [0, 2, 3, 1] : [0, 1, 2, 3]),
      p.input!.type,
    );
  }

  private _pooled(
    name: string,
    input: Value,
    o: Record<string, unknown>,
    operator: HtmlWebNNOperator,
  ): Value {
    const nhwc = o.layout === 'nhwc';
    const type = working(
      input.type,
      name === 'maxPool2d' ? ['float32', 'float64', 'int8', 'uint8'] : FLOAT,
    );
    const x = this._transpose(
      this.cast(input, type),
      nhwc ? [0, 3, 1, 2] : [0, 1, 2, 3],
    );
    const window = o.windowDimensions as number[];
    const [t, b, l, r] = o.padding as [number, number, number, number];
    const strides = o.strides as number[];
    const dilations = o.dilations as number[];
    const begin = [t, l];
    const end = [b, r];
    const sizes = this.outputs(operator)[0]!.shape;
    const to = nhwc ? sizes.slice(1, 3) : sizes.slice(2);
    // the sizes are known, and rounded up or down is padding or none: what an
    // attribute of ONNX's would say is held to rules of its own
    const reach = window.map((size, i) => (size - 1) * dilations[i]! + 1);
    to.forEach((size, i) => {
      const needs =
        (size - 1) * strides[i]! + reach[i]! - x.shape[i + 2]! - begin[i]!;
      if (needs > end[i]!) end[i] = needs;
    });
    let y = x;
    let count: Value | null = null;
    let over: Value | null = null;
    // ONNX Runtime has no padding of a window or more, which a size rounded up
    // comes to where the stride is one: the elements are put there instead
    if ([...begin, ...end].some((pad, i) => pad >= window[i % 2]!)) {
      const wide = x.shape.map((size, i) =>
        i < 2 ? size : size + begin[i - 2]! + end[i - 2]!,
      );
      const least = { int8: -128, uint8: 0 }[type as 'int8'] ?? -Infinity;
      // of three dimensions, the pool being of four: a `Pad` straight before a
      // pool is folded into it as the session is made, and refused there
      const flat = [x.shape[0]! * x.shape[1]!];
      const padded = this._w.node(
        'Pad',
        [
          this._reshape(x, [...flat, ...x.shape.slice(2)]),
          this._w.ints([0, ...begin, 0, ...end]),
          this._w.scalar(type, name === 'maxPool2d' ? least : 0),
        ],
        type,
        [...flat, ...wide.slice(2)],
      );
      y = this._reshape(padded, wide);
      // how many of the elements there are each window is over
      const along = (axis: 0 | 1): number[] =>
        range(to[axis]!).map((n) => {
          const from = n * strides[axis]! - begin[axis]!;
          const step = dilations[axis]!;
          const first = Math.max(0, Math.ceil(-from / step));
          const last = Math.min(
            window[axis]! - 1,
            Math.floor((x.shape[axis + 2]! - 1 - from) / step),
          );
          return Math.max(0, last - first + 1);
        });
      const [high, across] = [along(0), along(1)];
      if (name !== 'averagePool2d' && [...high, ...across].includes(0)) {
        const some = high.flatMap((a) => across.map((b) => (a * b ? 1 : 0)));
        over = this._w.constant('bool', [1, 1, ...to], Uint8Array.from(some));
      }
      if (name === 'averagePool2d') {
        // an average is of the elements there are, of a window's as many
        const parts = Float32Array.from(
          high.flatMap((a) =>
            across.map((b) => (window[0]! * window[1]!) / (a * b || Infinity)),
          ),
        );
        count = this._w.constant(
          'float32',
          [1, 1, ...to],
          new Uint8Array(parts.buffer),
        );
      }
      begin.fill(0);
      end.fill(0);
    }
    const op = {
      averagePool2d: 'AveragePool',
      l2Pool2d: 'LpPool',
      maxPool2d: 'MaxPool',
    }[name]!;
    let made = this._w.node(op, [y], type, [...x.shape.slice(0, 2), ...to], {
      kernel_shape: window,
      strides,
      dilations,
      pads: [...begin, ...end],
      p: name === 'l2Pool2d' ? 2 : undefined,
    });
    if (count) made = this._op('Mul', made, count);
    if (over) {
      // a window over padding alone, rounded up to, comes to 0
      const zero = this._w.scalar(type, 0);
      made = this._w.node('Where', [over, made, zero], type, made.shape);
    }
    return this.cast(
      this._transpose(made, nhwc ? [0, 2, 3, 1] : [0, 1, 2, 3]),
      input.type,
    );
  }

  /** What the graph says an operator makes. */
  outputs: (operator: HtmlWebNNOperator) => { shape: readonly number[] }[] =
    () => [];

  /** Every size is known, so which elements an axis is sampled at is worked
   *  out here, as the specification does: ONNX's `Resize` works a size out
   *  again from a scale, in a `float`. */
  private _resampled(input: Value, o: Record<string, unknown>): Value {
    const linear = o.mode === 'linear';
    const axes = o.axes as number[];
    const sizes = o.sizes as number[] | undefined;
    const scales = o.scales as number[];
    const type = linear ? 'float32' : input.type;
    let x = linear ? this.cast(input, type) : input;
    axes.forEach((axis, i) => {
      const from = input.shape[axis]!;
      const to = sizes ? sizes[i]! : Math.floor(from * scales[i]!);
      if (to === from) return;
      const at = range(to).map((n) =>
        Math.min(Math.max(((n + 0.5) * from) / to - 0.5, 0), from - 1),
      );
      if (!linear) {
        const picked = at.map((n) => Math.max(Math.ceil(n - 0.5), 0));
        x = this._gather(x, this._w.ints(picked), axis);
        return;
      }
      const low = this._gather(x, this._w.ints(at.map(Math.floor)), axis);
      const high = this._gather(x, this._w.ints(at.map(Math.ceil)), axis);
      const along = range(input.shape.length).map((n) => (n === axis ? to : 1));
      const weigh = (each: (n: number) => number): Value =>
        this._w.constant(
          'float32',
          along,
          new Uint8Array(Float32Array.from(at, each).buffer),
        );
      x = this._op(
        'Add',
        this._op(
          'Mul',
          low,
          weigh((n) => 1 - (n - Math.floor(n))),
        ),
        this._op(
          'Mul',
          high,
          weigh((n) => n - Math.floor(n)),
        ),
      );
    });
    if (x === input) return this._one('Identity', input);
    if (linear && !/float/.test(input.type)) x = this._one('Round', x);
    return this.cast(x, input.type);
  }

  /** A recurrent network, or one step of it: a cell is a network of one step
   *  and one direction, whose dimensions it has not. */
  private _recurrent(
    name: string,
    p: Record<string, Value>,
    o: Record<string, unknown>,
  ): Value[] {
    const w = this._w;
    const lstm = name.startsWith('lstm');
    const cell = name.endsWith('Cell');
    const gates = lstm ? 4 : 3;
    const hidden = o.hiddenSize as number;
    const type = p.input!.type;
    const f = (value: Value | undefined): Value | null => {
      if (!value) return null;
      const wide = this.cast(value, 'float32');
      return cell ? this._reshape(wide, [1, ...wide.shape]) : wide;
    };
    const input = f(p.input)!;
    const [steps, batch] = input.shape as [number, number];
    const ways = p.weight!.shape.length === 3 ? p.weight!.shape[0]! : 1;
    // the gates in ONNX's order: z, r and h, and i, o, f and c
    const order =
      o.layout === 'rzn'
        ? [1, 0, 2]
        : o.layout === 'ifgo'
          ? [0, 3, 1, 2]
          : null;
    const gated = (value: Value | null): Value | null => {
      if (!value || !order) return value;
      const parts = this._split(
        value,
        range(gates).map(() => hidden),
        1,
      );
      return this._concat(
        order.map((i) => parts[i]!),
        1,
      );
    };
    let bias: Value | null = null;
    if (p.bias || p.recurrentBias) {
      const none = (): Value =>
        w.constant(
          'float32',
          [ways, gates * hidden],
          new Uint8Array(4 * ways * gates * hidden),
        );
      bias = this._concat(
        [gated(f(p.bias)) ?? none(), gated(f(p.recurrentBias)) ?? none()],
        1,
      );
    }
    const named = (o.activations as string[]).map(
      (one) => one[0]!.toUpperCase() + one.slice(1),
    );
    const state = [ways, batch, hidden];
    const float = (shape: number[]) => ({ type: 'float32' as const, shape });
    const inputs = [
      input,
      gated(f(p.weight)),
      gated(f(p.recurrentWeight)),
      bias,
      null,
      f(p.initialHiddenState ?? p.hiddenState),
    ];
    if (lstm)
      inputs.push(f(p.initialCellState ?? p.cellState), f(p.peepholeWeight));
    const made = w.nodes(
      lstm ? 'LSTM' : 'GRU',
      inputs,
      [float([steps, ...state]), float(state), ...(lstm ? [float(state)] : [])],
      {
        hidden_size: hidden,
        direction: {
          forward: 'forward',
          backward: 'reverse',
          both: 'bidirectional',
        }[(o.direction ?? 'forward') as 'both'],
        activations: range(ways).flatMap(() => named),
        linear_before_reset: lstm ? undefined : o.resetAfter ? 1 : 0,
      },
    );
    const [all, ...last] = made as [Value, ...Value[]];
    const out = o.returnSequence ? [...last, all] : last;
    return out.map((one) =>
      this.cast(cell ? this._reshape(one, [batch, hidden]) : one, type),
    );
  }
}

/** A graph's model, and the names its inputs and outputs are fed by. */
export interface OnnxModel {
  model: Uint8Array;
  inputs: { name: string; type: OnnxType; shape: readonly number[] }[];
  /** One a name, which an operand that is two outputs is twice. */
  outputs: { name: string; type: OnnxType; shape: readonly number[] }[];
}

export function onnxModel(graph: HtmlWebNNGraphDescription): OnnxModel {
  const w = new Writer();
  const data = new Map<string, Uint8Array>();
  const operations = new Operations(w, (value) => data.get(value.name));
  operations.outputs = (operator) =>
    operator.outputs.map((i) => graph.operands[i]!);
  const values = new Map<number, Value>();
  const inputs = graph.inputs.map((i): Value => {
    const { dataType, shape } = graph.operands[i]!;
    const value = { name: w.name(), type: dataType as OnnxType, shape };
    w.value(11, value);
    values.set(i, value);
    return value;
  });
  const valueOf = (i: number): Value => {
    const had = values.get(i);
    if (had) return had;
    const { dataType, shape, data: bytes } = graph.operands[i]!;
    if (!bytes) throw new Error('An operand is read before it is made.');
    const value = w.constant(dataType as OnnxType, shape, bytes);
    data.set(value.name, bytes);
    values.set(i, value);
    return value;
  };
  for (const operator of graph.operators) {
    const taken: Record<string, Value> = {};
    let all: Value[] = [];
    for (const [key, of] of Object.entries(operator.operands)) {
      if (Array.isArray(of)) all = of.map(valueOf);
      else taken[key] = valueOf(of);
    }
    const made = operations.write(operator, taken, all);
    operator.outputs.forEach((i, n) => {
      const value = made[n]!;
      const wanted = graph.operands[i]!;
      // the types and shapes of our own nodes are kept by hand: what does not
      // come to the graph's is a mistake here, and a model that is wrong
      if (
        value.type !== wanted.dataType ||
        countOf(value.shape) !== countOf(wanted.shape) ||
        value.shape.length !== wanted.shape.length
      ) {
        throw new Error(
          `${operator.name} came to ${value.type}[${value.shape}], and not ${wanted.dataType}[${wanted.shape}].`,
        );
      }
      values.set(i, value);
    });
  }
  const outputs = graph.outputs.map(valueOf);
  for (const value of new Set(outputs)) w.value(12, value);
  return { model: w.done(), inputs, outputs };
}
