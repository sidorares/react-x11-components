// What a page's WebGL draw reads, held to the buffers it has (WebGL 1, 6.6;
// WebGL 2, 4.1.1). GL leaves a draw past the end of a buffer undefined, and a
// driver may answer with whatever is there: another buffer's bytes, of
// another page's context where two share a process. So a draw whose vertices,
// indices or instances are not all in its buffers is an `INVALID_OPERATION`
// here, and no driver hears of it.
//
// That takes knowing what every buffer and vertex array holds, so each call
// that changes one comes through `DrawBounds.take`. What is kept is right only
// while the driver takes every call it was kept from: **a call a driver would
// turn down is turned down here first**, or this side goes by an attribute or
// a size that never came to be. A buffer is kept as an object and not by its
// name: one deleted while a vertex array holds it stays that array's, and a
// driver gives its name to the next.

/** A call of the driver's, by name. */
export type GLCall = (name: string, ...args: unknown[]) => unknown;

const INVALID_ENUM = 0x500;
const INVALID_VALUE = 0x501;
const INVALID_OPERATION = 0x502;
const OUT_OF_MEMORY = 0x505;
const ARRAY_BUFFER = 0x8892;
const ELEMENT_ARRAY_BUFFER = 0x8893;
const COPY_READ_BUFFER = 0x8f36;
const COPY_WRITE_BUFFER = 0x8f37;
const UNIFORM_BUFFER = 0x8a11;
const TRANSFORM_FEEDBACK_BUFFER = 0x8c8e;
const BUFFER_SIZE = 0x8764;
const STATIC_DRAW = 0x88e4;

/** Each target a buffer is bound to, and what asks which one is. A WebGL 1
 *  context has the first two. */
const BINDINGS = new Map([
  [ARRAY_BUFFER, 0x8894],
  [ELEMENT_ARRAY_BUFFER, 0x8895],
  [COPY_READ_BUFFER, 0x8f36],
  [COPY_WRITE_BUFFER, 0x8f37],
  [UNIFORM_BUFFER, 0x8a28],
  [TRANSFORM_FEEDBACK_BUFFER, 0x8c8f],
  [0x88eb, 0x88ed], // PIXEL_PACK_BUFFER
  [0x88ec, 0x88ef], // PIXEL_UNPACK_BUFFER
]);
/** STREAM, STATIC and DYNAMIC, each of DRAW, READ and COPY. */
const USAGES = new Set([
  0x88e0, 0x88e1, 0x88e2, 0x88e4, 0x88e5, 0x88e6, 0x88e8, 0x88e9, 0x88ea,
]);
/** A vertex component's bytes, by type. */
const COMPONENT: Record<number, number> = {
  0x1400: 1, // BYTE
  0x1401: 1, // UNSIGNED_BYTE
  0x1402: 2, // SHORT
  0x1403: 2, // UNSIGNED_SHORT
  0x1404: 4, // INT
  0x1405: 4, // UNSIGNED_INT
  0x1406: 4, // FLOAT
  0x140b: 2, // HALF_FLOAT
};
/** The two types that pack four components in as many bytes. */
const PACKED = new Set([0x8d9f, 0x8368]);
/** An index's bytes, by type. */
const INDEX: Record<number, 1 | 2 | 4> = { 0x1401: 1, 0x1403: 2, 0x1405: 4 };
/** How many locations a matrix attribute has: one a column. */
const COLUMNS: Record<number, number> = {
  0x8b5a: 2, // FLOAT_MAT2
  0x8b5b: 3,
  0x8b5c: 4,
  0x8b65: 2, // FLOAT_MAT2x3
  0x8b66: 2,
  0x8b67: 3, // FLOAT_MAT3x2
  0x8b68: 3,
  0x8b69: 4, // FLOAT_MAT4x2
  0x8b6a: 4,
};
const LINE_STRIP = 3;
const TRIANGLE_STRIP = 5;

interface BufferState {
  /** Its bytes, as the page gave them. */
  size: number;
  /** WebGL has a buffer hold indices or anything else, by what it is first
   *  bound as, and never both (WebGL 1, 6.1). */
  kind: 'new' | 'indices' | 'other';
  /** What it holds, but where it holds no indices. */
  data: Uint8Array | null;
  usage: number;
  /** The highest index of each range drawn since it was last written. */
  highest: Map<string, number>;
  /** Whether it has been bound for a uniform block, and so has room past its
   *  end for all a block may read (`_padded`). */
  uniform: boolean;
}
interface AttributeState {
  enabled: boolean;
  buffer: BufferState | null;
  /** Of one vertex. */
  bytes: number;
  stride: number;
  offset: number;
  divisor: number;
}
interface ArrayState {
  indices: BufferState | null;
  attributes: AttributeState[];
}
interface ProgramState {
  name: number;
  /** The attributes it reads, or null before it has linked. */
  reads: number[] | null;
  /** Whether it has a uniform block. */
  blocks: boolean;
  /** Whether it was linked since that was asked. */
  stale: boolean;
}

/** A whole number a driver takes as it is: none that 32 bits turn over. */
const whole = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0x7fffffff;
/** How many ranges of a buffer's indices are kept. */
const RANGES = 4096;

export class DrawBounds {
  /** The error of the last call `take` turned down, or 0. */
  error = 0;
  private readonly _buffers = new Map<number, BufferState>();
  private readonly _arrays = new Map<number, ArrayState>();
  private readonly _programs = new Map<number, ProgramState>();
  private readonly _most: number;
  private _array: ArrayState;
  private _bound: BufferState | null = null;
  private _program: ProgramState | null = null;
  /** The uniform buffers bound by index: null where the page has none. */
  private _uniforms: ({ buffer: BufferState; offset: number } | null)[] = [];
  /** A buffer of zeros for a block the page bound nothing for. */
  private _zeros = 0;
  private _block = 0;
  /** How many vertices and instances every attribute the program reads has,
   *  or null where something either turns on has changed. */
  private _has: { vertices: number; instances: number } | null = null;
  /** Where an index of all ones starts a primitive again. */
  private readonly _restarts: 'always' | 'strips' | 'never';

  constructor(
    private readonly _call: GLCall,
    private readonly _version: 1 | 2,
    /** WebGL's own vertex array: the name of what stands for it, or 0. */
    private readonly _default: number,
  ) {
    this._most = this._int(0x8869) || 16; // MAX_VERTEX_ATTRIBS
    this._array = this.vertexArray(_default);
    this._restarts = this._restart();
  }

  private _int(name: number): number {
    return Number(this._call('getIntegerv', name)) || 0;
  }

  /** WebGL 2 always restarts, which ES has a switch for. A desktop GL of 4.1,
   *  a Mac's, has no such switch and restarts the strips all the same; a list
   *  there reads the index as one. */
  private _restart(): 'always' | 'strips' | 'never' {
    if (this._version === 1) return 'never';
    for (let i = 0; i < 8 && this._call('getError'); i += 1);
    this._call('enable', 0x8d69); // PRIMITIVE_RESTART_FIXED_INDEX
    return this._call('getError') ? 'strips' : 'always';
  }

  // --- what the driver has just made -----------------------------------------

  buffer(name: number): void {
    this._buffers.set(name, {
      size: 0,
      kind: 'new',
      data: null,
      usage: STATIC_DRAW,
      highest: new Map(),
      uniform: false,
    });
  }

  vertexArray(name: number): ArrayState {
    const made: ArrayState = {
      indices: null,
      attributes: Array.from({ length: this._most }, () => ({
        enabled: false,
        buffer: null,
        bytes: 0,
        stride: 0,
        offset: 0,
        divisor: 0,
      })),
    };
    this._arrays.set(name, made);
    return made;
  }

  program(name: number): void {
    this._programs.set(name, { name, reads: null, blocks: false, stale: true });
  }

  // --- a page's calls ----------------------------------------------------------

  /** Whether a call was this side's: made, or turned down with `error`. */
  take(name: string, a: unknown[]): boolean {
    const does = CALLS[name];
    if (!does) return false;
    // numbers as Web IDL has them, so that this side and a driver go by the
    // same: a count of 3.5 is 3, and one left out is 0
    const args = a.map((v, i) =>
      typeof v === 'object' &&
      (v !== null || (name === 'bufferData' && i === 1))
        ? v
        : typeof v === 'boolean'
          ? v
          : Math.trunc(Number(v)) || 0,
    );
    this.error = does.call(this, args, name) || 0;
    return true;
  }

  /** The buffer bound to a target: the driver's word for all but the two a
   *  draw reads. */
  private _at(target: number): BufferState | null {
    if (target === ARRAY_BUFFER) return this._bound;
    if (target === ELEMENT_ARRAY_BUFFER) return this._array.indices;
    return this._buffers.get(this._int(BINDINGS.get(target)!)) ?? null;
  }

  private _isTarget(target: unknown): target is number {
    return this._version === 1
      ? target === ARRAY_BUFFER || target === ELEMENT_ARRAY_BUFFER
      : BINDINGS.has(target as number);
  }

  /** Whether a buffer may be bound to a target, which decides what it holds
   *  where nothing has. */
  private _holdsAt(buffer: BufferState, target: number): boolean {
    if (target === COPY_READ_BUFFER || target === COPY_WRITE_BUFFER)
      return true;
    const kind = target === ELEMENT_ARRAY_BUFFER ? 'indices' : 'other';
    if (buffer.kind === 'new') {
      buffer.kind = kind;
      if (kind === 'other') buffer.data = null;
    }
    return buffer.kind === kind;
  }

  bindBuffer([target, name]: unknown[]): number {
    if (!this._isTarget(target)) return INVALID_ENUM;
    const buffer = name ? this._buffers.get(name as number) : null;
    if (buffer === undefined) return INVALID_OPERATION;
    if (buffer && !this._holdsAt(buffer, target)) return INVALID_OPERATION;
    if (target === ARRAY_BUFFER) this._bound = buffer;
    else if (target === ELEMENT_ARRAY_BUFFER) this._array.indices = buffer;
    this._call('bindBuffer', target, name || 0);
    return 0;
  }

  bufferData([target, given, usage]: unknown[]): number {
    if (!this._isTarget(target) || !USAGES.has(usage as number)) {
      return INVALID_ENUM;
    }
    const buffer = this._at(target);
    if (!buffer) return INVALID_OPERATION;
    let bytes: Uint8Array;
    if (ArrayBuffer.isView(given)) {
      bytes = new Uint8Array(given.buffer, given.byteOffset, given.byteLength);
    } else {
      const size = Math.trunc(Number(given));
      if (given === null || !(size >= 0)) return INVALID_VALUE;
      if (!whole(size)) return OUT_OF_MEMORY;
      try {
        // what a page has not written is zeros, and not what was there
        bytes = new Uint8Array(size);
      } catch {
        return OUT_OF_MEMORY;
      }
    }
    buffer.usage = usage as number;
    this._store(buffer, target, bytes);
    return 0;
  }

  /** A buffer's bytes, given whole. */
  private _store(buffer: BufferState, target: number, bytes: Uint8Array): void {
    let given = bytes;
    if (buffer.uniform) {
      given = new Uint8Array(bytes.length + this._block);
      given.set(bytes);
    }
    this._call('bufferData', target, given, buffer.usage);
    // a driver with no room for it leaves the buffer undefined
    const has = Number(this._call('getBufferParameter', target, BUFFER_SIZE));
    const took = has === given.length;
    buffer.size = took ? bytes.length : 0;
    buffer.data = took && buffer.kind !== 'other' ? bytes : null;
    buffer.highest.clear();
    this._has = null;
  }

  bufferSubData([target, offset, given]: unknown[]): number {
    if (!this._isTarget(target)) return INVALID_ENUM;
    const buffer = this._at(target);
    if (!buffer) return INVALID_OPERATION;
    if (!ArrayBuffer.isView(given) || !whole(offset)) return INVALID_VALUE;
    if (offset + given.byteLength > buffer.size) return INVALID_VALUE;
    buffer.data?.set(
      new Uint8Array(given.buffer, given.byteOffset, given.byteLength),
      offset,
    );
    buffer.highest.clear();
    this._call('bufferSubData', target, offset, given);
    return 0;
  }

  copyBufferSubData([from, to, read, write, size]: unknown[]): number {
    if (!this._isTarget(from) || !this._isTarget(to)) return INVALID_ENUM;
    const source = this._at(from);
    const into = this._at(to);
    if (!source || !into) return INVALID_OPERATION;
    if (!whole(read) || !whole(write) || !whole(size)) return INVALID_VALUE;
    if (read + size > source.size || write + size > into.size) {
      return INVALID_VALUE;
    }
    if (source === into && Math.abs(read - write) < size) return INVALID_VALUE;
    // indices are copied from indices alone, or what they come to is not known
    if (into.data) {
      if (source.data) {
        into.data.set(source.data.subarray(read, read + size), write);
      } else if (into.kind === 'indices') {
        return INVALID_OPERATION;
      } else {
        into.kind = 'other';
        into.data = null;
      }
    } else if (source.kind === 'indices') {
      return INVALID_OPERATION;
    }
    into.highest.clear();
    this._call('copyBufferSubData', from, to, read, write, size);
    return 0;
  }

  deleteBuffer([name]: unknown[]): number {
    const buffer = this._buffers.get(name as number);
    if (!buffer) return 0;
    this._buffers.delete(name as number);
    // it goes from the vertex array bound now, and stays any other's
    if (this._bound === buffer) this._bound = null;
    if (this._array.indices === buffer) this._array.indices = null;
    for (const at of this._array.attributes) {
      if (at.buffer === buffer) at.buffer = null;
    }
    this._call('deleteBuffer', name);
    this._uniforms.forEach((bound, i) => {
      if (bound?.buffer === buffer) this._unbound(i);
    });
    this._has = null;
    return 0;
  }

  bindVertexArray([name]: unknown[]): number {
    const at = (name as number) || this._default;
    const array = this._arrays.get(at);
    if (!array) return INVALID_OPERATION;
    this._array = array;
    this._has = null;
    this._call('bindVertexArray', at);
    return 0;
  }

  deleteVertexArray([name]: unknown[]): number {
    const array = this._arrays.get(name as number);
    if (!array || name === this._default) return 0;
    if (this._array === array) this.bindVertexArray([0]);
    this._arrays.delete(name as number);
    this._call('deleteVertexArray', name);
    return 0;
  }

  vertexAttribPointer(a: unknown[], call: string): number {
    const whatever = call === 'vertexAttribIPointer';
    const [index, size, type] = a as number[];
    const [stride, offset] = a.slice(whatever ? 3 : 4) as number[];
    const at = this._array.attributes[index];
    if (!at || !(size >= 1 && size <= 4) || !whole(size)) return INVALID_VALUE;
    if (!whole(stride) || stride > 255 || !whole(offset)) return INVALID_VALUE;
    let part = COMPONENT[type];
    let bytes = part * size;
    if (this._version === 2 && !whatever && PACKED.has(type)) {
      if (size !== 4) return INVALID_OPERATION;
      part = bytes = 4;
    }
    // WebGL 1 has no whole numbers of four bytes, and no halves
    if (
      !part ||
      (whatever && (type === 0x1406 || type === 0x140b)) ||
      (this._version === 1 && [0x1404, 0x1405, 0x140b].includes(type))
    ) {
      return INVALID_ENUM;
    }
    if (stride % part || offset % part) return INVALID_OPERATION;
    if (!this._bound && offset) return INVALID_OPERATION;
    at.buffer = this._bound;
    at.bytes = bytes;
    at.stride = stride || bytes;
    at.offset = offset;
    this._has = null;
    // with no buffer bound an offset is an address, of 0 as much as another
    if (this._bound) this._call(call, ...a);
    return 0;
  }

  enableVertexAttribArray([index]: unknown[], call: string): number {
    const at = this._array.attributes[index as number];
    if (!at) return INVALID_VALUE;
    at.enabled = call === 'enableVertexAttribArray';
    this._has = null;
    this._call(call, index);
    return 0;
  }

  vertexAttribDivisor([index, divisor]: unknown[]): number {
    const at = this._array.attributes[index as number];
    if (!at || !whole(divisor)) return INVALID_VALUE;
    at.divisor = divisor;
    this._has = null;
    this._call('vertexAttribDivisor', index, divisor);
    return 0;
  }

  // --- programs ------------------------------------------------------------------

  linkProgram([name]: unknown[]): number {
    const program = this._programs.get(name as number);
    if (program) program.stale = true;
    if (program === this._program) this._has = null;
    this._call('linkProgram', name);
    return 0;
  }

  /** What a program reads, asked again where it has linked since. One in use
   *  goes on as it last linked where it fails to. */
  private _linked(program: ProgramState): boolean {
    if (!program.stale) return true;
    program.stale = false;
    const ask = (what: number): number =>
      Number(this._call('getProgramParameter', program.name, what)) || 0;
    if (!ask(0x8b82)) return program.reads !== null; // LINK_STATUS
    const reads: number[] = [];
    // ACTIVE_ATTRIBUTES
    for (let i = ask(0x8b89) - 1; i >= 0; i -= 1) {
      const found = this._call('getActiveAttrib', program.name, i) as {
        name: string;
        size: number;
        type: number;
      } | null;
      if (!found) continue;
      const at = Number(
        this._call('getAttribLocation', program.name, found.name),
      );
      // one of the shader's own, `gl_VertexID`, is read from nothing
      if (!(at >= 0)) continue;
      const wide = (COLUMNS[found.type] ?? 1) * Math.max(1, found.size);
      for (let n = 0; n < wide; n += 1) reads.push(at + n);
    }
    program.reads = reads;
    program.blocks = this._version === 2 && ask(0x8a36) > 0; // ACTIVE_UNIFORM_BLOCKS
    if (program.blocks) this._blocks();
    return true;
  }

  useProgram([name]: unknown[]): number {
    if (!name) {
      this._program = null;
    } else {
      const program = this._programs.get(name as number);
      if (!program) return INVALID_VALUE;
      const last = program.reads;
      // one not in use has nothing to go on with where it fails to link
      if (program.stale && program !== this._program) program.reads = null;
      if (!this._linked(program)) {
        program.stale = true;
        program.reads = last;
        return INVALID_OPERATION;
      }
      this._program = program;
    }
    this._has = null;
    this._call('useProgram', name || 0);
    return 0;
  }

  // --- uniform blocks --------------------------------------------------------------
  //
  // How large a block is the binding does not say, so a buffer bound for one
  // has as much past its end as the largest block there is: a short one reads
  // zeros there, where WebGL turns the draw down. A binding point with no
  // buffer has one of zeros.

  /** From the first program with a block in it: a page with none pays
   *  nothing. */
  private _blocks(): void {
    if (this._zeros) return;
    this._room();
    const was = this._int(BINDINGS.get(UNIFORM_BUFFER)!);
    this._zeros = this._call('createBuffer') as number;
    this._call('bindBuffer', UNIFORM_BUFFER, this._zeros);
    this._call(
      'bufferData',
      UNIFORM_BUFFER,
      new Uint8Array(this._block),
      STATIC_DRAW,
    );
    const points = this._int(0x8a2f); // MAX_UNIFORM_BUFFER_BINDINGS
    for (let i = 0; i < points; i += 1) {
      if (!this._uniforms[i]) this._unbound(i);
    }
    this._call('bindBuffer', UNIFORM_BUFFER, was);
  }

  private _room(): void {
    this._block ||= this._int(0x8a30) || 65536; // MAX_UNIFORM_BLOCK_SIZE
  }

  /** A binding point the page has nothing at. */
  private _unbound(index: number): void {
    this._uniforms[index] = null;
    if (!this._zeros) return;
    const was = this._int(BINDINGS.get(UNIFORM_BUFFER)!);
    this._call('bindBufferBase', UNIFORM_BUFFER, index, this._zeros);
    this._call('bindBuffer', UNIFORM_BUFFER, was);
  }

  /** A buffer with room past its end, what it holds copied over. */
  private _padded(name: number, buffer: BufferState): void {
    if (buffer.uniform) return;
    this._room();
    buffer.uniform = true;
    const read = this._int(BINDINGS.get(COPY_READ_BUFFER)!);
    const write = this._int(BINDINGS.get(COPY_WRITE_BUFFER)!);
    const { size } = buffer;
    const aside = this._call('createBuffer') as number;
    const copy = (from: number, to: number, room: number): void => {
      this._call('bindBuffer', COPY_READ_BUFFER, from);
      this._call('bindBuffer', COPY_WRITE_BUFFER, to);
      this._call(
        'bufferData',
        COPY_WRITE_BUFFER,
        new Uint8Array(room),
        buffer.usage,
      );
      if (!size) return;
      this._call(
        'copyBufferSubData',
        ...[COPY_READ_BUFFER, COPY_WRITE_BUFFER, 0, 0, size],
      );
    };
    if (size) copy(name, aside, size);
    copy(aside, name, size + this._block);
    this._call('bindBuffer', COPY_READ_BUFFER, read);
    this._call('bindBuffer', COPY_WRITE_BUFFER, write);
    this._call('deleteBuffer', aside);
  }

  bindBufferBase(a: unknown[], call: string): number {
    const [target, index, name, offset = 0, size] = a as number[];
    if (target !== UNIFORM_BUFFER && target !== TRANSFORM_FEEDBACK_BUFFER) {
      return INVALID_ENUM;
    }
    if (!whole(index)) return INVALID_VALUE;
    const buffer = name ? this._buffers.get(name) : null;
    if (buffer === undefined) return INVALID_OPERATION;
    if (buffer && !this._holdsAt(buffer, target)) return INVALID_OPERATION;
    if (buffer && call === 'bindBufferRange' && (!whole(offset) || !(size > 0)))
      return INVALID_VALUE;
    if (target === TRANSFORM_FEEDBACK_BUFFER) {
      // it writes no further than the buffer goes, which GL says it does
      this._call(call, ...a);
      return 0;
    }
    if (index >= this._int(0x8a2f)) return INVALID_VALUE;
    // UNIFORM_BUFFER_OFFSET_ALIGNMENT, or a driver leaves what was bound
    if (offset % (this._int(0x8a34) || 1)) return INVALID_VALUE;
    this._has = null;
    if (!buffer) {
      this._unbound(index);
      if (!this._zeros) this._call('bindBufferBase', target, index, 0);
      this._call('bindBuffer', target, 0);
      return 0;
    }
    this._padded(name, buffer);
    this._uniforms[index] = { buffer, offset };
    this._call(call, ...a);
    return 0;
  }

  // --- draws ---------------------------------------------------------------------------

  /** How many vertices and instances there are for all the program reads. */
  private _reach(program: ProgramState): {
    vertices: number;
    instances: number;
  } {
    const has = { vertices: Infinity, instances: Infinity };
    for (const index of program.reads!) {
      const at = this._array.attributes[index];
      if (!at?.enabled) continue;
      const past = at.buffer ? at.buffer.size - at.offset - at.bytes : -1;
      const holds = past < 0 ? 0 : Math.floor(past / at.stride) + 1;
      if (at.divisor) {
        has.instances = Math.min(has.instances, holds * at.divisor);
      } else {
        has.vertices = Math.min(has.vertices, holds);
      }
    }
    // a block past the end of what its buffer has come to hold
    if (
      program.blocks &&
      this._uniforms.some((b) => b && b.offset > b.buffer.size)
    ) {
      has.vertices = 0;
    }
    return has;
  }

  /** The error of a draw of `vertices` vertices, counted from the buffers'
   *  first, or 0. */
  private _fits(vertices: () => number, instances: number): number {
    const program = this._program;
    if (!program || !this._linked(program)) return INVALID_OPERATION;
    const has = (this._has ??= this._reach(program));
    if (instances > has.instances) return INVALID_OPERATION;
    if (has.vertices !== Infinity && vertices() > has.vertices) {
      return INVALID_OPERATION;
    }
    return 0;
  }

  drawArrays(a: unknown[], call: string): number {
    const [, first, count, instances = 1] = a;
    if (!whole(first) || !whole(count) || !whole(instances)) {
      return INVALID_VALUE;
    }
    if (first + count > 0x7fffffff) return INVALID_OPERATION;
    const error =
      count && instances ? this._fits(() => first + count, instances) : 0;
    if (!error) this._call(call, ...a);
    return error;
  }

  drawElements(a: unknown[], call: string): number {
    const [mode, count, type, offset, instances = 1] = a;
    if (!whole(count) || !whole(offset) || !whole(instances)) {
      return INVALID_VALUE;
    }
    const bytes = INDEX[type as number];
    if (!bytes) return INVALID_ENUM;
    const { indices } = this._array;
    if (!indices || offset % bytes) return INVALID_OPERATION;
    if (offset + count * bytes > indices.size) return INVALID_OPERATION;
    const error =
      count && instances
        ? this._fits(
            () => this._highest(indices, mode as number, bytes, offset, count),
            instances,
          )
        : 0;
    if (!error) this._call(call, ...a);
    return error;
  }

  /** Its `start` and `end` are the page's word for what its indices are, and
   *  a driver goes by them: it is drawn as one that says nothing of them. */
  drawRangeElements([mode, start, end, ...rest]: unknown[]): number {
    if (!((end as number) >= (start as number))) return INVALID_VALUE;
    return this.drawElements([mode, ...rest], 'drawElements');
  }

  /** How many vertices a range of indices is of: one past its highest. */
  private _highest(
    buffer: BufferState,
    mode: number,
    bytes: 1 | 2 | 4,
    offset: number,
    count: number,
  ): number {
    if (!buffer.data) return Infinity;
    const restarts =
      this._restarts === 'always' ||
      // a Mac's strips, of indices as they are: one of a byte is widened
      (this._restarts === 'strips' &&
        bytes > 1 &&
        (mode === LINE_STRIP || mode === TRIANGLE_STRIP));
    const key = `${offset} ${count} ${bytes} ${restarts}`;
    let highest = buffer.highest.get(key);
    if (highest === undefined) {
      highest = -1;
      const view = new { 1: Uint8Array, 2: Uint16Array, 4: Uint32Array }[bytes](
        buffer.data.buffer as ArrayBuffer,
        buffer.data.byteOffset + offset,
        count,
      );
      const ones = restarts ? 2 ** (bytes * 8) - 1 : -1;
      for (let i = 0; i < count; i += 1) {
        const index = view[i];
        if (index > highest && index !== ones) highest = index;
      }
      if (buffer.highest.size >= RANGES) buffer.highest.clear();
      buffer.highest.set(key, highest);
    }
    return highest + 1;
  }
}

type Does = (this: DrawBounds, a: unknown[], name: string) => number;
const P = DrawBounds.prototype;
/** What changes what a draw reads, and what draws. */
const CALLS: Record<string, Does | undefined> = Object.assign(
  Object.create(null) as Record<string, Does>,
  {
    bindBuffer: P.bindBuffer,
    bindBufferBase: P.bindBufferBase,
    bindBufferRange: P.bindBufferBase,
    bindVertexArray: P.bindVertexArray,
    bufferData: P.bufferData,
    bufferSubData: P.bufferSubData,
    copyBufferSubData: P.copyBufferSubData,
    deleteBuffer: P.deleteBuffer,
    deleteVertexArray: P.deleteVertexArray,
    disableVertexAttribArray: P.enableVertexAttribArray,
    drawArrays: P.drawArrays,
    drawArraysInstanced: P.drawArrays,
    drawElements: P.drawElements,
    drawElementsInstanced: P.drawElements,
    drawRangeElements: P.drawRangeElements,
    enableVertexAttribArray: P.enableVertexAttribArray,
    linkProgram: P.linkProgram,
    useProgram: P.useProgram,
    vertexAttribDivisor: P.vertexAttribDivisor,
    vertexAttribIPointer: P.vertexAttribPointer,
    vertexAttribPointer: P.vertexAttribPointer,
  },
);
