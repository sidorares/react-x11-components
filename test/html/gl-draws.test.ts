// A page's WebGL draws, held to the buffers they read (`gl-draws.ts`), over a
// GL that keeps what a driver keeps and works out for itself how far each draw
// it is handed goes. It needs no GPU, so it runs on every machine.
import assert from 'node:assert/strict';
import test from 'node:test';

import { DrawBounds } from '../../src/html/gl-draws.js';
import { mulberry32 } from '../mulberry32.js';

const [ARRAY, ELEMENTS, UNIFORM, FEEDBACK] = [0x8892, 0x8893, 0x8a11, 0x8c8e];
const [COPY_READ, COPY_WRITE] = [0x8f36, 0x8f37];
const [UBYTE, USHORT, UINT, FLOAT] = [0x1401, 0x1403, 0x1405, 0x1406];
const [STATIC, STRIP, TRIANGLES, POINTS] = [0x88e4, 5, 4, 0];
const [ENUM, VALUE, OPERATION, MEMORY] = [0x500, 0x501, 0x502, 0x505];
const BLOCK = 1024;
const BINDING_OF: Record<number, number> = {
  0x8894: ARRAY,
  0x8895: ELEMENTS,
  0x8a28: UNIFORM,
  0x8c8f: FEEDBACK,
  0x88ed: 0x88eb,
  0x88ef: 0x88ec,
  [COPY_READ]: COPY_READ,
  [COPY_WRITE]: COPY_WRITE,
};

interface Store {
  bytes: Uint8Array;
}
interface Attribute {
  on: boolean;
  store: Store | null;
  size: number;
  type: number;
  stride: number;
  offset: number;
  divisor: number;
}
interface Links {
  attributes: { name: string; type: number; size: number; at: number }[];
  blocks: number;
}

/** A driver: it takes what GL has it take, and `over` is how many bytes past
 *  their buffers its draws and its blocks have read. */
class Driver {
  over = 0;
  drew = 0;
  /** How many vertices the last draw was of. */
  last = 0;
  calls: string[] = [];
  names = 0;
  free: number[] = [];
  stores = new Map<number, Store>();
  bound = new Map<number, number>();
  points: ({ store: Store; offset: number } | null)[] = Array(4).fill(null);
  arrays = new Map<number, { index: Store | null; at: Attribute[] }>();
  array!: { index: Store | null; at: Attribute[] };
  /** What the next link of a program comes to, by its name. */
  links = new Map<number, Links | null>();
  linked = new Map<number, Links | null>();
  using: Links | null = null;
  error = 0;
  constructor(
    readonly fixedRestart: boolean,
    readonly room = Infinity,
  ) {
    this.array = this.made(0);
  }
  made(name: number): { index: Store | null; at: Attribute[] } {
    const one = {
      index: null,
      at: Array.from({ length: 4 }, () => ({
        ...{ on: false, store: null, size: 4, type: FLOAT },
        ...{ stride: 0, offset: 0, divisor: 0 },
      })),
    };
    this.arrays.set(name, one);
    return one;
  }
  call = (name: string, ...a: unknown[]): unknown => {
    this.calls.push(name);
    const n = a as number[];
    const at = (target: number): Store | null =>
      target === ELEMENTS
        ? this.array.index
        : (this.stores.get(this.bound.get(target) ?? 0) ?? null);
    switch (name) {
      case 'getError': {
        const { error } = this;
        this.error = 0;
        return error;
      }
      case 'enable':
        if (n[0] === 0x8d69 && !this.fixedRestart) this.error = ENUM;
        return undefined;
      case 'getIntegerv':
        if (n[0] === 0x8869) return 4;
        if (n[0] === 0x8a30) return BLOCK;
        if (n[0] === 0x8a2f) return this.points.length;
        if (n[0] === 0x8a34) return 16;
        return this.bound.get(BINDING_OF[n[0]]) ?? 0;
      case 'createBuffer': {
        // the name of one deleted is the next one made
        const made = this.free.pop() ?? (this.names += 1);
        this.stores.set(made, { bytes: new Uint8Array(0) });
        return made;
      }
      case 'bindBuffer':
        if (n[0] === ELEMENTS) this.array.index = this.stores.get(n[1]) ?? null;
        this.bound.set(n[0], n[1]);
        return undefined;
      case 'bufferData': {
        const bytes = a[1] as Uint8Array;
        assert.ok(ArrayBuffer.isView(bytes), 'data a binding takes');
        const store = at(n[0])!;
        store.bytes =
          bytes.byteLength > this.room
            ? new Uint8Array(0)
            : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice(); // prettier-ignore
        return undefined;
      }
      case 'getBufferParameter':
        return at(n[0])!.bytes.length;
      case 'bufferSubData': {
        const given = a[2] as Uint8Array;
        at(n[0])!.bytes.set(
          new Uint8Array(given.buffer, given.byteOffset, given.byteLength),
          n[1],
        );
        return undefined;
      }
      case 'copyBufferSubData':
        at(n[1])!.bytes.set(at(n[0])!.bytes.slice(n[2], n[2] + n[4]), n[3]);
        return undefined;
      case 'deleteBuffer': {
        const store = this.stores.get(n[0])!;
        this.stores.delete(n[0]);
        this.free.push(n[0]);
        for (const [target, name] of this.bound) {
          if (name === n[0]) this.bound.set(target, 0);
        }
        if (this.array.index === store) this.array.index = null;
        for (const one of this.array.at) if (one.store === store) one.store = null; // prettier-ignore
        this.points = this.points.map((p) => (p?.store === store ? null : p));
        return undefined;
      }
      case 'bindBufferBase':
      case 'bindBufferRange': {
        this.bound.set(n[0], n[2]);
        const store = this.stores.get(n[2]);
        if (n[0] === UNIFORM) {
          this.points[n[1]] = store ? { store, offset: n[3] ?? 0 } : null;
        }
        return undefined;
      }
      case 'createVertexArray': {
        const made = (this.names += 1);
        this.made(made);
        return made;
      }
      case 'bindVertexArray':
        this.array = this.arrays.get(n[0])!;
        return undefined;
      case 'enableVertexAttribArray':
      case 'disableVertexAttribArray':
        this.array.at[n[0]].on = name[0] === 'e';
        return undefined;
      case 'vertexAttribDivisor':
        this.array.at[n[0]].divisor = n[1];
        return undefined;
      case 'vertexAttribPointer':
      case 'vertexAttribIPointer': {
        const [stride, offset] = n.slice(name === 'vertexAttribPointer' ? 4 : 3); // prettier-ignore
        const store = at(ARRAY);
        assert.ok(store, 'no offset is handed over for an address');
        Object.assign(this.array.at[n[0]], {
          ...{ store, size: n[1], type: n[2], stride, offset },
        });
        return undefined;
      }
      case 'linkProgram': {
        const links = this.links.get(n[0]) ?? null;
        const used = this.linked.get(n[0]);
        this.linked.set(n[0], links);
        if (links && used && this.using === used) this.using = links;
        return undefined;
      }
      case 'useProgram':
        this.using = this.linked.get(n[0]) ?? null;
        return undefined;
      case 'getProgramParameter': {
        const links = this.linked.get(n[0]);
        if (n[1] === 0x8b82) return links ? 1 : 0;
        return n[1] === 0x8b89 ? links!.attributes.length : links!.blocks;
      }
      case 'getActiveAttrib':
        return this.linked.get(n[0])!.attributes[n[1]];
      case 'getAttribLocation':
        return this.linked.get(n[0])!.attributes.find((one) => one.name === a[1])!.at; // prettier-ignore
      case 'drawArrays':
      case 'drawArraysInstanced':
        this.read(n[2] ? n[1] + n[2] : 0, n[3] ?? 1);
        return undefined;
      case 'drawElements':
      case 'drawElementsInstanced': {
        const [mode, count, type, offset, instances = 1] = n;
        const wide = type === UBYTE ? 1 : type === USHORT ? 2 : 4;
        const from = this.array.index!.bytes;
        this.over += Math.max(0, offset + count * wide - from.length);
        const strip = mode === STRIP || mode === 3;
        let vertices = 0;
        for (let i = 0; i < count; i += 1) {
          let index = 0;
          for (let b = 0; b < wide; b += 1) {
            index += (from[offset + i * wide + b] ?? 0) * 2 ** (8 * b);
          }
          const ones = index === 2 ** (8 * wide) - 1;
          if (ones && (this.fixedRestart || (strip && wide > 1))) continue;
          vertices = Math.max(vertices, index + 1);
        }
        this.read(vertices, instances);
        return undefined;
      }
    }
    return undefined;
  };
  /** What a draw reads, by its own account. */
  read(vertices: number, instances: number): void {
    this.drew += 1;
    this.last = vertices;
    if (!vertices || !instances) return;
    assert.ok(this.using, 'a draw has a program');
    for (const { at, type, size } of this.using.attributes) {
      if (at < 0) continue;
      for (let i = 0; i < size * (type === 0x8b5c ? 4 : 1); i += 1) {
        const one = this.array.at[at + i];
        if (!one.on) continue;
        const wide = { [UBYTE]: 1, [USHORT]: 2 }[one.type] ?? 4;
        const all = one.type === 0x8d9f ? 4 : wide * one.size;
        const last = one.divisor
          ? Math.ceil(instances / one.divisor) - 1
          : vertices - 1;
        const end = one.offset + last * (one.stride || all) + all;
        this.over += Math.max(0, end - (one.store?.bytes.length ?? 0));
      }
    }
    if (!this.using.blocks) return;
    for (const point of this.points) {
      assert.ok(point, 'a block has a buffer');
      this.over += Math.max(0, point.offset + BLOCK - point.store.bytes.length);
    }
  }
}

/** A context: `run` makes a page's calls and answers the last one's error. */
function context(version: 1 | 2 = 2, fixedRestart = true, room = Infinity) {
  const driver = new Driver(fixedRestart, room);
  const bounds = new DrawBounds(driver.call, version, 0);
  const run = (...calls: [string, ...unknown[]][]): number => {
    let error = 0;
    for (const [name, ...a] of calls) {
      const taken = bounds.take(name, a);
      assert.notEqual(taken, 'not ours', name);
      if (taken === 'go') driver.call(name, ...a);
      error = bounds.error;
    }
    return error;
  };
  return {
    driver,
    bounds,
    run,
    buffer(target: number, data: unknown): number {
      const made = driver.call('createBuffer') as number;
      bounds.buffer(made);
      assert.equal(run(['bindBuffer', target, made], ['bufferData', target, data, STATIC]), 0); // prettier-ignore
      return made;
    },
    vertexArray(): number {
      const made = driver.call('createVertexArray') as number;
      bounds.vertexArray(made);
      return made;
    },
    program(name: number, links: Links | null): number {
      bounds.program(name);
      driver.links.set(name, links);
      return run(['linkProgram', name], ['useProgram', name]);
    },
    /** The error of a draw, which reached the driver only where it is none. */
    draw(...call: [string, ...unknown[]]): number {
      const { drew } = driver;
      const error = run(call);
      assert.equal(driver.drew - drew, error ? 0 : 1, call.join(' '));
      assert.equal(driver.over, 0, `nothing is read past: ${call.join(' ')}`);
      return error;
    },
  };
}
const ONE: Links = {
  attributes: [{ name: 'v', type: 0x8b52, size: 1, at: 0 }],
  blocks: 0,
};
const reads = (...at: number[]): Links => ({
  attributes: at.map((n) => ({ name: `a${n}`, type: 0x8b52, size: 1, at: n })),
  blocks: 0,
});
const pointer = (at: number, size = 4, stride = 0, offset = 0, type = FLOAT) =>
  ['vertexAttribPointer', at, size, type, false, stride, offset] as [string, ...unknown[]]; // prettier-ignore
/** A context with four vertices of four floats at attribute 0. */
function four(version: 1 | 2 = 2, fixedRestart = true) {
  const c = context(version, fixedRestart);
  c.program(900, ONE);
  const vertices = c.buffer(ARRAY, new Float32Array(16));
  c.run(['enableVertexAttribArray', 0], pointer(0));
  return { ...c, vertices };
}

test('a draw of more vertices than a buffer holds is an INVALID_OPERATION and reaches no driver', () => {
  const { draw, run } = four();
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
  assert.equal(draw('drawArrays', POINTS, 0, 5), OPERATION);
  assert.equal(draw('drawArrays', POINTS, 3, 2), OPERATION);
  assert.equal(draw('drawArrays', POINTS, 100, 0), 0, 'one of nothing');
  // sizes that come round in 32 bits, and ones below zero
  assert.equal(draw('drawArrays', POINTS, 0x7fffffff, 2), OPERATION);
  assert.equal(draw('drawArrays', POINTS, 0x100000000, 1), VALUE);
  assert.equal(draw('drawArrays', POINTS, -1, 1), VALUE);
  assert.equal(draw('drawArrays', POINTS, 0, -1), VALUE);
  assert.equal(draw('drawArrays', POINTS, 0, '4.5'), 0, 'as Web IDL has it');
  // from an offset, with a stride, whose last vertex needs no whole one
  run(pointer(0, 1, 20, 4));
  assert.equal(draw('drawArrays', POINTS, 0, 3), 0);
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION);
  run(pointer(0, 4, 0, 64));
  assert.equal(draw('drawArrays', POINTS, 0, 1), OPERATION);
});

test('an overflowing first and count is turned down with no attribute to bound it', () => {
  const { draw, program } = context();
  program(900, reads());
  assert.equal(draw('drawArrays', POINTS, 0, 100), 0);
  assert.equal(draw('drawArrays', POINTS, 0x7fffffff, 2), OPERATION);
});

test('only what the program reads and the page enabled is held to its buffer', () => {
  const { draw, run, program, buffer } = four();
  // enabled with no buffer: nothing while the program does not read it
  run(['enableVertexAttribArray', 1]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
  program(901, reads(0, 1));
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION);
  run(['disableVertexAttribArray', 1]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
  // a matrix is an attribute a column, and an array one an element
  buffer(ARRAY, new Float32Array(4));
  run(pointer(3), ['enableVertexAttribArray', 3]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
  program(902, { attributes: [{ name: 'm', type: 0x8b5c, size: 1, at: 0 }], blocks: 0 }); // prettier-ignore
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION);
  program(903, { attributes: [{ name: 'l', type: 0x8b52, size: 4, at: 0 }], blocks: 0 }); // prettier-ignore
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION);
  // `gl_VertexID` is an attribute with no location
  program(904, { attributes: [{ name: 'gl_VertexID', type: 0x1404, size: 1, at: -1 }], blocks: 0 }); // prettier-ignore
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
});

test('a program linked again reads what it links to, and one that fails goes on as it was', () => {
  const { draw, run, driver, program } = four();
  run(['enableVertexAttribArray', 1]);
  driver.links.set(900, reads(0, 1));
  run(['linkProgram', 900]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION);
  driver.links.set(900, null);
  run(['linkProgram', 900]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION);
  assert.equal(program(901, null), OPERATION, 'one that never linked');
  assert.equal(run(['useProgram', 777]), VALUE);
  run(['useProgram', null]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION, 'none in use');
});

test('a buffer made smaller, or deleted, is what a draw is held to from then on', () => {
  const { draw, run, vertices, buffer } = four();
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
  run(['bufferData', ARRAY, new Float32Array(8), STATIC]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION);
  assert.equal(draw('drawArrays', POINTS, 0, 2), 0);
  run(['bufferData', ARRAY, 64, STATIC]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
  run(['deleteBuffer', vertices]);
  // and the next one made has its name
  assert.equal(buffer(ELEMENTS, new Uint16Array(64)), vertices);
  assert.equal(draw('drawArrays', POINTS, 0, 1), OPERATION);
});

test('a vertex array keeps its own attributes, and a buffer deleted while another is bound', () => {
  const { draw, run, vertexArray, buffer, vertices } = four();
  const [one, two] = [vertexArray(), vertexArray()];
  run(['bindVertexArray', one], ['enableVertexAttribArray', 0], pointer(0));
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
  run(['bindVertexArray', two], ['enableVertexAttribArray', 0]);
  assert.equal(draw('drawArrays', POINTS, 0, 1), OPERATION, 'none in this one');
  run(['deleteBuffer', vertices]);
  assert.equal(buffer(ARRAY, new Float32Array(64)), vertices, 'the same name');
  run(['bindVertexArray', one]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), 0, 'as large as it was');
  assert.equal(draw('drawArrays', POINTS, 0, 5), OPERATION);
  // one deleted while bound leaves the context its own, which reads nothing
  run(['bindVertexArray', null], ['disableVertexAttribArray', 0]);
  run(['bindVertexArray', one], ['deleteVertexArray', one]);
  assert.equal(draw('drawArrays', POINTS, 0, 5), 0);
  assert.equal(run(['bindVertexArray', one]), OPERATION);
});

test('indices are held to their buffer, and what they name to the vertices', () => {
  for (const [type, View, wide] of [
    [UBYTE, Uint8Array, 1],
    [USHORT, Uint16Array, 2],
    [UINT, Uint32Array, 4],
  ] as const) {
    const { draw, run, buffer } = four();
    buffer(ELEMENTS, new View([0, 1, 2, 3, 4, 0]));
    const elements = (count: number, offset: number) =>
      draw('drawElements', TRIANGLES, count, type, offset);
    assert.equal(elements(4, 0), 0);
    assert.equal(elements(5, 0), OPERATION, 'an index past the vertices');
    assert.equal(elements(1, 5 * wide), 0);
    assert.equal(elements(2, 5 * wide), OPERATION, 'a count past the indices');
    assert.equal(elements(1, 6 * wide), OPERATION);
    assert.equal(elements(0x7fffffff, 0), OPERATION);
    assert.equal(elements(-1, 0), VALUE);
    assert.equal(elements(1, -wide), VALUE);
    if (wide > 1) assert.equal(elements(1, 1), OPERATION, 'between two');
    run(['bindBuffer', ELEMENTS, null]);
    assert.equal(elements(1, 0), OPERATION, 'no indices');
  }
  // one past 2^31, wherever in the range it is
  for (let at = 0; at < 7; at += 1) {
    const { draw, buffer } = four(2, at % 2 === 0);
    const indices = new Uint32Array(7);
    indices[at] = 0x80000000;
    buffer(ELEMENTS, indices);
    assert.equal(draw('drawElements', TRIANGLES, 7, UINT, 0), OPERATION);
  }
  const { draw, buffer } = four();
  buffer(ELEMENTS, new Uint8Array(8));
  assert.equal(draw('drawElements', TRIANGLES, 1, 0x1234, 0), ENUM);
});

test('a range of indices is drawn by what they are, whatever its start and end say', () => {
  const { draw, driver, buffer } = four();
  buffer(ELEMENTS, new Uint8Array([0, 1, 9]));
  assert.equal(draw('drawRangeElements', TRIANGLES, 0, 1, 2, UBYTE, 0), 0);
  assert.equal(draw('drawRangeElements', TRIANGLES, 0, 1, 3, UBYTE, 0), OPERATION); // prettier-ignore
  assert.equal(draw('drawRangeElements', TRIANGLES, 2, 1, 2, UBYTE, 0), VALUE);
  assert.ok(!driver.calls.includes('drawRangeElements'));
});

test('what a range of indices comes to is asked again after every way they are written', () => {
  const { draw, run, buffer } = four();
  const elements = () => draw('drawElements', TRIANGLES, 3, USHORT, 0);
  const indices = buffer(ELEMENTS, new Uint16Array([0, 1, 2]));
  assert.equal(elements(), 0);
  run(['bufferSubData', ELEMENTS, 2, new Uint16Array([9])]);
  assert.equal(elements(), OPERATION);
  run(['bufferSubData', ELEMENTS, 2, new Uint16Array([1])]);
  assert.equal(elements(), 0);
  run(['bufferData', ELEMENTS, new Uint16Array([0, 9, 2]), STATIC]);
  assert.equal(elements(), OPERATION);
  run(['bufferData', ELEMENTS, 6, STATIC]);
  assert.equal(elements(), 0, 'all of one never written');
  buffer(ELEMENTS, new Uint16Array([7, 7, 7]));
  run(['bindBuffer', COPY_READ, indices], ['bindBuffer', COPY_WRITE, indices]);
  const seven = buffer(ELEMENTS, new Uint16Array([7]));
  run(['bindBuffer', COPY_READ, seven], ['bindBuffer', ELEMENTS, indices]);
  assert.equal(elements(), 0);
  assert.equal(run(['copyBufferSubData', COPY_READ, COPY_WRITE, 0, 2, 2]), 0);
  assert.equal(elements(), OPERATION);
});

test('a buffer holds indices or anything else, and is written only within itself', () => {
  const { run, buffer, vertices } = four();
  const indices = buffer(ELEMENTS, new Uint16Array(4));
  assert.equal(run(['bindBuffer', ARRAY, indices]), OPERATION);
  assert.equal(run(['bindBuffer', ELEMENTS, vertices]), OPERATION);
  assert.equal(run(['bindBufferBase', FEEDBACK, 0, indices]), OPERATION);
  run(['bindBuffer', COPY_READ, vertices], ['bindBuffer', COPY_WRITE, indices]);
  assert.equal(run(['copyBufferSubData', COPY_READ, COPY_WRITE, 0, 0, 2]), OPERATION); // prettier-ignore
  assert.equal(run(['copyBufferSubData', COPY_WRITE, COPY_READ, 0, 0, 2]), OPERATION); // prettier-ignore
  run(['bindBuffer', COPY_WRITE, vertices]);
  assert.equal(run(['copyBufferSubData', COPY_READ, COPY_WRITE, 0, 32, 32]), 0);
  for (const range of [
    [0, 33, 32],
    [33, 0, 32],
    [-1, 0, 1],
    [0, 8, 16],
  ]) {
    assert.equal(run(['copyBufferSubData', COPY_READ, COPY_WRITE, ...range]), VALUE, `${range}`); // prettier-ignore
  }
  assert.equal(run(['bufferSubData', ARRAY, 60, new Uint8Array(4)]), 0);
  assert.equal(run(['bufferSubData', ARRAY, 61, new Uint8Array(4)]), VALUE);
  assert.equal(run(['bufferSubData', ARRAY, -4, new Uint8Array(4)]), VALUE);
  assert.equal(run(['bufferData', ARRAY, null, STATIC]), VALUE);
  assert.equal(run(['bufferData', ARRAY, -1, STATIC]), VALUE);
  assert.equal(run(['bufferData', ARRAY, 2 ** 40, STATIC]), MEMORY);
  assert.equal(run(['bufferData', ARRAY, 4, 0x1234]), ENUM);
  assert.equal(run(['bufferData', 0x1234, 4, STATIC]), ENUM);
  assert.equal(run(['bindBuffer', ARRAY, 12345]), OPERATION);
  run(['bindBuffer', ARRAY, null]);
  assert.equal(run(['bufferData', ARRAY, 4, STATIC]), OPERATION);
});

test('a buffer the driver found no room for holds nothing', () => {
  const { run, draw, program, driver, bounds } = context(2, true, 100);
  program(900, ONE);
  const made = driver.call('createBuffer') as number;
  bounds.buffer(made);
  run(['bindBuffer', ARRAY, made], ['bufferData', ARRAY, 101, STATIC]);
  run(['enableVertexAttribArray', 0], pointer(0));
  assert.equal(draw('drawArrays', POINTS, 0, 1), OPERATION);
});

test('an index of all ones is none only where the driver starts again at it', () => {
  const data = new Uint16Array([0, 1, 0xffff, 2, 3]);
  const bytes = new Uint8Array([0, 1, 0xff, 2, 3]);
  for (const [version, fixed, mode, view, expected] of [
    [2, true, TRIANGLES, data, 0],
    [2, true, STRIP, bytes, 0],
    [2, false, STRIP, data, 0],
    [2, false, TRIANGLES, data, OPERATION],
    [2, false, STRIP, bytes, OPERATION],
    [1, true, STRIP, data, OPERATION],
  ] as const) {
    const { draw, buffer } = four(version, fixed);
    buffer(ELEMENTS, view);
    const type = view === data ? USHORT : UBYTE;
    const error = draw('drawElements', mode, 5, type, 0);
    // a WebGL 1 page has no restart, whatever its driver would do
    assert.equal(error, expected, `${version} ${fixed} ${mode} ${type}`);
  }
});

test('instances are held to the attributes that step by them', () => {
  const { draw, run, buffer, program } = four();
  program(901, reads(0, 1));
  buffer(ARRAY, new Float32Array(3));
  run(pointer(1, 1), ['enableVertexAttribArray', 1]);
  const instanced = (n: unknown) =>
    draw('drawArraysInstanced', POINTS, 0, 4, n);
  assert.equal(instanced(1), OPERATION, 'one a vertex');
  run(['vertexAttribDivisor', 1, 1]);
  assert.equal(instanced(3), 0);
  assert.equal(instanced(4), OPERATION);
  run(['vertexAttribDivisor', 1, 2]);
  assert.equal(instanced(6), 0);
  assert.equal(instanced(7), OPERATION);
  assert.equal(instanced(-1), VALUE);
  buffer(ELEMENTS, new Uint8Array(4));
  const elements = (n: number) =>
    draw('drawElementsInstanced', TRIANGLES, 4, UBYTE, 0, n);
  assert.equal(elements(6), 0);
  assert.equal(elements(7), OPERATION);
  assert.equal(elements(-1), VALUE);
  // and a draw of no instances steps once
  run(['bufferData', ARRAY, 0, STATIC]);
  assert.equal(draw('drawArrays', POINTS, 0, 4), OPERATION);
});

test('an attribute a driver would turn down is turned down first, and the one before it stays', () => {
  const { draw, run, vertices } = four();
  const refused: [number, ...unknown[]][] = [
    [VALUE, 4, 4, FLOAT, false, 0, 0],
    [VALUE, 0, 5, FLOAT, false, 0, 0],
    [VALUE, 0, 0, FLOAT, false, 0, 0],
    [VALUE, 0, 1, FLOAT, false, 256, 0],
    [VALUE, 0, 1, FLOAT, false, -4, 0],
    [VALUE, 0, 1, FLOAT, false, 0, -4],
    [ENUM, 0, 1, 0x1234, false, 0, 0],
    [OPERATION, 0, 1, FLOAT, false, 0, 2],
    [OPERATION, 0, 1, FLOAT, false, 6, 0],
    [OPERATION, 0, 3, 0x8d9f, false, 0, 0],
  ];
  for (const [error, ...a] of refused) {
    assert.equal(run(['vertexAttribPointer', ...a]), error, `${a}`);
    assert.equal(draw('drawArrays', POINTS, 0, 4), 0);
    assert.equal(draw('drawArrays', POINTS, 0, 5), OPERATION);
  }
  assert.equal(run(['vertexAttribIPointer', 0, 1, FLOAT, 0, 0]), ENUM);
  assert.equal(run(['enableVertexAttribArray', 4]), VALUE);
  assert.equal(run(['vertexAttribDivisor', 4, 1]), VALUE);
  run(pointer(0, 4, 0, 0, 0x8d9f));
  assert.equal(draw('drawArrays', POINTS, 0, 16), 0, 'four in as many bytes');
  // with no buffer bound an offset is no address, and 0 takes the buffer away
  run(['bindBuffer', ARRAY, null]);
  assert.equal(run(pointer(0, 4, 0, 16)), OPERATION);
  assert.equal(run(pointer(0)), 0);
  assert.equal(draw('drawArrays', POINTS, 0, 1), OPERATION);
  assert.ok(vertices);
});

test('a uniform block reads its buffer, and zeros past its end', () => {
  const c = context();
  const { draw, run, driver } = c;
  const small = c.buffer(UNIFORM, new Float32Array([1, 2]));
  // for a page with no block there is no room made, nor anything bound
  c.program(900, reads());
  assert.equal(draw('drawArrays', POINTS, 0, 1), 0);
  assert.equal(driver.stores.size, 1);
  c.program(901, { attributes: [], blocks: 1 });
  assert.equal(draw('drawArrays', POINTS, 0, 1), 0, 'no buffer bound');
  run(['bindBufferBase', UNIFORM, 1, small]);
  assert.equal(draw('drawArrays', POINTS, 0, 1), 0);
  const { bytes } = driver.points[1]!.store;
  assert.deepEqual([...new Float32Array(bytes.buffer, 0, 3)], [1, 2, 0]);
  run(['bufferData', UNIFORM, new Float32Array(1), STATIC]);
  assert.equal(draw('drawArrays', POINTS, 0, 1), 0);
  assert.equal(run(['bufferSubData', UNIFORM, 4, new Uint8Array(4)]), VALUE, 'the room is not the page’s'); // prettier-ignore
  const large = c.buffer(UNIFORM, 64);
  assert.equal(run(['bindBufferRange', UNIFORM, 2, large, 8, 8]), VALUE);
  assert.equal(run(['bindBufferRange', UNIFORM, 2, large, -16, 8]), VALUE);
  assert.equal(run(['bindBufferRange', UNIFORM, 2, large, 48, 0]), VALUE);
  assert.equal(run(['bindBufferBase', UNIFORM, 4, large]), VALUE);
  assert.equal(run(['bindBufferRange', UNIFORM, 2, large, 48, 16]), 0);
  assert.equal(draw('drawArrays', POINTS, 0, 1), 0);
  run(['bufferData', UNIFORM, 16, STATIC]);
  assert.equal(draw('drawArrays', POINTS, 0, 1), OPERATION, 'its range went');
  run(['deleteBuffer', large], ['bindBufferBase', UNIFORM, 1, null]);
  assert.equal(draw('drawArrays', POINTS, 0, 1), 0);
});

test('of any calls a page makes, no draw reads past a buffer, and none within is turned down', () => {
  const seeds = Number(process.env.DRAW_SEEDS ?? 150);
  const start = Number(process.env.DRAW_FROM ?? 1);
  let [through, refused] = [0, 0];
  for (let seed = start; seed < start + seeds; seed += 1) {
    const random = mulberry32(seed);
    const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)]; // prettier-ignore
    const upTo = (n: number): number => Math.floor(random() * n);
    const version = pick([1, 2] as const);
    const c = context(version, pick([true, false]));
    const { driver, bounds, run } = c;
    const buffers: number[] = [];
    const arrays = [0];
    const targets = version === 1 ? [ARRAY, ELEMENTS] : [ARRAY, ELEMENTS, COPY_READ, COPY_WRITE, UNIFORM]; // prettier-ignore
    const data = (): unknown =>
      pick([
        () => upTo(80),
        () => new Float32Array(upTo(20)),
        () => Uint16Array.from({ length: upTo(16) }, () => pick([upTo(6), upTo(6), upTo(6), 0xffff, 40])), // prettier-ignore
        () => Uint8Array.from({ length: upTo(16) }, () => pick([upTo(6), 255])),
      ])();
    c.program(900, reads(0));
    c.program(901, version === 2 ? { ...reads(0, 1), blocks: 1 } : reads(0, 1));
    for (let step = 0; step < 120; step += 1) {
      const type = pick([UBYTE, USHORT, UINT]);
      const act = upTo(18);
      if (act === 0 && buffers.length < 6) {
        const made = driver.call('createBuffer') as number;
        bounds.buffer(made);
        buffers.push(made);
      } else if (act === 1 && version === 2 && arrays.length < 4) {
        arrays.push(c.vertexArray());
      } else if (act <= 3) {
        run(['bindBuffer', pick(targets), pick([...buffers, null])]);
      } else if (act <= 5) {
        run(['bufferData', pick(targets), data(), STATIC]);
      } else if (act === 6) {
        const part = Uint16Array.from({ length: upTo(4) }, () => upTo(6));
        run(['bufferSubData', pick(targets), upTo(30), part]);
      } else if (act === 7 && version === 2) {
        run(['copyBufferSubData', pick(targets), pick(targets), upTo(20), upTo(20), upTo(20)]); // prettier-ignore
      } else if (act === 8 && random() < 0.3 && buffers.length) {
        run(['deleteBuffer', buffers.splice(upTo(buffers.length), 1)[0]]);
      } else if (act === 9) {
        run(['bindVertexArray', pick(arrays)]);
      } else if (act === 10 && version === 2) {
        run([pick(['bindBufferBase', 'bindBufferRange']), UNIFORM, upTo(5), pick([...buffers, null]), upTo(4) * 16, 16]); // prettier-ignore
      } else if (act === 11) {
        run([pick(['enableVertexAttribArray', 'enableVertexAttribArray', 'disableVertexAttribArray']), upTo(3)]); // prettier-ignore
      } else if (act === 12) {
        run(['vertexAttribDivisor', upTo(3), upTo(3)]);
      } else if (act <= 14) {
        const at = upTo(3);
        const set = pointer(at, 1 + upTo(4), pick([0, 0, 4, 8, 12, 3]), pick([0, 0, 4, 8, 2]), pick([FLOAT, UBYTE, USHORT])); // prettier-ignore
        // with none bound it takes the attribute's buffer away, which is
        // WebGL's alone, and no driver is told of
        if (!run(set) && !driver.bound.get(ARRAY)) {
          driver.array.at[at].store = null;
        }
      } else if (act === 15) {
        run(['useProgram', pick([900, 901])]);
      }
      // a draw, as the driver would have it and as this side does
      const draw = pick([
        ['drawArrays', POINTS, upTo(3), upTo(8)],
        ['drawArraysInstanced', POINTS, upTo(3), upTo(8), upTo(5)],
        ['drawElements', pick([TRIANGLES, STRIP]), upTo(8), type, upTo(9)],
        ['drawElementsInstanced', TRIANGLES, upTo(8), type, upTo(9), upTo(5)],
      ] as [string, ...number[]][]);
      const before = driver.over;
      const why = `DRAW_FROM=${seed} DRAW_SEEDS=1, step ${step}: ${draw}`;
      const { drew } = driver;
      assert.equal(before, 0);
      const error = run(draw);
      assert.equal(driver.over, 0, `read past a buffer: ${why}`);
      if (driver.drew !== drew) {
        through += 1;
        continue;
      }
      refused += 1;
      // what the driver would have read of it, but for what is no overrun: no
      // indices bound, an offset between two, a range its buffer shrank under
      const elements = draw[0].startsWith('drawElements');
      const wide = { [UBYTE]: 1, [USHORT]: 2, [UINT]: 4 }[type]!;
      if (elements && (!driver.array.index || draw[4] % wide)) continue;
      if (driver.using!.blocks && error === OPERATION && driver.points.some((p) => p && p.offset + BLOCK > p.store.bytes.length)) continue; // prettier-ignore
      const restart = version === 1 && elements;
      // by the sizes the page gave: a buffer of a block's has room past its own
      const room = [...driver.arrays.values()]
        .flatMap((one) => one.at.map(({ store }) => store))
        .filter((store) => store && store.bytes.length >= BLOCK);
      const stores = new Map(room.map((store) => [store!, store!.bytes]));
      for (const [store, bytes] of stores) {
        store.bytes = bytes.slice(0, bytes.length - BLOCK);
      }
      driver.call(...draw);
      for (const [store, bytes] of stores) store.bytes = bytes;
      // indices that all start a primitive again are of no vertex, and are
      // turned down all the same where an instance is past its buffer
      const none = elements && !driver.last;
      if (!driver.over && !restart && !none) assert.fail(`turned down for nothing: ${why}`); // prettier-ignore
      driver.over = 0;
    }
  }
  assert.ok(through > seeds * 5 && refused > seeds * 5, `${through} drawn, ${refused} turned down`); // prettier-ignore
});
