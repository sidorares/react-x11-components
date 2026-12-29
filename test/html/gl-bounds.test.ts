// What a page's WebGL call may have a driver read or write, held to the
// array it handed over (`gl-bounds.ts`, `GpuContext`), over a GL that only
// notes what it was asked: it needs no GPU, so it runs on every machine.
import assert from 'node:assert/strict';
import test from 'node:test';

import { pixelBytes, pixelReach } from '../../src/html/gl-bounds.js';
import { GpuContext } from '../../src/html/webgl.js';
import type { HtmlGLCommand } from '../../src/html/webgl.js';

const [RGBA, RGB, UBYTE, USHORT_565] = [0x1908, 0x1907, 0x1401, 0x8363];
const [TEXTURE_2D, TEXTURE_3D] = [0xde1, 0x806f];
const [ARRAY_BUFFER, ELEMENTS, PACK_BUFFER] = [0x8892, 0x8893, 0x88eb];
const INVALID_OPERATION = 0x502;
const PACK = { alignment: 0xd05, rowLength: 0xd02, skipRows: 0xd03, skipPixels: 0xd04 }; // prettier-ignore
const UNPACK = { alignment: 0xcf5, rowLength: 0xcf2, skipRows: 0xcf3, skipPixels: 0xcf4, imageHeight: 0x806e, skipImages: 0x806d }; // prettier-ignore

/** A GL that keeps its pixel layout and its buffers, as a driver does, and
 *  notes every other call. */
function context() {
  const kept = new Map<number, number>([
    [PACK.alignment, 4],
    [UNPACK.alignment, 4],
  ]);
  const calls: unknown[][] = [];
  let names = 0;
  const gl = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: unknown[]): unknown => {
          const [a, b] = args as number[];
          if (name === 'getIntegerv') return kept.get(a) ?? 0;
          if (name === 'getParameter') return [true, true, true, true];
          // one a driver turns down leaves what there was
          if (name === 'pixelStorei') {
            const fine = /5$/.test(a.toString(16))
              ? [1, 2, 4, 8].includes(b)
              : b >= 0;
            if (fine) kept.set(a, b);
          }
          if (name === 'bindBuffer') kept.set(a + 2, b);
          calls.push([name, ...args]);
          return name.startsWith('create') ? (names += 1) : 0;
        },
    },
  );
  const made = new GpuContext(
    gl,
    () => {},
    () => {},
    false,
    {
      version: 2,
      width: 4,
      height: 4,
      alpha: true,
      depth: false,
      stencil: false,
      antialias: false,
      premultipliedAlpha: true,
    },
  );
  return {
    made,
    calls,
    /** How often `name` reached the driver for `commands`, and the error. */
    run(name: string, ...commands: HtmlGLCommand[]): [number, unknown] {
      calls.length = 0;
      made.run(commands);
      return [
        calls.filter(([called]) => called === name).length,
        made.run([['getError']]),
      ];
    },
  };
}
const array = (bytes: number): unknown[] => [
  'b',
  'Uint8Array',
  Buffer.alloc(bytes).toString('base64'),
];
const DONE = [1, 0];
const REFUSED = [0, INVALID_OPERATION];

test('how far a driver goes for pixels is by their format, their rows and what is skipped', () => {
  assert.equal(pixelBytes(RGBA, UBYTE), 4);
  assert.equal(pixelBytes(RGB, USHORT_565), 2);
  assert.equal(pixelBytes(0x1234, 0x5678), 16, 'one not known: the largest');
  const layout = { alignment: 4, rowLength: 0, skipPixels: 0, skipRows: 0 };
  const reach = (over: object, w: number, h: number, d = 1, format = RGBA) =>
    pixelReach({ ...layout, ...over }, w, h, d, format, UBYTE);
  assert.equal(reach({}, 4, 4), 64);
  assert.equal(reach({}, 3, 2, 1, RGB), 12 + 9, 'the last row is not padded');
  assert.equal(reach({ alignment: 1 }, 3, 2, 1, RGB), 18);
  assert.equal(reach({ alignment: 8 }, 3, 2, 1, RGB), 16 + 9);
  assert.equal(reach({ rowLength: 6 }, 4, 2), 24 + 16);
  assert.equal(reach({ skipRows: 2, skipPixels: 1 }, 4, 2), 48 + 20);
  assert.equal(reach({}, 4, 4, 3), 192);
  assert.equal(reach({ imageHeight: 5, skipImages: 1 }, 4, 4, 1), 80 + 64);
  assert.equal(reach({}, 0, 4), 0);
  assert.equal(reach({}, -1, 4), 0);
  // a product that comes round to nothing in 32 bits, and in 64
  assert.ok(reach({}, 0x10000, 0x10000) > 2 ** 32);
  assert.ok(reach({}, 0x7fffffff, 0x7fffffff, 0x7fffffff) > 2 ** 64);
});

test('an upload whose array is short of what it says reaches no driver, and is an INVALID_OPERATION', () => {
  const { run } = context();
  const image2D = (w: unknown, h: unknown, bytes: number): HtmlGLCommand =>
    ['texImage2D', TEXTURE_2D, 0, RGBA, w, h, 0, RGBA, UBYTE, array(bytes)] as HtmlGLCommand; // prettier-ignore
  const sub2D = (bytes: number): HtmlGLCommand =>
    ['texSubImage2D', TEXTURE_2D, 0, 1, 1, 4, 4, RGBA, UBYTE, array(bytes)] as HtmlGLCommand; // prettier-ignore
  const image3D = (bytes: number): HtmlGLCommand =>
    ['texImage3D', TEXTURE_3D, 0, RGBA, 4, 4, 2, 0, RGBA, UBYTE, array(bytes)] as HtmlGLCommand; // prettier-ignore
  const sub3D = (bytes: number): HtmlGLCommand =>
    ['texSubImage3D', TEXTURE_3D, 0, 1, 1, 1, 4, 4, 2, RGBA, UBYTE, array(bytes)] as HtmlGLCommand; // prettier-ignore
  assert.deepEqual(run('texImage2D', image2D(4, 4, 64)), DONE);
  assert.deepEqual(run('texImage2D', image2D(4, 4, 63)), REFUSED);
  assert.deepEqual(run('texImage2D', image2D('4', '4', 4)), REFUSED);
  // below zero here, and 4 by the time the binding has made it 32 bits
  assert.deepEqual(run('texImage2D', image2D(-4294967292, 4, 4)), REFUSED);
  // sizes whose product is nothing in 32 bits
  assert.deepEqual(run('texImage2D', image2D(0x10000, 0x10000, 4)), REFUSED);
  assert.deepEqual(run('texSubImage2D', sub2D(64)), DONE);
  assert.deepEqual(run('texSubImage2D', sub2D(60)), REFUSED);
  assert.deepEqual(run('texImage3D', image3D(128)), DONE);
  assert.deepEqual(run('texImage3D', image3D(127)), REFUSED);
  assert.deepEqual(run('texSubImage3D', sub3D(128)), DONE);
  assert.deepEqual(run('texSubImage3D', sub3D(64)), REFUSED);
  // and storage alone, with no array, is as it was
  assert.deepEqual(
    run('texImage2D', ['texImage2D', TEXTURE_2D, 0, RGBA, 9, 9, 0, RGBA, UBYTE, null]), // prettier-ignore
    DONE,
  );
});

test('an upload is held to the layout of rows the page set, and to none a driver turned down', () => {
  const { run } = context();
  const flat = (bytes: number): HtmlGLCommand =>
    ['texImage2D', TEXTURE_2D, 0, RGBA, 4, 4, 0, RGBA, UBYTE, array(bytes)] as HtmlGLCommand; // prettier-ignore
  const deep = (bytes: number): HtmlGLCommand =>
    ['texImage3D', TEXTURE_3D, 0, RGBA, 4, 4, 2, 0, RGBA, UBYTE, array(bytes)] as HtmlGLCommand; // prettier-ignore
  for (const [key, value, needs] of [
    ['rowLength', 6, 88],
    ['skipRows', 1, 80],
    ['skipPixels', 2, 72],
  ] as const) {
    const set = (to: number): HtmlGLCommand => ['pixelStorei', UNPACK[key], to];
    assert.deepEqual(run('texImage2D', set(value), flat(needs)), DONE, key);
    assert.deepEqual(run('texImage2D', flat(needs - 1)), REFUSED, key);
    assert.deepEqual(run('texImage2D', set(0), flat(64)), DONE, key);
  }
  for (const [key, value, needs] of [
    ['imageHeight', 5, 144],
    ['skipImages', 1, 192],
  ] as const) {
    const set = (to: number): HtmlGLCommand => ['pixelStorei', UNPACK[key], to];
    assert.deepEqual(run('texImage3D', set(value), deep(needs)), DONE, key);
    assert.deepEqual(run('texImage3D', deep(needs - 1)), REFUSED, key);
    // a 2D upload has no images to be one of
    assert.deepEqual(run('texImage2D', flat(64)), DONE, key);
    run('', set(0));
  }
  const [narrow, set] = [
    (bytes: number): HtmlGLCommand =>
      ['texImage2D', TEXTURE_2D, 0, RGB, 3, 2, 0, RGB, UBYTE, array(bytes)] as HtmlGLCommand, // prettier-ignore
    (to: number): HtmlGLCommand => ['pixelStorei', UNPACK.alignment, to],
  ];
  assert.deepEqual(run('texImage2D', set(8), narrow(25)), DONE);
  assert.deepEqual(run('texImage2D', narrow(24)), REFUSED);
  assert.deepEqual(run('texImage2D', set(1), set(3), narrow(18)), DONE);
});

test('a read goes into an array that holds it, or into none', () => {
  const { run } = context();
  const read = (w: number, h: number, bytes: number): HtmlGLCommand => [
    'readPixels',
    ...[0, 0, w, h, RGBA, UBYTE, bytes],
  ];
  const set = (key: keyof typeof PACK, to: number): HtmlGLCommand => [
    'pixelStorei',
    PACK[key],
    to,
  ];
  assert.deepEqual(run('readPixels', read(4, 4, 64)), DONE);
  assert.deepEqual(run('readPixels', read(4, 4, 63)), REFUSED);
  assert.deepEqual(run('readPixels', read(0x10000, 0x10000, 4)), REFUSED);
  assert.deepEqual(run('readPixels', set('rowLength', 6), read(4, 4, 64)), REFUSED); // prettier-ignore
  assert.deepEqual(run('readPixels', read(4, 4, 88)), DONE);
  assert.deepEqual(run('readPixels', set('rowLength', 0), set('skipRows', 1), read(4, 4, 64)), REFUSED); // prettier-ignore
  assert.deepEqual(run('readPixels', set('skipRows', 0), set('skipPixels', 1), read(4, 4, 64)), REFUSED); // prettier-ignore
  run('', set('skipPixels', 0));
  // into a buffer of the page's, whose length a driver knows
  assert.deepEqual(
    run('readPixels', ['createBuffer', 1], ['bindBuffer', PACK_BUFFER, ['o', 1]], read(4, 4, 0)), // prettier-ignore
    DONE,
  );
});

test('what this side reads is laid out for its own array, and the page has its layout back', () => {
  const { made, run, calls } = context();
  run(
    '',
    ['pixelStorei', PACK.rowLength, 6],
    ['pixelStorei', PACK.skipRows, 2],
    ['pixelStorei', PACK.alignment, 8],
    ['createBuffer', 1],
    ['bindBuffer', PACK_BUFFER, ['o', 1]],
  );
  calls.length = 0;
  made.present(new Uint8ClampedArray(64));
  const about = calls
    .filter(([name]) =>
      ['pixelStorei', 'bindBuffer', 'readPixels'].includes(name as string),
    )
    .map(([name, key, value]) =>
      name === 'readPixels'
        ? 'read'
        : `${(key as number).toString(16)}=${value}`,
    );
  const at = about.indexOf('read');
  assert.deepEqual(about.slice(0, at).sort(), ['88eb=0', 'd02=0', 'd03=0', 'd05=4']); // prettier-ignore
  const back = about.slice(at + 1).sort();
  assert.match(back[0], /^88eb=[1-9]/);
  assert.deepEqual(back.slice(1), ['d02=6', 'd03=2', 'd05=8']);
});

test('an offset with no buffer bound is no address, and what a page’s facade never asks is not asked', () => {
  const { run } = context();
  const buffer: HtmlGLCommand[] = [['createBuffer', 1], ['bindBuffer', ARRAY_BUFFER, ['o', 1]]]; // prettier-ignore
  const indices: HtmlGLCommand[] = [['createBuffer', 2], ['bindBuffer', ELEMENTS, ['o', 2]]]; // prettier-ignore
  const pointer = (offset: number): HtmlGLCommand => ['vertexAttribPointer', 0, 4, 0x1406, false, 0, offset]; // prettier-ignore
  const whole: HtmlGLCommand = ['vertexAttribIPointer', 0, 4, 0x1404, 0, 4096];
  assert.deepEqual(run('vertexAttribPointer', pointer(4096)), REFUSED);
  assert.deepEqual(run('vertexAttribPointer', pointer(0)), [0, 0]);
  assert.deepEqual(run('vertexAttribIPointer', whole), REFUSED);
  assert.deepEqual(run('vertexAttribPointer', ...buffer, pointer(4096)), DONE);
  assert.deepEqual(run('vertexAttribIPointer', whole), DONE);
  const draws: HtmlGLCommand[] = [
    ['drawElements', 4, 3, 0x1403, 4096],
    ['drawElementsInstanced', 4, 3, 0x1403, 4096, 2],
  ];
  for (const draw of draws) {
    assert.deepEqual(run(draw[0] as string, draw), REFUSED);
    assert.deepEqual(run(draw[0] as string, ...indices, draw), DONE);
    run('', ['bindBuffer', ELEMENTS, null]);
  }
  // it writes four numbers where the binding has room for one
  assert.deepEqual(run('getFloatv', ['getFloatv', 0xba2]), [0, 0]);
});
