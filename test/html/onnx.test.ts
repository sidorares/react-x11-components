// WebNN over ONNX Runtime: the model a graph is written as
// (src/html/onnx-model.ts), and what `onnxWebNN()` (src/html/onnx.ts) works
// out. The second half runs where `onnxruntime-node` is installed, which it is
// not in CI: it is 307 MB, an optional peer and no devDependency.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { onnxWebNN } from '../../src/html/index.js';
import type { HtmlWebNNGraphDescription } from '../../src/html/index.js';
import { onnxModel } from '../../src/html/onnx-model.js';
import { operations } from '../../src/html/scripts/ml.js';

const RULES = operations();
const engine = await onnxWebNN();
const withOnnx = engine ? test : test.skip;
const LIMITS = RULES.limits({
  dataTypes: RULES.dataTypes,
  maxRank: 8,
  maxTensorByteLength: 2 ** 28,
});

type Tensor = [dataType: string, shape: number[], values: number[] | bigint[]];

/** A graph of one operator over inputs, or over constants of theirs. */
function graphOf(
  name: string,
  tensors: Record<string, Tensor>,
  options: Record<string, unknown> = {},
  constant: string[] = [],
): HtmlWebNNGraphDescription {
  const names = Object.keys(tensors);
  const operands: HtmlWebNNGraphDescription['operands'] = names.map((key) => {
    const [dataType, shape] = tensors[key]!;
    return {
      dataType,
      shape,
      ...(constant.includes(key) && { data: bytes(tensors[key]!) }),
    };
  });
  const made = RULES.infer(
    name,
    Object.fromEntries(names.map((key, i) => [key, operands[i]!])),
    options,
    LIMITS,
  );
  const outputs = made.outputs.map((one) => operands.push(one) - 1);
  return {
    operands,
    operators: [
      {
        name,
        label: '',
        operands: Object.fromEntries(names.map((key, i) => [key, i])),
        options: made.options,
        outputs,
      },
    ],
    inputs: names.flatMap((key, i) => (constant.includes(key) ? [] : [i])),
    outputs,
  };
}

const bytes = ([dataType, , values]: Tensor): Uint8Array => {
  const parts = [...values].map((x) =>
    RULES.bytesOf(RULES.cast(x, dataType), dataType),
  );
  return new Uint8Array(Buffer.concat(parts));
};

const READ = {
  float32: Float32Array,
  int32: Int32Array,
  uint8: Uint8Array,
  int8: Int8Array,
  int64: BigInt64Array,
  uint64: BigUint64Array,
};

/** What an operator comes to, over ONNX Runtime. */
async function ran(
  name: string,
  tensors: Record<string, Tensor>,
  options: Record<string, unknown> = {},
  constant: string[] = [],
): Promise<string> {
  const graph = graphOf(name, tensors, options, constant);
  const context = await engine!.createContext({
    powerPreference: 'default',
    accelerated: false,
  });
  const built = await context.build(graph);
  const said = await built.compute(
    Object.keys(tensors)
      .filter((key) => !constant.includes(key))
      .map((key) => bytes(tensors[key]!)),
  );
  built.destroy();
  context.destroy();
  return said
    .map((one, i) => {
      const type = graph.operands[graph.outputs[i]!]!.dataType;
      const Class = READ[type as 'int32'] ?? Uint16Array;
      return [...new Class(one.slice().buffer)].join(',');
    })
    .join(' ');
}

/** The fields of a protobuf message: enough to read a model back. */
function fields(message: Uint8Array): [number, bigint | Uint8Array][] {
  const out: [number, bigint | Uint8Array][] = [];
  let at = 0;
  const varint = (): bigint => {
    let value = 0n;
    for (let shift = 0n; ; shift += 7n) {
      const byte = message[at++]!;
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) return value;
    }
  };
  while (at < message.length) {
    const key = Number(varint());
    const wire = key & 7;
    if (wire === 0) out.push([key >> 3, varint()]);
    else {
      const size = wire === 2 ? Number(varint()) : 4;
      assert.ok(wire === 2 || wire === 5, `wire type ${wire}`);
      out.push([key >> 3, message.subarray(at, (at += size))]);
    }
  }
  assert.equal(at, message.length);
  return out;
}
const texts = (message: Uint8Array, field: number): string[] =>
  fields(message)
    .filter(([n]) => n === field)
    .map(([, value]) => Buffer.from(value as Uint8Array).toString());
const parts = (message: Uint8Array, field: number): Uint8Array[] =>
  fields(message)
    .filter(([n]) => n === field)
    .map(([, value]) => value as Uint8Array);

/** A model's operators, in order. */
const opsOf = (graph: HtmlWebNNGraphDescription): string[] => {
  const [body] = parts(onnxModel(graph).model, 7);
  return parts(body!, 1).flatMap((node) => texts(node, 4));
};

test('a graph is written as an ONNX model', () => {
  const graph = graphOf(
    'conv2d',
    {
      input: ['float32', [1, 1, 3, 3], Array(9).fill(1)],
      filter: ['float32', [1, 1, 2, 2], [1, 2, 3, 4]],
    },
    { padding: [1, 0, 0, 1] },
    ['filter'],
  );
  const model = onnxModel(graph);
  const top = fields(model.model);
  assert.equal(top.find(([n]) => n === 1)![1], 10n, 'the IR version');
  const opset = parts(model.model, 8)[0]!;
  assert.equal(fields(opset).find(([n]) => n === 2)![1], 21n);
  const body = parts(model.model, 7)[0]!;
  const conv = parts(body, 1).find((node) => texts(node, 4)[0] === 'Conv')!;
  const pads = parts(conv, 5).find((one) => texts(one, 1)[0] === 'pads')!;
  assert.deepEqual(
    fields(pads)
      .filter(([n]) => n === 8)
      .map(([, value]) => Number(value)),
    // WebNN's are both ends of the height and then of the width, ONNX's both
    // starts and then both ends
    [1, 0, 0, 1],
  );
  // the constant is in the model, its bytes as they came
  const data = parts(body, 5).flatMap((one) => parts(one, 9));
  assert.ok(
    data.some((one) =>
      Buffer.from(one).equals(bytes(['float32', [4], [1, 2, 3, 4]])),
    ),
  );
  assert.deepEqual(
    [model.inputs.map((one) => one.shape), model.outputs.length],
    [[[1, 1, 3, 3]], 1],
  );
  // what goes in and comes out are the graph's own, by name
  const said = (field: number): string[] =>
    parts(body, field).flatMap((one) => texts(one, 1));
  assert.deepEqual(said(11), [model.inputs[0]!.name]);
  assert.deepEqual(said(12), [model.outputs[0]!.name]);
});

test('a division of integers is guarded, and one by what is no 0 is not', () => {
  // the processor's own: divided by 0, or the least integer by -1, it ends the
  // process
  const guarded = (type: string, b: number[], constant: string[]): boolean =>
    opsOf(
      graphOf(
        'div',
        { a: [type, [2], [6, 6]], b: [type, [2], b] },
        {},
        constant,
      ),
    ).includes('Equal');
  // `int32` is divided in 64 bits, where only a 0 is left to look for
  assert.ok(guarded('int32', [1, 2], []), 'where nothing is known');
  assert.ok(guarded('int32', [1, 0], ['b']));
  assert.ok(!guarded('int32', [1, -1], ['b']));
  assert.ok(guarded('int64', [1, -1], ['b']));
  assert.ok(!guarded('int64', [1, 2], ['b']));
  // a float's has no such thing
  assert.deepEqual(
    opsOf(
      graphOf('div', {
        a: ['float32', [1], [1]],
        b: ['float32', [1], [0]],
      }),
    ),
    ['Div'],
  );
});

test('every operation of the specification is written', () => {
  // the ones that take one tensor and no more, whatever they are
  for (const name of RULES.names) {
    const { arguments: taken } = RULES.signatureOf(name);
    if (taken.length !== 1 || taken[0]!.type !== 'operand') continue;
    const type = /^(logical|isNaN|isInf)/.test(name)
      ? name === 'logicalNot'
        ? 'uint8'
        : 'float32'
      : 'float32';
    const shape = /Pool2d|resample2d|Normalization/.test(name)
      ? [1, 1, 2, 2]
      : [2, 2];
    const count = shape.reduce((a, b) => a * b);
    const key = taken[0]!.name;
    const graph = graphOf(name, { [key]: [type, shape, Array(count).fill(1)] });
    assert.ok(opsOf(graph).length, name);
  }
});

// --- over ONNX Runtime -------------------------------------------------------

withOnnx('what a graph comes to', async () => {
  const f = (shape: number[], values: number[]): Tensor => [
    'float32',
    shape,
    values,
  ];
  assert.equal(
    await ran(
      'conv2d',
      {
        input: f([1, 1, 3, 3], [1, 2, 3, 4, 5, 6, 7, 8, 9]),
        filter: f([1, 1, 2, 2], [1, 0, 0, 1]),
      },
      { strides: [1, 1] },
      ['filter'],
    ),
    '6,8,12,14',
  );
  assert.equal(
    await ran('softmax', { input: f([1, 2], [0, 0]) }, { axis: 1 }),
    '0.5,0.5',
  );
  assert.equal(
    await ran('add', {
      a: ['float16', [2], [1, 2]],
      b: ['float16', [2], [0.5, 1]],
    }),
    '15872,16896',
    'float16 is read and written as its bits',
  );
  assert.equal(
    await ran('argMax', { input: f([2, 2], [1, 9, 8, 3]) }, { axis: 1 }),
    '1,0',
  );
});

withOnnx(
  'what would end the process, or is out of bounds, does neither',
  async () => {
    const i = (values: number[]): Tensor => ['int32', [values.length], values];
    const least = -(2 ** 31);
    // the last is what says that it went on: what the others come to is nobody's
    // to say
    assert.match(
      await ran('div', { a: i([6, 7, least, 9]), b: i([2, 0, -1, 3]) }),
      /^3,-?\d+,-?\d+,3$/,
    );
    // an index is held to its dimension
    assert.equal(
      await ran(
        'gather',
        { input: i([10, 20, 30]), indices: i([1, 7, -1, -9]) },
        { axis: 0 },
      ),
      '20,30,30,10',
    );
    assert.equal(
      await ran(
        'scatterElements',
        { input: i([0, 0]), indices: i([5]), updates: i([4]) },
        { axis: 0 },
      ),
      '0,4',
    );
  },
);

withOnnx('the largest integers keep their order', async () => {
  const u = (values: bigint[]): Tensor => ['uint64', [values.length], values];
  const most = 2n ** 64n - 1n;
  assert.equal(
    await ran('max', { a: u([most, 1n]), b: u([5n, 2n]) }),
    `${most},2`,
  );
  assert.equal(await ran('reduceMin', { input: u([most, 3n]) }), '3');
  assert.equal(
    await ran('clamp', { input: u([most, 0n]) }, { minValue: 7 }),
    `${most},7`,
  );
});

withOnnx(
  'a pool’s window past its padding is of what elements there are',
  async () => {
    const input: Tensor = ['float32', [1, 1, 1, 5], [1, 2, 3, 4, 5]];
    const options = {
      windowDimensions: [1, 3],
      padding: [0, 0, 1, 1],
      strides: [1, 3],
      outputShapeRounding: 'ceil',
    };
    // the last window is over padding alone
    assert.equal(await ran('maxPool2d', { input }, options), '2,5,0');
    assert.equal(await ran('averagePool2d', { input }, options), '1.5,4,0');
  },
);

withOnnx(
  'a graph the library refuses is an error, and the next one runs',
  async () => {
    const context = await engine!.createContext({
      powerPreference: 'default',
      accelerated: false,
    });
    const graph = graphOf('relu', { input: ['float32', [1], [1]] });
    const wrong = structuredClone(graph);
    wrong.operators[0]!.name = 'nothing';
    await assert.rejects(context.build(wrong));
    const built = await context.build(graph);
    const [out] = await built.compute([bytes(['float32', [1], [-1]])]);
    assert.deepEqual([...out!], [0, 0, 0, 0]);
    context.destroy();
  },
);

withOnnx(
  'the thread holds no process that is done',
  { timeout: 60_000 },
  () => {
    const code = `
    import('./src/html/onnx.ts').then(async ({ onnxWebNN }) => {
      const engine = await onnxWebNN();
      await engine.createContext({ powerPreference: 'default', accelerated: false });
      console.log('up');
    });`;
    const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', code], {
      cwd: new URL('../..', import.meta.url),
      encoding: 'utf8',
      timeout: 50_000,
    });
    // a context still open, and nothing asked of it
    assert.deepEqual(
      [child.status, child.stdout.trim()],
      [0, 'up'],
      child.stderr,
    );
  },
);
