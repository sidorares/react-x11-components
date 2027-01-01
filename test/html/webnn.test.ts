// `<Html scripts>`'s WebNN: the rules of its operations
// (src/html/scripts/webnn-ops.ts), a page's `navigator.ml` (webnn.ts) and the
// host's half of it (ml.ts), over a fake engine (`test/fake-webnn.ts`).
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlScripts } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { PageML, checkGraph, operations } from '../../src/html/scripts/ml.js';
import type { WebNNDescriptor } from '../../src/html/scripts/webnn-ops.js';
import { fakeWebNN } from '../fake-webnn.js';
import { FONTS, findById, h } from './harness.js';

afterEach(cleanup);

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

// --- the rules --------------------------------------------------------------

const RULES = operations();
const ALL = RULES.limits({
  dataTypes: RULES.dataTypes,
  maxRank: 8,
  maxTensorByteLength: 2 ** 28,
});
const of = (shape: number[], dataType = 'float32'): WebNNDescriptor => ({
  dataType,
  shape,
});
/** The shapes an operation answers, or what it says is wrong. */
const shapes = (
  name: string,
  operands: Record<string, WebNNDescriptor | WebNNDescriptor[]>,
  options: Record<string, unknown> = {},
): string => {
  try {
    return RULES.infer(name, operands, options, ALL)
      .outputs.map((one) => `${one.dataType}[${one.shape}]`)
      .join(' ');
  } catch (error) {
    assert.ok(error instanceof TypeError, String(error));
    return 'refused';
  }
};

nodeTest('what comes of each operation is the specification’s', () => {
  const image = of([1, 3, 7, 7]);
  const rows: [string, string][] = [
    [shapes('add', { a: of([5, 1]), b: of([6]) }), 'float32[5,6]'],
    [shapes('add', { a: of([5, 2]), b: of([6]) }), 'refused'],
    [shapes('add', { a: of([1]), b: of([1], 'int32') }), 'refused'],
    [shapes('equal', { a: of([2]), b: of([]) }), 'uint8[2]'],
    [shapes('argMax', { input: of([2, 3, 4]) }, { axis: 1 }), 'int32[2,4]'],
    [
      shapes(
        'argMax',
        { input: of([2, 3]) },
        { axis: 1, keepDimensions: true, outputDataType: 'int64' },
      ),
      'int64[2,1]',
    ],
    [shapes('argMax', { input: of([2]) }, { axis: 1 }), 'refused'],
    [
      shapes(
        'conv2d',
        { input: image, filter: of([4, 3, 3, 3]) },
        { strides: [2, 2], padding: [1, 1, 1, 1] },
      ),
      'float32[1,4,4,4]',
    ],
    [
      shapes(
        'conv2d',
        { input: of([1, 7, 7, 4]), filter: of([1, 3, 3, 4]) },
        { inputLayout: 'nhwc', filterLayout: 'ihwo', groups: 4 },
      ),
      'float32[1,5,5,4]',
    ],
    [shapes('conv2d', { input: image, filter: of([4, 2, 3, 3]) }), 'refused'],
    // a step past the padded input, and a padding an engine would have to make
    ...[
      { strides: [8, 1] },
      { dilations: [1, 8] },
      { padding: [2 ** 30, 0, 0, 0] },
    ].map((options): [string, string] => [
      shapes('conv2d', { input: image, filter: of([4, 3, 1, 1]) }, options),
      'refused',
    ]),
    [
      shapes(
        'slice',
        { input: of([3]) },
        { starts: [0], sizes: [2], strides: [3] },
      ),
      'refused',
    ],
    [
      shapes(
        'convTranspose2d',
        { input: of([1, 1, 3, 3]), filter: of([1, 2, 3, 3]) },
        { strides: [3, 2], outputSizes: [10, 8] },
      ),
      'float32[1,2,10,8]',
    ],
    [
      shapes(
        'averagePool2d',
        { input: image },
        {
          windowDimensions: [4, 4],
          padding: [1, 1, 1, 1],
          strides: [2, 2],
          outputShapeRounding: 'ceil',
        },
      ),
      'float32[1,3,4,4]',
    ],
    // no window in the padding alone, nor one apart further than the input
    ...[
      { windowDimensions: [3, 3], padding: [3, 0, 0, 0] },
      { windowDimensions: [3, 3], padding: [0, 0, 0, 3] },
      { windowDimensions: [1, 1], dilations: [8, 1], padding: [0, 0, 0, 0] },
      {
        windowDimensions: [2, 2],
        padding: [0, 1, 0, 0],
        strides: [8, 8],
        outputSizes: [2, 1],
      },
    ].map((options): [string, string] => [
      shapes('maxPool2d', { input: image }, options),
      'refused',
    ]),
    [
      shapes(
        'maxPool2d',
        { input: image },
        { windowDimensions: [3, 3], padding: [2, 2, 2, 2] },
      ),
      'float32[1,3,9,9]',
    ],
    [
      shapes('gather', {
        input: of([4, 3]),
        indices: of([2, 5], 'int32'),
      }),
      'float32[2,5,3]',
    ],
    [
      shapes('gatherND', {
        input: of([2, 3, 4]),
        indices: of([7, 2], 'int64'),
      }),
      'float32[7,4]',
    ],
    [
      shapes('gatherND', { input: of([2]), indices: of([7, 2], 'int64') }),
      'refused',
    ],
    [
      shapes(
        'lstm',
        {
          input: of([2, 3, 4]),
          weight: of([2, 20, 4]),
          recurrentWeight: of([2, 20, 5]),
        },
        { steps: 2, hiddenSize: 5, direction: 'both', returnSequence: true },
      ),
      'float32[2,3,5] float32[2,3,5] float32[2,2,3,5]',
    ],
    [
      shapes('matmul', { a: of([5, 1, 2, 3]), b: of([4, 3, 7]) }),
      'float32[5,4,2,7]',
    ],
    [
      shapes(
        'pad',
        { input: of([2, 3]) },
        {
          beginningPadding: [0, 3],
          endingPadding: [0, 0],
          mode: 'reflection',
        },
      ),
      'refused',
    ],
    [
      shapes(
        'slice',
        { input: of([5]) },
        { starts: [1], sizes: [4], strides: [3] },
      ),
      'float32[2]',
    ],
    [
      shapes('slice', { input: of([5]) }, { starts: [2], sizes: [4] }),
      'refused',
    ],
    [
      shapes('split', { input: of([6]) }, { splits: [1, 2, 3] }),
      'float32[1] float32[2] float32[3]',
    ],
    [shapes('split', { input: of([6]) }, { splits: 4 }), 'refused'],
    [
      shapes('resample2d', { input: of([1, 1, 2, 3]) }, { scales: [2, 1.5] }),
      'float32[1,1,4,4]',
    ],
    [shapes('transpose', { input: of([1, 2, 3]) }), 'float32[3,2,1]'],
    [
      shapes(
        'expand',
        { input: of([2 ** 16, 1]) },
        { newShape: [2 ** 16, 2 ** 16] },
      ),
      'refused',
    ],
    [
      shapes('concat', { inputs: [of([1, 2]), of([1, 5])] }, { axis: 1 }),
      'float32[1,7]',
    ],
  ];
  rows.forEach(([was, wanted], i) => assert.equal(was, wanted, `row ${i}`));
});

nodeTest('a number is cast to a data type, and written as it', () => {
  const bits = (x: number, dataType: string): number => {
    const bytes = RULES.bytesOf(RULES.cast(x, dataType), dataType);
    return bytes[0]! + (bytes[1] ?? 0) * 256;
  };
  // a half to the even one, a subnormal, past the largest and below zero
  assert.equal(bits(1.00048828125, 'float16'), 0x3c00);
  assert.equal(bits(1.00146484375, 'float16'), 0x3c02);
  assert.equal(bits(1.5 * 2 ** -24, 'float16'), 2);
  assert.equal(bits(1023.5 * 2 ** -24, 'float16'), 0x400);
  assert.equal(bits(65520, 'float16'), 0x7c00);
  assert.equal(bits(65519.9, 'float16'), 0x7bff);
  assert.equal(bits(-0, 'float16'), 0x8000);
  assert.equal(bits(1000, 'float8e4m3'), 0x7e);
  assert.equal(bits(-1, 'float8e4m3'), 0xb8);
  assert.equal(bits(1, 'bfloat16'), 0x3f80);
  assert.equal(RULES.cast(Infinity, 'int64'), '9223372036854775807n');
  assert.equal(RULES.cast(3.9, 'int32'), 3);
  assert.equal(RULES.cast(-3.9, 'int32'), -3);
  assert.equal(RULES.cast(-300, 'int8'), -128);
  assert.equal(RULES.cast(NaN, 'uint8'), 0);
  assert.equal(RULES.numberOf('18446744073709551615n'), 2n ** 64n - 1n);
});

nodeTest(
  'the limits are the specification’s, less what the engine lacks',
  () => {
    const some = RULES.limits({
      dataTypes: ['float32', 'int32', 'uint8'],
      maxRank: 6,
      maxTensorByteLength: 100,
      operations: { pow: { a: ['float32'] } },
    });
    const limitOf = (name: string, operand: string): unknown =>
      (some[name] as Record<string, unknown>)[operand];
    assert.deepEqual(limitOf('pow', 'b'), {
      dataTypes: ['float32'],
      rankRange: { min: 0, max: 6 },
    });
    assert.deepEqual(limitOf('gemm', 'c'), {
      dataTypes: ['float32'],
      rankRange: { min: 0, max: 2 },
    });
    assert.deepEqual(limitOf('where', 'falseValue'), {
      dataTypes: ['float32', 'int32', 'uint8'],
      rankRange: { min: 0, max: 6 },
    });
  },
);

// --- the host's check -------------------------------------------------------

/** `x + 1`, as a realm sends it. */
const message = () => ({
  operands: [of([2]), of([]), of([2])] as (WebNNDescriptor & {
    tensor?: number;
  })[],
  operators: [
    {
      name: 'add',
      label: '',
      operands: { a: 0, b: 1 } as Record<string, number | number[]>,
      options: {} as Record<string, unknown>,
      outputs: [2],
    },
  ],
  inputs: [0],
  outputs: [2],
});
const check = (
  change: (to: ReturnType<typeof message>) => void,
  memory = 2 ** 20,
): string => {
  const sent = message();
  change(sent);
  try {
    checkGraph(sent, ALL, memory, (n) => (n === 1 ? new Uint8Array(4) : null));
    return 'taken';
  } catch (error) {
    assert.ok(error instanceof TypeError, String(error));
    return error.message;
  }
};

nodeTest('a graph a page forged reaches no engine', () => {
  assert.equal(
    check(() => {}),
    'taken',
  );
  // an output that is not what the operator makes, which a native engine
  // would write past the end of
  assert.match(
    check((m) => {
      m.operands[2]!.shape = [1];
    }),
    /not what comes of it/,
  );
  assert.match(
    check((m) => {
      m.operands[2]!.dataType = 'uint8';
    }),
    /not what comes of it/,
  );
  // operands that are not there, are not made yet, or are made twice
  for (const n of [3, -1, 0.5, '0', null, 1e9]) {
    assert.match(
      check((m) => {
        m.operators[0]!.operands.a = n as number;
      }),
      /names no operand/,
    );
  }
  assert.match(
    check((m) => {
      m.operators[0]!.operands.a = 2;
    }),
    /nothing has made/,
  );
  assert.match(
    check((m) => {
      m.operators[0]!.outputs = [0];
    }),
    /made twice/,
  );
  assert.match(
    check((m) => {
      m.outputs = [0];
    }),
    /no operator/,
  );
  // options of no such name or type
  assert.match(
    check((m) => {
      m.operators[0]!.options.axis = 1;
    }),
    /no option axis/,
  );
  for (const axis of [1, -1, 1.5, '0', [0], null, 2 ** 40]) {
    assert.notEqual(
      check((m) => {
        m.operators[0] = {
          name: 'softmax',
          label: '',
          operands: { input: 0 },
          options: { axis },
          outputs: [2],
        };
      }),
      'taken',
      String(axis),
    );
  }
  assert.notEqual(
    check((m) => {
      m.operators[0]!.name = 'constructor';
    }),
    'taken',
  );
  assert.notEqual(
    check((m) => {
      m.operands[1]!.shape = [2];
    }),
    'taken',
    'a constant of fewer bytes than its shape',
  );
});

nodeTest('a graph that takes more than there is to run is refused', () => {
  // three kilobytes at once: the input, and the operator's two sides
  const chain = (m: ReturnType<typeof message>): void => {
    m.operands = [of([256]), of([]), of([256]), of([256]), of([256])];
    m.operators = [2, 3, 4].map((n) => ({
      name: 'relu',
      label: '',
      operands: { input: n === 2 ? 0 : n - 1 },
      options: {},
      outputs: [n],
    }));
    m.outputs = [4];
  };
  assert.equal(check(chain, 3 * 1024 + 4), 'taken');
  assert.match(check(chain, 3 * 1024 + 3), /takes 3076 bytes/);
});

nodeTest(
  'a document’s tensors come out of one budget, and go back',
  async () => {
    const told: unknown[][] = [];
    const engine = fakeWebNN({ maxMemory: 1000 });
    const ml = new PageML({
      engine: () => engine,
      tell: (value) => told.push(value),
      warn: () => {},
    });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    const tensor = (id: number, size: number) =>
      ml.ask(
        id,
        JSON.stringify({
          ask: 'tensor',
          id,
          context: 1,
          descriptor: of([size]),
        }),
        '',
      );
    ml.ask(1, JSON.stringify({ ask: 'context', id: 1 }), '');
    tensor(2, 200);
    tensor(3, 100);
    await settle();
    assert.deepEqual(told[0], [1, true, false]);
    assert.deepEqual(
      told.slice(1).map((one) => [one[0], one[1], one[3]]),
      [
        [2, true, undefined],
        [3, false, 'UnknownError'],
      ],
    );
    assert.equal(ml.used, 800);
    ml.free('tensor', 2);
    await settle();
    assert.equal(ml.used, 0);
    tensor(4, 250);
    await settle();
    assert.deepEqual(told.at(-1), [4, true, null]);
    ml.dispose();
    await settle();
    assert.equal(ml.used, 0);
    assert.deepEqual(engine.destroyed, ['context']);
  },
);

// --- a page's ---------------------------------------------------------------

async function said(
  code: string,
  scripts: HtmlScripts,
  baseUrl = 'https://example.test/page.html',
): Promise<string> {
  await preloadHtmlScripts();
  let handle!: ReturnType<typeof useHtmlHandle>;
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source:
        '<p id="out"></p><script>' +
        'function out(t) { document.getElementById("out").textContent = t; }' +
        `(async function () { ${code} })().catch(function (e) { out("E " + e.name + " " + e.message); });` +
        '</script>',
      partial: false,
      ref: handle.ref,
      baseUrl,
      scripts,
    });
  }
  await renderX11(
    h(Doc),
    FONTS ? { width: 440, height: 300, fonts: FONTS } : { backend: 'mock' },
  );
  const text = (node: { children?: unknown[]; data?: string }): string =>
    typeof node.data === 'string'
      ? node.data
      : (node.children ?? []).map((n) => text(n as never)).join('');
  const deadline = Date.now() + 15000;
  for (;;) {
    await act(() => new Promise((r) => setTimeout(r, 15)));
    const now = text((findById(handle.document, 'out') ?? {}) as never);
    if (now || Date.now() > deadline) return now;
  }
}

/** `(x + 1) * 3`, its input and output a page's own tensors. */
const GRAPH = `
  const context = await navigator.ml.createContext();
  const builder = new MLGraphBuilder(context);
  const x = builder.input('x', { dataType: 'float32', shape: [2] });
  const three = await context.createConstantTensor({ dataType: 'float32', shape: [] }, new Float32Array([3]));
  const y = builder.mul(builder.add(x, builder.constant('float32', 1)), builder.constant(three));
  const graph = await builder.build({ y });
  const [from, to] = await Promise.all([
    context.createTensor({ dataType: 'float32', shape: [2], writable: true }),
    context.createTensor({ dataType: 'float32', shape: [2], readable: true }),
  ]);
  const run = async (...values) => {
    context.writeTensor(from, new Float32Array(values));
    context.dispatch(graph, { x: from }, { y: to });
    return new Float32Array(await context.readTensor(to)).join(',');
  };`;

test('with no engine, or no secure context, there is no navigator.ml', async () => {
  const code = 'out(["ml" in navigator, typeof MLContext].join(" "));';
  assert.equal(await said(code, {}), 'false undefined');
  cleanup();
  assert.equal(
    await said(code, { webnn: fakeWebNN() }, 'http://example.test/'),
    'false undefined',
  );
  cleanup();
  assert.equal(await said(code, { webnn: fakeWebNN() }), 'true function');
});

test('a page builds a graph, runs it, and reads what came of it', async () => {
  const webnn = fakeWebNN();
  assert.equal(
    await said(
      `${GRAPH}
       const first = await run(1, 2);
       // in the order they were asked, whatever is still under way
       const reads = [run(0, 1), run(5, 6)];
       // a view with room to spare
       const into = new Float32Array(3);
       await context.readTensor(to, into);
       out([first, ...await Promise.all(reads), into.join(','),
         navigator.ml === navigator.ml, context.accelerated,
         y instanceof MLOperand, y.dataType, y.shape.join(), Object.isFrozen(y.shape),
         Object.prototype.toString.call(graph)].join(' '));`,
      { webnn },
    ),
    '6,9 3,6 18,21 18,21,0 true false true float32 2 true [object MLGraph]',
  );
  assert.deepEqual(webnn.contexts, [
    { powerPreference: 'default', accelerated: true },
  ]);
  const [graph] = webnn.graphs;
  assert.deepEqual(
    graph!.operators.map((one) => one.name),
    ['add', 'mul'],
  );
});

test('a mistake is told where it is made, with its label, and nothing crosses', async () => {
  const webnn = fakeWebNN();
  assert.equal(
    await said(
      `const context = await navigator.ml.createContext();
       const builder = new MLGraphBuilder(context);
       const other = new MLGraphBuilder(context);
       const f = (shape, dataType = 'float32') => ({ dataType, shape });
       const a = builder.input('a', f([2, 3]));
       const tried = [];
       const no = (fn) => { try { fn(); tried.push('taken'); } catch (e) { tried.push(e.name + (/\\[here\\]/.test(e.message) ? '!' : '')); } };
       no(() => builder.add(a, builder.input('b', f([4])), { label: 'here' }));
       no(() => builder.add(a, other.input('b', f([3]))));
       no(() => builder.input('a', f([1])));
       no(() => builder.input('', f([1])));
       no(() => builder.input('c', f([0])));
       no(() => builder.input('c', f([2 ** 19])));
       no(() => builder.input('c', f([1], 'uint64')));
       no(() => builder.softmax(a, -1));
       no(() => builder.softmax(a, 2, { label: 'here' }));
       no(() => builder.elu(a, { alpha: NaN }));
       no(() => builder.clamp(a, { minValue: 2, maxValue: 1, label: 'here' }));
       no(() => builder.constant(f([2]), new Int32Array(2)));
       no(() => builder.constant(f([2]), new Float32Array(3)));
       no(() => builder.relu({}));
       no(() => new MLOperand());
       no(() => builder.reduceSum(a, { axes: [0, 0] }));
       const twice = builder.add(a, builder.input('a', f([3])));
       tried.push(await builder.build({ twice }).catch((e) => e.name));
       no(() => builder.clamp(a, { minValue: 1n }));
       const late = await other.build({ a }).catch((e) => e.name);
       out([tried.join(' '), late].join(' / '));`,
      { webnn },
    ),
    // a second input of a name is refused only by the graph that has both
    'TypeError! TypeError taken TypeError TypeError TypeError TypeError TypeError TypeError! TypeError TypeError! TypeError TypeError TypeError TypeError TypeError TypeError InvalidStateError / TypeError',
  );
  assert.equal(webnn.graphs.length, 0);
});

test('a context that is destroyed is lost, and rejects what waits', async () => {
  let go!: () => void;
  const waits = new Promise<void>((resolve) => (go = resolve));
  const webnn = fakeWebNN({ before: () => waits });
  assert.equal(
    await said(
      `${GRAPH}
       const read = run(1, 2).catch((e) => e.name);
       context.destroy();
       const lost = await context.lost;
       const after = (fn) => { try { fn(); return 'taken'; } catch (e) { return e.name; } };
       out([await read, typeof lost.message,
         after(() => context.dispatch(graph, {}, {})),
         after(() => context.writeTensor(from, new Float32Array(2))),
         after(() => new MLGraphBuilder(context)),
         await context.createTensor({ dataType: 'float32', shape: [] }).catch((e) => e.name)].join(' '));`,
      { webnn },
    ),
    'InvalidStateError string InvalidStateError InvalidStateError InvalidStateError InvalidStateError',
  );
  go();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(webnn.destroyed, ['graph', 'context']);
});

test('an engine’s refusal is an error of the page’s realm', async () => {
  const seen = `(e) => [e.name, e instanceof DOMException, e.message,
      typeof e.constructor.constructor('return typeof process')(),
      e.constructor.constructor('return typeof process')()].join(' ')`;
  assert.equal(
    await said(
      `const context = await navigator.ml.createContext();
       const builder = new MLGraphBuilder(context);
       const x = builder.input('x', { dataType: 'float32', shape: [] });
       out(await builder.build({ y: builder.erf(x) }).catch(${seen}));`,
      { webnn: fakeWebNN() },
    ),
    'OperationError true no erf here string undefined',
  );
  cleanup();
  assert.equal(
    await said(`out(await navigator.ml.createContext().catch(${seen}));`, {
      webnn: fakeWebNN({ refuse: 'none here' }),
    }),
    'NotSupportedError true none here string undefined',
  );
});

test('a worker’s graph runs on its page’s engine', async () => {
  const webnn = fakeWebNN();
  assert.equal(
    await said(
      `const code = ${JSON.stringify(
        `(async () => { ${GRAPH} postMessage([await run(1, 2), navigator.ml instanceof ML].join(' ')); })().catch((e) => postMessage('E ' + e.message));`,
      )};
       const worker = new Worker(URL.createObjectURL(new Blob([code])));
       worker.onmessage = (e) => out(e.data);
       worker.onerror = (e) => out('E ' + e.message);`,
      { webnn },
    ),
    '6,9 true',
  );
  assert.equal(webnn.graphs.length, 1);
});
