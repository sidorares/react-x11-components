// What each of WebNN's operations takes and what comes of it: the data types
// and the ranks of its operands, the checks its method steps make, the numbers
// cast to its input's data type and the shapes of its outputs
// (https://www.w3.org/TR/webnn/, 8). One set of rules, run twice.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the engine
// hands it to the page's context, where `installWebNN` (`webnn.ts`) throws a
// page's `TypeError`s by it, and the host calls it again over the graph that
// crossed (`ml.ts`), before anything native sees it. A page can replace every
// built-in the first run calls and describe any graph it likes, so the second
// is the one that guards; that the two are one function is what keeps a graph
// the page was told is good from being refused, and the other way round. It
// closes over nothing.

/** An operand's data type and shape (`MLOperandDescriptor`). */
export interface WebNNDescriptor {
  dataType: string;
  shape: number[];
}

/** `MLTensorLimits`. */
export interface WebNNTensorLimits {
  dataTypes: string[];
  rankRange: { min: number; max: number };
}

/** `MLOpSupportLimits`: what `opSupportLimits()` answers. */
export interface WebNNLimits {
  preferredInputLayout: string;
  maxTensorByteLength: number;
  input: WebNNTensorLimits;
  constant: WebNNTensorLimits;
  output: WebNNTensorLimits;
  [operation: string]:
    string | number | WebNNTensorLimits | Record<string, WebNNTensorLimits>;
}

/** What an engine says it runs, from which the limits are worked out. */
export interface WebNNSupport {
  /** The data types a tensor of a graph may have. */
  dataTypes: readonly string[];
  /** The most dimensions a tensor may have. */
  maxRank: number;
  /** The most bytes a tensor may hold. */
  maxTensorByteLength: number;
  preferredInputLayout?: 'nchw' | 'nhwc';
  /** The data types an operand of an operation may have, where they are fewer
   *  than the specification's: `{ pow: { a: ['float32'] } }`. What is said of
   *  an operand goes for every one whose type has to be the same. */
  operations?: Readonly<
    Record<string, Readonly<Record<string, readonly string[]>>>
  >;
}

/** An option as it is kept: a number is one that JSON can write, or text
 *  (`Infinity`, `NaN`, `-0`, a 64-bit integer as `12n`). */
export type WebNNOptions = Record<string, unknown>;

/** An argument of an operation's method, or a member of its options:
 *
 *  - `operand` is an `MLOperand`, `operands` a sequence of them;
 *  - `u32` is `[EnforceRange] unsigned long`, `wrap32` `unsigned long`, and
 *    `i32` `[EnforceRange] long`;
 *  - `u32s` and `wrap32s` are sequences, and `splits` is `u32` or `u32s`;
 *  - `double`, `number` (`MLNumber`), `floats` (`sequence<float>`) and
 *    `boolean` are what they say;
 *  - `activations` is a sequence of the enumeration `activation`, and any other
 *    is the name of an enumeration. */
export interface WebNNArgument {
  name: string;
  type: string;
}

export interface WebNNSignature {
  arguments: readonly WebNNArgument[];
  /** By name, as Web IDL reads a dictionary's members. */
  options: readonly WebNNArgument[];
}

export interface WebNNOperations {
  /** Every operation, in the specification's order. */
  readonly names: readonly string[];
  /** Every `MLOperandDataType`. */
  readonly dataTypes: readonly string[];
  /** What an operation's method takes, and in what order: its arguments and
   *  the members of its options, each with its Web IDL type. */
  signatureOf(name: string): WebNNSignature;
  /** The members of an enumeration a `WebNNArgument` names. */
  readonly enums: Readonly<Record<string, readonly string[]>>;
  /** What an engine that says so supports, as `opSupportLimits()` has it. */
  limits(support: WebNNSupport): WebNNLimits;
  /** A descriptor's length in bytes. */
  byteLength(descriptor: WebNNDescriptor): number;
  /** The checks of "check dimensions", and of a kind of tensor's limits:
   *  throws what is wrong. */
  checkDescriptor(
    descriptor: WebNNDescriptor,
    limits: WebNNLimits,
    kind: 'input' | 'constant' | 'output',
  ): void;
  /** "Cast" a number to a data type (WebNN, "Casting"), as `WebNNOptions`
   *  keeps one. */
  cast(value: number | bigint, dataType: string): number | string;
  /** The number an option kept is. */
  numberOf(value: unknown): number | bigint;
  /** A number's bytes, as a tensor of the data type holds it. */
  bytesOf(value: number | string, dataType: string): Uint8Array;
  /** Holds the options of a graph that crossed to what the method would have
   *  taken: a member it has, of its type. Throws what is wrong. */
  checkOptions(name: string, options: unknown): WebNNOptions;
  /** An operation's method steps past the checks of whose its operands are:
   *  what it answers, its options with their defaults filled in and their
   *  numbers cast. Throws a `TypeError` that says what is wrong. */
  infer(
    name: string,
    operands: Record<string, WebNNDescriptor | WebNNDescriptor[] | undefined>,
    options: WebNNOptions,
    limits: WebNNLimits,
  ): { outputs: WebNNDescriptor[]; options: WebNNOptions };
}

export function webnnOperations(): WebNNOperations {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  type D = WebNNDescriptor;

  // --- the table ------------------------------------------------------------
  //
  // The specification's "tensor limits" tables: an operation a line, its
  // operands each a name, its data types and its ranks. `=` is the first
  // operand's data types, `N` the most dimensions there are, and `?` an operand
  // an application may leave out.

  const SIZES: Record<string, number> = {
    float32: 4,
    float16: 2,
    int32: 4,
    uint32: 4,
    int64: 8,
    uint64: 8,
    int8: 1,
    uint8: 1,
    bfloat16: 2,
    float8e4m3: 1,
  };
  const dataTypes = Object.keys(SIZES);
  const FLOATS = ['float32', 'float16', 'bfloat16'];
  const TYPES: Record<string, string[]> = {
    any: dataTypes,
    float: FLOATS,
    signed: [...FLOATS, 'int64', 'int32', 'int8'],
    wide: [...FLOATS, 'int32', 'uint32', 'int64', 'uint64'],
    floating: [...FLOATS, 'float8e4m3'],
    resampled: [...FLOATS, 'uint8', 'int8'],
    index: ['int32', 'uint32', 'int64'],
    quantized: ['uint8', 'int8', 'uint32', 'int32', 'float8e4m3'],
    integer: ['int32', 'int64'],
    uint8: ['uint8'],
  };
  const TABLE = `
argMin,argMax: input any 1-N; output integer 0-N
batchNormalization: input float 1-N; mean = 1; variance = 1; scale? = 1; bias? = 1; output = 1-N
cast: input any 0-N; output any 0-N
clamp: input any 0-N; output = 0-N
concat: inputs any 1-N; output = 1-N
conv2d,convTranspose2d: input float 4; filter = 4; bias? = 1; output = 4
cumulativeSum: input wide 1-N; output = 1-N
add,sub,mul,div,max,min,pow: a any 0-N; b = 0-N; output = 0-N
equal,notEqual,greater,greaterOrEqual,lesser,lesserOrEqual: a any 0-N; b = 0-N; output uint8 0-N
logicalNot: a uint8 0-N; output uint8 0-N
logicalAnd,logicalOr,logicalXor: a uint8 0-N; b = 0-N; output uint8 0-N
isNaN,isInfinite: a floating 0-N; output uint8 0-N
abs,neg,sign: input signed 0-N; output = 0-N
ceil,cos,erf,exp,floor,log,reciprocal,roundEven,sin,sqrt,tan: input float 0-N; output = 0-N
identity: input any 0-N; output = 0-N
dequantizeLinear: input quantized 0-N; scale float 0-N; zeroPoint = 0-N; output float 0-N
quantizeLinear: input float 0-N; scale = 0-N; zeroPoint quantized 0-N; output quantized 0-N
elu,gelu,hardSigmoid,hardSwish,leakyRelu,linear,sigmoid,softplus,softsign,tanh: input float 0-N; output = 0-N
expand: input any 0-N; output = 0-N
gather: input any 1-N; indices index 0-N; output = 0-N
gatherElements: input any 1-N; indices index 1-N; output = 1-N
gatherND: input any 1-N; indices index 1-N; output = 0-N
gemm: a float 2; b = 2; c? = 0-2; output = 2
gru: input float 3; weight = 3; recurrentWeight = 3; bias? = 2; recurrentBias? = 2; initialHiddenState? = 3; output0 = 3; output1 = 4
gruCell: input float 2; weight = 2; recurrentWeight = 2; hiddenState = 2; bias? = 1; recurrentBias? = 1; output = 2
instanceNormalization: input float 4; scale? = 1; bias? = 1; output = 4
layerNormalization: input float 0-N; scale? = 0-N; bias? = 0-N; output = 0-N
lstm: input float 3; weight = 3; recurrentWeight = 3; bias? = 2; recurrentBias? = 2; peepholeWeight? = 2; initialHiddenState? = 3; initialCellState? = 3; output0 = 3; output1 = 3; output2 = 4
lstmCell: input float 2; weight = 2; recurrentWeight = 2; hiddenState = 2; cellState = 2; bias? = 1; recurrentBias? = 1; peepholeWeight? = 1; output0 = 2; output1 = 2
matmul: a float 2-N; b = 2-N; output = 2-N
pad: input any 0-N; output = 0-N
averagePool2d,l2Pool2d: input float 4; output = 4
maxPool2d: input any 4; output = 4
prelu: input signed 0-N; slope = 0-N; output = 0-N
reduceL1,reduceSum,reduceSumSquare,reduceProduct: input wide 0-N; output = 0-N
reduceL2,reduceLogSum,reduceLogSumExp,reduceMean: input float 0-N; output = 0-N
reduceMax,reduceMin: input any 0-N; output = 0-N
relu: input signed 0-N; output = 0-N
resample2d: input resampled 4; output = 4
reshape: input any 0-N; output = 0-N
reverse: input any 0-N; output = 0-N
scatterElements: input any 1-N; indices index 1-N; updates = 1-N; output = 1-N
scatterND: input any 1-N; indices index 1-N; updates = 0-N; output = 1-N
slice: input any 0-N; output = 0-N
softmax: input float 1-N; output = 1-N
split: input any 1-N; outputs = 1-N
tile: input any 0-N; output = 0-N
transpose: input any 0-N; output = 0-N
triangular: input any 2-N; output = 2-N
where: condition uint8 0-N; trueValue any 0-N; falseValue trueValue 0-N; output trueValue 0-N`;

  interface Row {
    name: string;
    optional: boolean;
    types: string;
    min: number;
    max: number;
    output: boolean;
  }
  const ROWS: Record<string, Row[]> = {};
  const names: string[] = [];
  for (const line of TABLE.trim().split('\n')) {
    const colon = line.indexOf(':');
    const rows = line
      .slice(colon + 1)
      .split(';')
      .map((part): Row => {
        const [name, types, ranks] = part.trim().split(' ') as [
          string,
          string,
          string,
        ];
        const [min, max] = ranks.split('-') as [string, string | undefined];
        const last = max ?? min;
        return {
          name: name.replace('?', ''),
          optional: name.endsWith('?'),
          types,
          min: Number(min),
          max: last === 'N' ? Infinity : Number(last),
          output: name.startsWith('output'),
        };
      });
    for (const name of line.slice(0, colon).split(',')) {
      ROWS[name] = rows;
      names.push(name);
    }
  }

  /** The arguments and the options that are no operands, where a method has
   *  any: the operands that have to be there are the arguments before them. */
  const TAKES = `
argMin,argMax: axis u32 | keepDimensions boolean, outputDataType dataType
batchNormalization: | axis u32, epsilon double
cast: dataType dataType |
clamp: | minValue number, maxValue number
concat: axis u32 |
conv2d: | padding u32s, strides u32s, dilations u32s, groups u32, inputLayout layout, filterLayout filter
convTranspose2d: | padding u32s, strides u32s, dilations u32s, outputPadding u32s, outputSizes u32s, groups u32, inputLayout layout, filterLayout transposed
cumulativeSum: axis wrap32 | exclusive boolean, reversed boolean
elu,leakyRelu: | alpha double
hardSigmoid,linear: | alpha double, beta double
expand,reshape: newShape u32s |
gather,gatherElements,scatterElements: | axis u32
gemm: | alpha double, beta double, aTranspose boolean, bTranspose boolean
gru: steps u32, hiddenSize u32 | resetAfter boolean, returnSequence boolean, direction direction, layout gruLayout, activations activations
gruCell: hiddenSize u32 | resetAfter boolean, layout gruLayout, activations activations
instanceNormalization: | epsilon double, layout layout
layerNormalization: | axes u32s, epsilon double
lstm: steps u32, hiddenSize u32 | returnSequence boolean, direction direction, layout lstmLayout, activations activations
lstmCell: hiddenSize u32 | layout lstmLayout, activations activations
pad: beginningPadding u32s, endingPadding u32s | mode padding, value number
averagePool2d,l2Pool2d,maxPool2d: | windowDimensions u32s, padding u32s, strides u32s, dilations u32s, layout layout, outputShapeRounding rounding, outputSizes u32s
reduceL1,reduceSum,reduceSumSquare,reduceProduct,reduceL2,reduceLogSum,reduceLogSumExp,reduceMean,reduceMax,reduceMin: | axes u32s, keepDimensions boolean
resample2d: | mode interpolation, scales floats, sizes u32s, axes u32s
reverse: | axes u32s
slice: starts u32s, sizes u32s | strides u32s
softmax: axis u32 |
split: splits splits | axis u32
tile: repetitions wrap32s |
transpose: | permutation u32s
triangular: | upper boolean, diagonal i32`;
  const enums: Record<string, string[]> = {
    dataType: dataTypes,
    layout: ['nchw', 'nhwc'],
    filter: ['oihw', 'hwio', 'ohwi', 'ihwo'],
    transposed: ['iohw', 'hwoi', 'ohwi'],
    direction: ['forward', 'backward', 'both'],
    gruLayout: ['zrn', 'rzn'],
    lstmLayout: ['iofg', 'ifgo'],
    activation: ['relu', 'sigmoid', 'tanh'],
    padding: ['constant', 'edge', 'reflection'],
    rounding: ['floor', 'ceil'],
    interpolation: ['nearest-neighbor', 'linear'],
  };
  const SIGNATURES: Record<string, WebNNSignature> = {};
  for (const name of names) {
    const rows = ROWS[name]!.filter((row) => !row.output);
    const operand = (row: Row): WebNNArgument => ({
      name: row.name,
      type: row.name === 'inputs' ? 'operands' : 'operand',
    });
    SIGNATURES[name] = {
      arguments: rows.filter((row) => !row.optional).map(operand),
      options: rows.filter((row) => row.optional).map(operand),
    };
  }
  const readArguments = (text: string): WebNNArgument[] =>
    text
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name, type] = part.split(' ') as [string, string];
        return { name, type };
      });
  for (const line of TAKES.trim().split('\n')) {
    const colon = line.indexOf(':');
    const [taken, options] = line.slice(colon + 1).split('|') as [
      string,
      string,
    ];
    for (const name of line.slice(0, colon).split(',')) {
      const had = SIGNATURES[name]!;
      SIGNATURES[name] = {
        arguments: [...had.arguments, ...readArguments(taken)],
        options: [...had.options, ...readArguments(options)].sort((a, b) =>
          a.name < b.name ? -1 : 1,
        ),
      };
    }
  }

  const rowsOf = (name: string): Row[] => {
    const rows = Object.prototype.hasOwnProperty.call(ROWS, name)
      ? ROWS[name]
      : undefined;
    if (!rows) throw new TypeError(`'${name}' is no operation.`);
    return rows;
  };

  const limits = (support: WebNNSupport): WebNNLimits => {
    const had = dataTypes.filter((t) => support.dataTypes.includes(t));
    const N = support.maxRank;
    const all = (): WebNNTensorLimits => ({
      dataTypes: [...had],
      rankRange: { min: 0, max: N },
    });
    const out: WebNNLimits = {
      preferredInputLayout: support.preferredInputLayout ?? 'nchw',
      maxTensorByteLength: support.maxTensorByteLength,
      input: all(),
      constant: all(),
      output: all(),
    };
    for (const name of names) {
      const said = support.operations?.[name] ?? {};
      const made: Record<string, WebNNTensorLimits> = {};
      const rows = ROWS[name]!;
      for (const row of rows) {
        // an operand whose type is another's has the other's types
        const of =
          row.types === '='
            ? rows[0]!.name
            : TYPES[row.types]
              ? null
              : row.types;
        const types = of
          ? made[of]!.dataTypes
          : TYPES[row.types]!.filter((t) => had.includes(t));
        const own = said[row.name];
        made[row.name] = {
          dataTypes: own ? types.filter((t) => own.includes(t)) : [...types],
          rankRange: { min: row.min, max: Math.min(row.max, N) },
        };
      }
      out[name] = made;
    }
    return out;
  };

  // --- numbers --------------------------------------------------------------

  /** The largest a finite value of a type is before the next is infinite, its
   *  fraction's bits and the exponent of its smallest normal value. */
  const FORMATS: Record<string, [number, number, number]> = {
    float32: [2 ** 128, 23, -126],
    float16: [2 ** 16, 10, -14],
    bfloat16: [2 ** 128, 7, -126],
    float8e4m3: [480, 3, -6],
  };
  const INTEGERS: Record<string, [bigint, bigint]> = {
    int64: [-(2n ** 63n), 2n ** 63n - 1n],
    uint64: [0n, 2n ** 64n - 1n],
    int32: [-(2n ** 31n), 2n ** 31n - 1n],
    uint32: [0n, 2n ** 32n - 1n],
    int8: [-128n, 127n],
    uint8: [0n, 255n],
  };
  const isFloat = (dataType: string): boolean => dataType in FORMATS;

  /** To the nearest integer, a half to the even one, of what is no negative. */
  const nearest = (x: number): number => {
    const down = Math.floor(x);
    const past = x - down;
    if (past < 0.5) return down;
    if (past > 0.5) return down + 1;
    return down % 2 === 0 ? down : down + 1;
  };
  /** The exponent of a finite number that is not 0. */
  const exponentOf = (x: number): number => {
    let e = Math.floor(Math.log2(x));
    // the logarithm of a number beside a power of two may round across it
    while (2 ** e > x) e -= 1;
    while (2 ** (e + 1) <= x) e += 1;
    return e;
  };
  /** ConvertToFloat. */
  const toFloat = (x: number, dataType: string): number => {
    if (x !== x || x === 0) return x;
    const [upper, bits, least] = FORMATS[dataType]!;
    const size = Math.abs(x);
    let y = upper;
    if (size < upper) {
      const step = 2 ** (Math.max(exponentOf(size), least) - bits);
      y = nearest(size / step) * step;
    }
    if (y >= upper) y = dataType === 'float8e4m3' ? 448 : Infinity;
    return x < 0 ? -y : y;
  };
  /** ConvertToInt. */
  const toInteger = (x: number | bigint, dataType: string): bigint => {
    const [lower, upper] = INTEGERS[dataType]!;
    if (typeof x === 'bigint') return x < lower ? lower : x > upper ? upper : x;
    if (x !== x) return 0n;
    if (x <= Number(lower)) return lower;
    if (x >= Number(upper)) return upper;
    // toward zero: the specification rounds to the nearest, a half to the even
    // one, and its tests, and Chromium, have the integer part
    return BigInt(Math.trunc(x));
  };

  /** A number as an option keeps it: JSON writes no infinity, no NaN, no
   *  negative zero and no 64-bit integer. */
  const kept = (x: number | bigint): number | string => {
    if (typeof x === 'bigint') {
      // past the range of every type there is, any two come to the same
      if (x > 2n ** 64n) x = 2n ** 64n;
      if (x < -(2n ** 64n)) x = -(2n ** 64n);
      const small = x >= -9007199254740991n && x <= 9007199254740991n;
      return small ? Number(x) : `${x}n`;
    }
    return x !== x || x === Infinity || x === -Infinity
      ? String(x)
      : x === 0 && 1 / x < 0
        ? '-0'
        : x;
  };
  const numberOf = (value: unknown): number | bigint => {
    if (typeof value === 'number') return value;
    const said = typeof value === 'string' ? value : '';
    if (/^-?\d{1,20}n$/.test(said)) return BigInt(said.slice(0, -1));
    if (said === 'NaN') return NaN;
    if (said === 'Infinity') return Infinity;
    if (said === '-Infinity') return -Infinity;
    if (said === '-0') return -0;
    throw new TypeError('An option is no number.');
  };
  const cast = (value: number | bigint, dataType: string): number | string =>
    isFloat(dataType)
      ? kept(toFloat(Number(value), dataType))
      : kept(toInteger(value, dataType));

  const bytesOf = (value: number | string, dataType: string): Uint8Array => {
    const x = numberOf(value);
    const bytes = new Uint8Array(SIZES[dataType]!);
    const view = new DataView(bytes.buffer);
    switch (dataType) {
      case 'float32':
        view.setFloat32(0, Number(x), true);
        break;
      case 'bfloat16': {
        const whole = new DataView(new ArrayBuffer(4));
        whole.setFloat32(0, toFloat(Number(x), dataType));
        view.setUint16(0, whole.getUint16(0), true);
        break;
      }
      case 'float16':
      case 'float8e4m3': {
        const [, bits, least] = FORMATS[dataType]!;
        const y = toFloat(Number(x), dataType);
        const half = dataType === 'float16';
        const wide = half ? 5 : 4;
        const negative = y < 0 || (y === 0 && 1 / y < 0) ? 1 : 0;
        let code: number;
        if (y !== y) code = half ? 0x7e00 : 0x7f;
        else if (y === Infinity || y === -Infinity) code = 0x7c00;
        else if (y === 0) code = 0;
        else {
          const size = Math.abs(y);
          const e = Math.max(exponentOf(size), least);
          const whole = size / 2 ** (e - bits);
          // a subnormal has no leading bit, and an exponent field of 0
          code = whole + (e - least) * 2 ** bits;
        }
        const signed = code + negative * 2 ** (wide + bits);
        if (half) view.setUint16(0, signed, true);
        else view.setUint8(0, signed);
        break;
      }
      case 'int64':
        view.setBigInt64(0, BigInt(x), true);
        break;
      case 'uint64':
        view.setBigUint64(0, BigInt(x), true);
        break;
      case 'int32':
        view.setInt32(0, Number(x), true);
        break;
      case 'uint32':
        view.setUint32(0, Number(x), true);
        break;
      case 'int8':
        view.setInt8(0, Number(x));
        break;
      default:
        view.setUint8(0, Number(x));
    }
    return bytes;
  };

  // --- shapes ---------------------------------------------------------------

  const MOST = 2147483647;
  const fail = (message: string): never => {
    throw new TypeError(message);
  };
  const said = (shape: readonly number[]): string => `[${shape.join(',')}]`;
  /** "Valid dimension". */
  const valid = (n: number): boolean =>
    Number.isInteger(n) && n > 0 && n <= MOST;
  const countOf = (shape: readonly number[]): number => {
    let count = 1;
    for (const size of shape) count *= size;
    return count;
  };
  const byteLength = (d: D): number => countOf(d.shape) * SIZES[d.dataType]!;

  const checkShape = (d: D, limit: WebNNLimits, what: string): void => {
    for (const size of d.shape) {
      if (!valid(size)) {
        fail(`${what} has a dimension of ${size}, which is not supported.`);
      }
    }
    if (!valid(countOf(d.shape))) {
      fail(`${what} ${said(d.shape)} has too many elements.`);
    }
    if (byteLength(d) > limit.maxTensorByteLength) {
      fail(
        `${what} of ${byteLength(d)} bytes is larger than the largest supported, ${limit.maxTensorByteLength} bytes.`,
      );
    }
  };
  /** A data type and a rank against what an operand may have. */
  const checkLimits = (d: D, of: WebNNTensorLimits, what: string): void => {
    if (!of.dataTypes.includes(d.dataType)) {
      fail(
        `${what} is of ${d.dataType}, and has to be of one of [${of.dataTypes.join(', ')}].`,
      );
    }
    const rank = d.shape.length;
    if (rank < of.rankRange.min || rank > of.rankRange.max) {
      fail(
        `${what} has ${rank} dimensions, and has to have ${of.rankRange.min} to ${of.rankRange.max}.`,
      );
    }
  };
  const checkDescriptor = (
    d: D,
    limit: WebNNLimits,
    kind: 'input' | 'constant' | 'output',
  ): void => {
    checkLimits(d, limit[kind], `The ${kind}`);
    checkShape(d, limit, `The ${kind}`);
  };

  const same = (a: readonly number[], b: readonly number[]): boolean =>
    a.length === b.length && a.every((size, i) => size === b[i]);
  const needShape = (d: D | undefined, shape: number[], what: string): void => {
    if (d && !same(d.shape, shape)) {
      fail(
        `The shape of ${what} is ${said(d.shape)}, and has to be ${said(shape)}.`,
      );
    }
  };
  const needAxis = (axis: number, rank: number): void => {
    if (axis >= rank) {
      fail(`The axis ${axis} is not in the range of ${rank} dimensions.`);
    }
  };
  /** Axes that are each in range and none twice. */
  const needAxes = (axes: number[], rank: number): void => {
    axes.forEach((axis, i) => {
      needAxis(axis, rank);
      if (axes.indexOf(axis) !== i) fail(`The axis ${axis} is there twice.`);
    });
  };
  const range = (from: number, to: number): number[] => {
    const out: number[] = [];
    for (let i = from; i < to; i += 1) out.push(i);
    return out;
  };
  const both = (a: readonly number[], b: readonly number[]): number[] => {
    const rank = Math.max(a.length, b.length);
    return range(0, rank).map((i) => {
      const x = a[i - (rank - a.length)] ?? 1;
      const y = b[i - (rank - b.length)] ?? 1;
      if (x !== y && x !== 1 && y !== 1) {
        fail(`The shapes ${said(a)} and ${said(b)} do not broadcast.`);
      }
      return Math.max(x, y);
    });
  };
  const onto = (from: readonly number[], to: readonly number[]): void => {
    const off = to.length - from.length;
    if (off < 0 || from.some((size, i) => size !== 1 && size !== to[i + off])) {
      fail(`The shape ${said(from)} does not broadcast to ${said(to)}.`);
    }
  };
  const blocks = (from: D, to: D, what: string): void => {
    if (
      from.shape.length !== to.shape.length ||
      from.shape.some((size, i) => to.shape[i]! % size !== 0)
    ) {
      fail(
        `The shape of ${what} ${said(from.shape)} does not broadcast in blocks to ${said(to.shape)}.`,
      );
    }
  };
  const pair = (o: Any, name: string, otherwise: number[]): number[] => {
    o[name] ??= otherwise;
    if (o[name].length !== otherwise.length) {
      fail(`${name} has to have ${otherwise.length} items.`);
    }
    return o[name];
  };
  const noZero = (list: number[], name: string): void => {
    if (list.some((n) => n === 0)) fail(`${name} has an item of 0.`);
  };
  /** What `keepDimensions` and `axes` leave of a shape. */
  const reduced = (
    shape: number[],
    axes: number[],
    keep: boolean,
  ): number[] => {
    needAxes(axes, shape.length);
    return keep
      ? shape.map((size, i) => (axes.includes(i) ? 1 : size))
      : shape.filter((_, i) => !axes.includes(i));
  };
  /** "Calculate conv output size", not yet rounded. */
  const slid = (
    size: number,
    filter: number,
    before: number,
    after: number,
    stride: number,
    dilation: number,
  ): number =>
    (size - ((filter - 1) * dilation + 1) + before + after) / stride + 1;
  /** The specification has no such step. Its tests do, and so does Chromium: a
   *  step past all there is to step over is a mistake. */
  const within = (what: string, steps: number[], sizes: number[]): void => {
    steps.forEach((n, i) => {
      if (n > sizes[i]!) fail(`${what} has ${n}, larger than ${sizes[i]}.`);
    });
  };
  /** What a padded input is, which an engine may have to make. */
  const roomy = (bytes: number, [high, across]: number[], most: number) => {
    if (!valid(high!) || !valid(across!) || bytes * high! * across! > most) {
      fail('The input is too large with its padding.');
    }
  };
  /** An input's [batches, channels, height, width], and a shape of the same
   *  layout from them. */
  const read = (shape: number[], layout: string): number[] =>
    layout === 'nhwc' ? [shape[0]!, shape[3]!, shape[1]!, shape[2]!] : shape;
  const written = (s: number[], layout: string): number[] =>
    layout === 'nhwc' ? [s[0]!, s[2]!, s[3]!, s[1]!] : s;
  const numbers = (o: Any, dataType: string, each: Record<string, number>) => {
    for (const name of Object.keys(each)) {
      o[name] = cast(numberOf(o[name] ?? each[name]), dataType);
    }
  };
  const product = (a: number, b: number, what: string): number => {
    if (!valid(a * b)) fail(`${what} of ${a} is too large.`);
    return a * b;
  };
  const activations = (o: Any, otherwise: string[]): void => {
    o.activations ??= otherwise;
    if (o.activations.length !== otherwise.length) {
      fail(`activations has to have ${otherwise.length} items.`);
    }
  };

  const UNARY = new Set(
    'abs,neg,sign,ceil,cos,erf,exp,floor,log,reciprocal,roundEven,sin,sqrt,tan,identity,gelu,hardSwish,relu,sigmoid,softplus,softsign,tanh'.split(
      ',',
    ),
  );
  const BINARY = new Set('add,sub,mul,div,max,min,pow'.split(','));
  const COMPARED = new Set(
    'equal,notEqual,greater,greaterOrEqual,lesser,lesserOrEqual,logicalAnd,logicalOr,logicalXor'.split(
      ',',
    ),
  );

  const shapesOf = (name: string, p: Any, o: Any, most: number): D[] => {
    // the operand whose data type is the output's, for most
    const input: D = p.input ?? p.a ?? p.inputs?.[0] ?? p.condition;
    const type = input.dataType;
    const shape = input.shape;
    const rank = shape.length;
    const like = (to: number[], dataType = type): D[] => [
      { dataType, shape: [...to] },
    ];
    if (UNARY.has(name)) return like(shape);
    if (BINARY.has(name)) return like(both(shape, p.b.shape));
    if (COMPARED.has(name)) return like(both(shape, p.b.shape), 'uint8');
    if (name.startsWith('reduce')) {
      o.axes ??= range(0, rank);
      o.keepDimensions ??= false;
      return like(reduced(shape, o.axes, o.keepDimensions));
    }
    switch (name) {
      case 'logicalNot':
      case 'isNaN':
      case 'isInfinite':
        return like(shape, 'uint8');
      case 'argMin':
      case 'argMax': {
        o.keepDimensions ??= false;
        o.outputDataType ??= 'int32';
        const to = reduced(shape, [o.axis], o.keepDimensions);
        return like(to, o.outputDataType);
      }
      case 'batchNormalization': {
        o.axis ??= 1;
        needAxis(o.axis, rank);
        for (const of of ['mean', 'variance', 'scale', 'bias']) {
          needShape(p[of], [shape[o.axis]!], of);
        }
        numbers(o, type, { epsilon: 1e-5 });
        return like(shape);
      }
      case 'cast':
        return like(shape, o.dataType);
      case 'clamp': {
        numbers(o, type, { minValue: -Infinity, maxValue: Infinity });
        if (numberOf(o.minValue) > numberOf(o.maxValue)) {
          fail('minValue is greater than maxValue.');
        }
        return like(shape);
      }
      case 'concat': {
        needAxis(o.axis, rank);
        const to = [...shape];
        p.inputs.slice(1).forEach((next: D, i: number) => {
          if (next.dataType !== type) {
            fail(`The data type of inputs[${i + 1}] is not that of the first.`);
          }
          if (next.shape.length !== rank) {
            fail(`The rank of inputs[${i + 1}] is not that of the first.`);
          }
          next.shape.forEach((size, dim) => {
            if (dim === o.axis) to[dim]! += size;
            else if (size !== shape[dim]) {
              fail(
                `The shape of inputs[${i + 1}] ${said(next.shape)} is not that of the first past the axis ${o.axis}.`,
              );
            }
          });
        });
        return like(to);
      }
      case 'conv2d':
      case 'convTranspose2d':
        return like(convolved(name, p, o, most));
      case 'cumulativeSum':
        needAxis(o.axis, rank);
        o.exclusive ??= false;
        o.reversed ??= false;
        return like(shape);
      case 'dequantizeLinear':
      case 'quantizeLinear': {
        needShape(p.zeroPoint, p.scale.shape, 'zeroPoint');
        blocks(p.scale, input, 'scale');
        return like(shape, (name[0] === 'd' ? p.scale : p.zeroPoint).dataType);
      }
      case 'elu':
        numbers(o, type, { alpha: 1 });
        return like(shape);
      case 'hardSigmoid':
        numbers(o, type, { alpha: 0.2, beta: 0.5 });
        return like(shape);
      case 'leakyRelu':
        numbers(o, type, { alpha: 0.01 });
        return like(shape);
      case 'linear':
        numbers(o, type, { alpha: 1, beta: 0 });
        return like(shape);
      case 'expand':
        onto(shape, o.newShape);
        return like(o.newShape);
      case 'gather':
        o.axis ??= 0;
        needAxis(o.axis, rank);
        return like([
          ...shape.slice(0, o.axis),
          ...p.indices.shape,
          ...shape.slice(o.axis + 1),
        ]);
      case 'gatherElements':
      case 'scatterElements': {
        o.axis ??= 0;
        needAxis(o.axis, rank);
        const to = p.indices.shape;
        needShape(
          p.indices,
          shape.map((size, i) => (i === o.axis ? (to[i] ?? size) : size)),
          'indices',
        );
        if (name === 'gatherElements') return like(to);
        needShape(p.updates, to, 'updates');
        return like(shape);
      }
      case 'gatherND':
      case 'scatterND': {
        const at: number[] = p.indices.shape;
        const deep = at[at.length - 1]!;
        if (deep > rank) {
          fail(
            `An index of ${deep} coordinates is too long for ${rank} dimensions.`,
          );
        }
        const to = [...at.slice(0, -1), ...shape.slice(deep)];
        if (name === 'gatherND') return like(to);
        needShape(p.updates, to, 'updates');
        return like(shape);
      }
      case 'gemm': {
        numbers(o, type, { alpha: 1, beta: 1 });
        o.aTranspose ??= false;
        o.bTranspose ??= false;
        const a = o.aTranspose ? [...shape].reverse() : shape;
        const b = o.bTranspose ? [...p.b.shape].reverse() : p.b.shape;
        if (a[1] !== b[0]) {
          fail(`The columns of a, ${a[1]}, are not the rows of b, ${b[0]}.`);
        }
        const to = [a[0]!, b[1]!];
        if (p.c) onto(p.c.shape, to);
        return like(to);
      }
      case 'gru':
      case 'lstm':
      case 'gruCell':
      case 'lstmCell':
        return recurrent(name, p, o).flatMap((to) => like(to));
      case 'instanceNormalization': {
        o.layout ??= 'nchw';
        numbers(o, type, { epsilon: 1e-5 });
        const channels = [shape[o.layout === 'nchw' ? 1 : 3]!];
        needShape(p.scale, channels, 'scale');
        needShape(p.bias, channels, 'bias');
        return like(shape);
      }
      case 'layerNormalization': {
        o.axes ??= range(1, rank);
        needAxes(o.axes, rank);
        numbers(o, type, { epsilon: 1e-5 });
        const to = o.axes.map((axis: number) => shape[axis]!);
        needShape(p.scale, to, 'scale');
        needShape(p.bias, to, 'bias');
        return like(shape);
      }
      case 'matmul': {
        const a = shape;
        const b: number[] = p.b.shape;
        const inner = b[b.length - 2];
        if (a[rank - 1] !== inner) {
          fail(
            `The columns of a, ${a[rank - 1]}, are not the rows of b, ${inner}.`,
          );
        }
        return like([
          ...both(a.slice(0, -2), b.slice(0, -2)),
          a[rank - 2]!,
          b[b.length - 1]!,
        ]);
      }
      case 'pad': {
        const before: number[] = o.beginningPadding;
        const after: number[] = o.endingPadding;
        o.mode ??= 'constant';
        numbers(o, type, { value: 0 });
        if (before.length !== rank || after.length !== rank) {
          fail(`The padding has to have ${rank} items at either end.`);
        }
        return like(
          shape.map((size, i) => {
            if (
              o.mode === 'reflection' &&
              (before[i]! >= size || after[i]! >= size)
            ) {
              fail(`A dimension of ${size} reflects no more than ${size - 1}.`);
            }
            return size + before[i]! + after[i]!;
          }),
        );
      }
      case 'averagePool2d':
      case 'l2Pool2d':
      case 'maxPool2d':
        return like(pooled(p.input, o, most));
      case 'prelu':
        return like(both(p.slope.shape, shape));
      case 'resample2d': {
        o.mode ??= 'nearest-neighbor';
        const scales = pair(o, 'scales', [1, 1]);
        if (scales.some((s) => !(s > 0))) fail('scales has an item under 0.');
        if (o.sizes) {
          pair(o, 'sizes', [0, 0]);
          noZero(o.sizes, 'sizes');
        }
        needAxes(pair(o, 'axes', [2, 3]), rank);
        const to = [...shape];
        o.axes.forEach((axis: number, i: number) => {
          to[axis] = o.sizes
            ? o.sizes[i]
            : Math.floor(shape[axis]! * scales[i]!);
        });
        return like(to);
      }
      case 'reshape':
        if (
          !o.newShape.every(valid) ||
          countOf(o.newShape) !== countOf(shape)
        ) {
          fail(`${said(shape)} is not reshaped to ${said(o.newShape)}.`);
        }
        return like(o.newShape);
      case 'reverse':
        o.axes ??= range(0, rank);
        needAxes(o.axes, rank);
        return like(shape);
      case 'slice': {
        const { starts, sizes } = o;
        o.strides ??= shape.map(() => 1);
        if (starts.length !== rank || sizes.length !== rank) {
          fail(`starts and sizes have to have ${rank} items.`);
        }
        if (o.strides.length !== rank) {
          fail(`strides has to have ${rank} items.`);
        }
        noZero(sizes, 'sizes');
        noZero(o.strides, 'strides');
        within('strides', o.strides, sizes);
        return like(
          shape.map((size, i) => {
            if (starts[i] + sizes[i] > size) {
              fail(`${starts[i]} and ${sizes[i]} go past the end of ${size}.`);
            }
            return Math.ceil(sizes[i] / o.strides[i]);
          }),
        );
      }
      case 'softmax':
        needAxis(o.axis, rank);
        return like(shape);
      case 'split': {
        o.axis ??= 0;
        needAxis(o.axis, rank);
        const size = shape[o.axis]!;
        let parts: number[];
        if (typeof o.splits === 'number') {
          const count = o.splits;
          if (count < 1 || count > 8192 || size % count) {
            fail(`${size} is not split in ${count}.`);
          }
          parts = range(0, count).map(() => size / count);
        } else {
          parts = o.splits;
          noZero(parts, 'splits');
          if (parts.length < 1 || parts.length > 8192) {
            fail(`${parts.length} outputs are not supported.`);
          }
          if (parts.reduce((sum, n) => sum + n, 0) !== size) {
            fail(`${said(parts)} do not add up to ${size}.`);
          }
        }
        o.splits = parts;
        return parts.flatMap((part) =>
          like(shape.map((n, i) => (i === o.axis ? part : n))),
        );
      }
      case 'tile':
        if (o.repetitions.length !== rank) {
          fail(`repetitions has to have ${rank} items.`);
        }
        noZero(o.repetitions, 'repetitions');
        return like(shape.map((size, i) => size * o.repetitions[i]));
      case 'transpose':
        o.permutation ??= range(0, rank).reverse();
        if (o.permutation.length !== rank) {
          fail(`permutation has to have ${rank} items.`);
        }
        needAxes(o.permutation, rank);
        return like(o.permutation.map((axis: number) => shape[axis]!));
      case 'triangular':
        o.upper ??= true;
        o.diagonal ??= 0;
        return like(shape);
      case 'where':
        return like(
          both(shape, both(p.trueValue.shape, p.falseValue.shape)),
          p.trueValue.dataType,
        );
    }
    return fail(`'${name}' is no operation.`);
  };

  /** The spatial dimensions of a filter, and what it takes and gives. */
  const FILTERS: Record<string, string> = {
    conv2d: 'oihw',
    convTranspose2d: 'iohw',
  };
  function convolved(name: string, p: Any, o: Any, most: number): number[] {
    const [t, b, l, r] = pair(o, 'padding', [0, 0, 0, 0]) as [
      number,
      number,
      number,
      number,
    ];
    const strides = pair(o, 'strides', [1, 1]);
    const dilations = pair(o, 'dilations', [1, 1]);
    noZero(strides, 'strides');
    noZero(dilations, 'dilations');
    o.groups ??= 1;
    if (o.groups === 0) fail('groups is 0.');
    o.inputLayout ??= 'nchw';
    o.filterLayout ??= FILTERS[name];
    const [batches, channels, height, width] = read(
      p.input.shape,
      o.inputLayout,
    ) as [number, number, number, number];
    const of = (letter: string): number =>
      p.filter.shape[o.filterLayout.indexOf(letter)];
    const spans = [of('h'), of('w')] as [number, number];
    const sizes = [height, width];
    const pads = [
      [t, b],
      [l, r],
    ] as [number, number][];
    let out: number;
    let to: number[];
    if (name === 'conv2d') {
      out = of('o');
      if (channels % o.groups) {
        fail(`${channels} channels are not divided by ${o.groups} groups.`);
      }
      if (channels / o.groups !== of('i')) {
        fail(
          `The filter takes ${of('i')} channels of the ${channels / o.groups} there are.`,
        );
      }
      if (out % o.groups) {
        fail(`${out} channels are not divided by ${o.groups} groups.`);
      }
      const padded = sizes.map((size, i) => size + pads[i]![0] + pads[i]![1]);
      roomy(batches * channels * SIZES[p.input.dataType]!, padded, most);
      within('strides', strides, padded);
      within('dilations', dilations, padded);
      to = sizes.map((size, i) =>
        Math.floor(
          slid(size, spans[i]!, ...pads[i]!, strides[i]!, dilations[i]!),
        ),
      );
    } else {
      const more = pair(o, 'outputPadding', [0, 0]);
      if (!o.outputSizes && more.some((n, i) => n >= strides[i]!)) {
        fail('outputPadding is not smaller than the strides.');
      }
      if (channels !== of('i')) {
        fail(
          `The filter takes ${of('i')} channels of the ${channels} there are.`,
        );
      }
      out = product(o.groups, of('o'), 'A number of groups');
      const least = sizes.map(
        (size, i) =>
          (size - 1) * strides[i]! +
          (spans[i]! - 1) * dilations[i]! +
          1 -
          pads[i]![0] -
          pads[i]![1],
      );
      if (o.outputSizes) {
        to = pair(o, 'outputSizes', [0, 0]);
        if (to.some((n, i) => n < least[i]! || n >= least[i]! + strides[i]!)) {
          fail(`The output sizes ${said(to)} are not to be had.`);
        }
      } else to = least.map((n, i) => n + more[i]!);
      within('strides', strides, to);
      within('dilations', dilations, to);
    }
    needShape(p.bias, [out], 'bias');
    return written([batches, out, ...to], o.inputLayout);
  }

  function pooled({ shape, dataType }: D, o: Any, most: number): number[] {
    o.layout ??= 'nchw';
    o.outputShapeRounding ??= 'floor';
    const [batches, channels, ...sizes] = read([...shape], o.layout) as [
      number,
      number,
      number,
      number,
    ];
    const window = (o.windowDimensions ??= [...sizes]);
    pair(o, 'windowDimensions', sizes);
    noZero(window, 'windowDimensions');
    const [t, b, l, r] = pair(o, 'padding', [0, 0, 0, 0]) as [
      number,
      number,
      number,
      number,
    ];
    const strides = pair(o, 'strides', [1, 1]);
    const dilations = pair(o, 'dilations', [1, 1]);
    noZero(strides, 'strides');
    noZero(dilations, 'dilations');
    if (!valid(window[0] * window[1])) fail('The window is too large.');
    const padded = [sizes[0]! + t + b, sizes[1]! + l + r];
    roomy(batches * channels * SIZES[dataType]!, padded, most);
    within('strides', strides, padded);
    within('dilations', dilations, sizes);
    // no window lies in the padding alone, at either end
    const begins = [t, l];
    [b, r].forEach((end, i) => {
      const spans = (window[i]! - 1) * dilations[i]! + 1;
      if (begins[i]! >= spans || end >= spans) {
        fail('The padding is no smaller than the window.');
      }
    });
    const slides = [
      slid(sizes[0]!, window[0], t, b, strides[0]!, dilations[0]!),
      slid(sizes[1]!, window[1], l, r, strides[1]!, dilations[1]!),
    ];
    let to = slides.map(
      o.outputShapeRounding === 'ceil' ? Math.ceil : Math.floor,
    );
    if (o.outputSizes) {
      pair(o, 'outputSizes', to);
      if (
        !same(o.outputSizes, slides.map(Math.floor)) &&
        !same(o.outputSizes, slides.map(Math.ceil))
      ) {
        fail(`The output sizes ${said(o.outputSizes)} are not to be had.`);
      }
      to = o.outputSizes;
    }
    to.forEach((n, i) => {
      if ((n - 1) * strides[i]! >= sizes[i]! + begins[i]!) {
        fail('The last window is in the padding alone.');
      }
    });
    return written([batches, channels, ...to], o.layout);
  }

  /** The recurrent networks and their cells, which differ in their gates and
   *  in whether they run over steps and directions. */
  function recurrent(name: string, p: Any, o: Any): number[][] {
    const lstm = name.startsWith('lstm');
    const cell = name.endsWith('Cell');
    const gates = lstm ? 4 : 3;
    const hidden: number = o.hiddenSize;
    if (hidden === 0) fail('hiddenSize is 0.');
    // the two biases are one tensor on some platforms
    product(hidden, gates * 2, 'A hiddenSize');
    o.layout ??= lstm ? 'iofg' : 'zrn';
    if (!lstm) o.resetAfter ??= true;
    activations(o, lstm ? ['sigmoid', 'tanh', 'tanh'] : ['sigmoid', 'tanh']);
    let ways: number[] = [];
    if (!cell) {
      o.direction ??= 'forward';
      o.returnSequence ??= false;
      ways = [o.direction === 'both' ? 2 : 1];
      if (o.steps === 0 || p.input.shape[0] !== o.steps) {
        fail(`The input has ${p.input.shape[0]} steps, not ${o.steps}.`);
      }
    }
    const [batch, size] = p.input.shape.slice(-2) as [number, number];
    const all = gates * hidden;
    needShape(p.weight, [...ways, all, size], 'weight');
    needShape(p.recurrentWeight, [...ways, all, hidden], 'recurrentWeight');
    needShape(p.bias, [...ways, all], 'bias');
    needShape(p.recurrentBias, [...ways, all], 'recurrentBias');
    needShape(p.peepholeWeight, [...ways, 3 * hidden], 'peepholeWeight');
    const state = [...ways, batch, hidden];
    for (const of of [
      'initialHiddenState',
      'initialCellState',
      'hiddenState',
      'cellState',
    ]) {
      needShape(p[of], state, of);
    }
    const out = lstm ? [state, state] : [state];
    if (cell) return out;
    const steps = [o.steps, ...state];
    // some platforms make all of the steps whether they are asked for or not
    if (!valid(countOf(steps))) fail('The output has too many elements.');
    return o.returnSequence ? [...out, steps] : out;
  }

  const checkOptions = (name: string, options: Any): WebNNOptions => {
    rowsOf(name);
    if (options === null || typeof options !== 'object') {
      fail('The options are no object.');
    }
    const { arguments: taken, options: optional } = SIGNATURES[name]!;
    const known = [...taken, ...optional].filter(
      (one) => !one.type.startsWith('operand'),
    );
    const out: WebNNOptions = {};
    for (const key of Object.keys(options)) {
      if (!known.some((one) => one.name === key)) {
        fail(`'${name}' has no option ${key}.`);
      }
    }
    const whole = (n: unknown): boolean =>
      Number.isInteger(n) && (n as number) >= 0 && (n as number) < 2 ** 32;
    const list = (value: unknown, each: (n: unknown) => boolean): boolean =>
      Array.isArray(value) && value.length <= 8192 && value.every(each);
    for (const { name: key, type } of known) {
      const value = options[key];
      if (value === undefined) {
        if (taken.some((one) => one.name === key)) fail(`${key} is missing.`);
        continue;
      }
      let good: boolean;
      switch (type) {
        case 'u32':
        case 'wrap32':
          good = whole(value);
          break;
        case 'i32':
          good = Number.isInteger(value) && Math.abs(value) <= 2 ** 31;
          break;
        case 'u32s':
        case 'wrap32s':
          good = list(value, whole);
          break;
        case 'splits':
          good = whole(value) || list(value, whole);
          break;
        case 'floats':
          good = list(value, Number.isFinite);
          break;
        case 'boolean':
          good = typeof value === 'boolean';
          break;
        case 'double':
        case 'number':
          // throws where it is none
          good = ['number', 'bigint'].includes(typeof numberOf(value));
          break;
        case 'activations':
          good = list(value, (one) =>
            enums.activation!.includes(one as string),
          );
          break;
        default:
          good = enums[type]!.includes(value);
      }
      if (!good) fail(`The option ${key} is not of its type.`);
      out[key] = Array.isArray(value) ? [...value] : value;
    }
    return out;
  };

  const infer: WebNNOperations['infer'] = (name, operands, options, limit) => {
    const rows = rowsOf(name);
    const allowed = limit[name] as Record<string, WebNNTensorLimits>;
    for (const row of rows) {
      if (row.output) continue;
      const given = operands[row.name];
      if (!given) {
        if (!row.optional) fail(`${row.name} is missing.`);
        continue;
      }
      const list = Array.isArray(given) ? given : [given];
      if (Array.isArray(given) && (list.length < 1 || list.length > 8192)) {
        fail(`${list.length} inputs are not supported.`);
      }
      for (const d of list) {
        checkLimits(d, allowed[row.name]!, `The operand ${row.name}`);
      }
      // an operand that has another's data type
      const like =
        row.types === '=' ? rows[0]!.name : TYPES[row.types] ? '' : row.types;
      const first = like && operands[like];
      if (first && !Array.isArray(first)) {
        for (const d of list) {
          if (d.dataType !== first.dataType) {
            fail(
              `The data type of ${row.name}, ${d.dataType}, is not that of ${like}, ${first.dataType}.`,
            );
          }
        }
      }
    }
    const o: Any = { ...options };
    const outputs = shapesOf(name, operands, o, limit.maxTensorByteLength);
    const outRows = rows.filter((row) => row.output);
    outputs.forEach((d, i) => {
      const row = outRows[Math.min(i, outRows.length - 1)]!;
      checkLimits(d, allowed[row.name]!, 'The output');
      checkShape(d, limit, 'The output');
    });
    return { outputs, options: o };
  };

  return {
    names,
    dataTypes,
    signatureOf: (name) => {
      rowsOf(name);
      return SIGNATURES[name]!;
    },
    enums,
    limits,
    byteLength,
    checkDescriptor,
    cast,
    numberOf,
    bytesOf,
    checkOptions,
    infer,
  };
}
