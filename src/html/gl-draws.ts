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
const FLOAT = 0x1406;
const HALF_FLOAT = 0x140b;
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
  /** The highest index of each range drawn since it was last written, and the
   *  last one asked for, which a mesh drawn whole asks for every time. */
  highest: Map<string, number>;
  last: { offset: number; count: number; kind: number; highest: number };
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
  /** How many vertices and instances every attribute `reader` reads has, as
   *  of `epoch`: one of -1 is to be asked again. */
  epoch: number;
  reader: ProgramState | null;
  vertices: number;
  instances: number;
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
/** What a call answers that the caller is to hand the driver, as it now is. */
const GO = -1;
/** How many ranges of a buffer's indices are kept. */
const RANGES = 4096;

/** A buffer written to: what its indices came to is to be asked again. */
function written(buffer: BufferState): void {
  buffer.highest.clear();
  buffer.last.count = -1;
}

/** The highest of some indices, but for `none`, or -1. Four at a time and as
 *  whole numbers of 32 bits, since a page that writes its indices at every
 *  frame has them all read here: one past 2^31 is below zero so, and says so
 *  in `all`. */
function highestOf(
  view: Uint8Array | Uint16Array | Uint32Array,
  none: number,
): number {
  const of =
    view instanceof Uint32Array
      ? new Int32Array(view.buffer, view.byteOffset, view.length)
      : view;
  const { length } = of;
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  let all = 0;
  let i = 0;
  for (const fours = length - (length % 4); i < fours; i += 4) {
    const p = of[i] | 0;
    const q = of[i + 1] | 0;
    const r = of[i + 2] | 0;
    const s = of[i + 3] | 0;
    a = p > a ? p : a;
    b = q > b ? q : b;
    c = r > c ? r : c;
    d = s > d ? s : d;
    all |= p | q | r | s;
  }
  for (; i < length; i += 1) {
    a = Math.max(a, of[i]);
    all |= of[i];
  }
  const highest = Math.max(a, b, c, d);
  if (all >= 0 && highest !== none) return highest;
  // one past 2^31, or one that starts a primitive again: each as it is
  let under = -1;
  for (const index of view) if (index !== none && index > under) under = index;
  return under;
}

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
  /** Moves with all that `_reach` turns on but the vertex array itself. */
  private _epoch = 0;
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
      last: { offset: 0, count: -1, kind: 0, highest: 0 },
      uniform: false,
    });
  }

  vertexArray(name: number): ArrayState {
    const made: ArrayState = {
      indices: null,
      epoch: -1,
      reader: null,
      vertices: 0,
      instances: 0,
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

  /** What becomes of a call: `'done'`, made here or turned down with `error`;
   *  `'go'`, the driver's to have with `a` as it is left; or none of these. */
  take(name: string, a: unknown[]): 'done' | 'go' | 'not ours' {
    this.error = 0;
    const does = CALLS.get(name);
    if (!does) return 'not ours';
    // numbers as Web IDL has them, so that this side and a driver go by the
    // same: a count of 3.5 is 3, and one left out is 0
    for (let i = 0; i < a.length; i += 1) {
      const v = a[i];
      if (
        typeof v === 'number' ? Number.isInteger(v) : typeof v === 'boolean'
      ) {
        continue;
      }
      if (typeof v === 'object' && (v || (i === 1 && name === 'bufferData'))) {
        continue;
      }
      a[i] = Math.trunc(Number(v)) || 0;
    }
    const error = does.call(this, a, name);
    if (error > 0) this.error = error;
    return error === GO ? 'go' : 'done';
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

  bindBuffer(a: unknown[]): number {
    const target = a[0];
    const name = a[1];
    if (!this._isTarget(target)) return INVALID_ENUM;
    const buffer = name ? this._buffers.get(name as number) : null;
    if (buffer === undefined) return INVALID_OPERATION;
    if (buffer && !this._holdsAt(buffer, target)) return INVALID_OPERATION;
    if (target === ARRAY_BUFFER) this._bound = buffer;
    else if (target === ELEMENT_ARRAY_BUFFER) this._array.indices = buffer;
    return GO;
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
    written(buffer);
    this._epoch += 1;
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
    written(buffer);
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
    written(into);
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
    this._epoch += 1;
    return 0;
  }

  bindVertexArray(a: unknown[]): number {
    const at = (a[0] as number) || this._default;
    const array = this._arrays.get(at);
    if (!array) return INVALID_OPERATION;
    this._array = array;
    a[0] = at;
    return GO;
  }

  deleteVertexArray([name]: unknown[]): number {
    const array = this._arrays.get(name as number);
    if (!array || name === this._default) return 0;
    if (this._array === array) {
      this._array = this._arrays.get(this._default)!;
      this._call('bindVertexArray', this._default);
    }
    this._arrays.delete(name as number);
    this._call('deleteVertexArray', name);
    return 0;
  }

  vertexAttribPointer(a: unknown[], call: string): number {
    const integers = call === 'vertexAttribIPointer';
    const at = this._array.attributes[a[0] as number];
    const size = a[1] as number;
    const type = a[2] as number;
    const stride = a[integers ? 3 : 4];
    const offset = a[integers ? 4 : 5];
    if (!at || !(size >= 1 && size <= 4)) return INVALID_VALUE;
    if (!whole(stride) || stride > 255 || !whole(offset)) return INVALID_VALUE;
    let part = COMPONENT[type];
    let bytes = part * size;
    if (type !== FLOAT) {
      if (this._version === 2 && !integers && PACKED.has(type)) {
        if (size !== 4) return INVALID_OPERATION;
        part = bytes = 4;
      }
      // WebGL 1 has no whole numbers of four bytes, and no halves
      const two = part === 4 || type === HALF_FLOAT;
      if (!part || (two && this._version === 1)) return INVALID_ENUM;
    }
    if (integers && (type === FLOAT || type === HALF_FLOAT)) {
      return INVALID_ENUM;
    }
    if (stride % part || offset % part) return INVALID_OPERATION;
    if (!this._bound && offset) return INVALID_OPERATION;
    at.buffer = this._bound;
    at.bytes = bytes;
    at.stride = stride || bytes;
    at.offset = offset;
    this._array.epoch = -1;
    // with no buffer bound an offset is an address, of 0 as much as another
    return this._bound ? GO : 0;
  }

  enableVertexAttribArray([index]: unknown[], call: string): number {
    const at = this._array.attributes[index as number];
    if (!at) return INVALID_VALUE;
    at.enabled = call === 'enableVertexAttribArray';
    this._array.epoch = -1;
    return GO;
  }

  vertexAttribDivisor([index, divisor]: unknown[]): number {
    const at = this._array.attributes[index as number];
    if (!at || !whole(divisor)) return INVALID_VALUE;
    at.divisor = divisor;
    this._array.epoch = -1;
    return GO;
  }

  // --- programs ------------------------------------------------------------------

  linkProgram([name]: unknown[]): number {
    const program = this._programs.get(name as number);
    if (program) program.stale = true;
    this._epoch += 1;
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
    this._epoch += 1;
    return GO;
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
    this._epoch += 1;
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

  /** Works out how many vertices and instances there are for all a program
   *  reads. */
  private _reach(program: ProgramState, array: ArrayState): void {
    let vertices = Infinity;
    let instances = Infinity;
    for (const index of program.reads!) {
      const at = array.attributes[index];
      if (!at?.enabled) continue;
      const past = at.buffer ? at.buffer.size - at.offset - at.bytes : -1;
      const holds = past < 0 ? 0 : Math.floor(past / at.stride) + 1;
      if (at.divisor) instances = Math.min(instances, holds * at.divisor);
      else vertices = Math.min(vertices, holds);
    }
    // a block past the end of what its buffer has come to hold
    if (
      program.blocks &&
      this._uniforms.some((b) => b && b.offset > b.buffer.size)
    ) {
      vertices = 0;
    }
    array.vertices = vertices;
    array.instances = instances;
    array.reader = program;
    array.epoch = this._epoch;
  }

  /** The vertex array a draw reads, with what it holds for the program in use
   *  worked out, or null where there is none in use. */
  private _reading(): ArrayState | null {
    const program = this._program;
    if (!program || (program.stale && !this._linked(program))) return null;
    const array = this._array;
    if (array.epoch !== this._epoch || array.reader !== program) {
      this._reach(program, array);
    }
    return array;
  }

  drawArrays(a: unknown[]): number {
    const first = a[1];
    const count = a[2];
    const instances = a.length > 3 ? a[3] : 1;
    if (!whole(first) || !whole(count) || !whole(instances)) {
      return INVALID_VALUE;
    }
    if (first + count > 0x7fffffff) return INVALID_OPERATION;
    if (!count || !instances) return GO;
    const has = this._reading();
    return has && first + count <= has.vertices && instances <= has.instances
      ? GO
      : INVALID_OPERATION;
  }

  drawElements(a: unknown[]): number {
    const count = a[1];
    const offset = a[3];
    const instances = a.length > 4 ? a[4] : 1;
    if (!whole(count) || !whole(offset) || !whole(instances)) {
      return INVALID_VALUE;
    }
    const bytes = INDEX[a[2] as number];
    if (!bytes) return INVALID_ENUM;
    const { indices } = this._array;
    if (!indices || offset % bytes) return INVALID_OPERATION;
    if (offset + count * bytes > indices.size) return INVALID_OPERATION;
    if (!count || !instances) return GO;
    const has = this._reading();
    if (!has || instances > has.instances) return INVALID_OPERATION;
    return has.vertices === Infinity ||
      this._highest(indices, a[0] as number, bytes, offset, count) <=
        has.vertices
      ? GO
      : INVALID_OPERATION;
  }

  /** Its `start` and `end` are the page's word for what its indices are, and
   *  a driver goes by them: it is drawn as one that says nothing of them. */
  drawRangeElements([mode, start, end, ...rest]: unknown[]): number {
    if (!((end as number) >= (start as number))) return INVALID_VALUE;
    const error = this.drawElements([mode, ...rest]);
    if (error !== GO) return error;
    this._call('drawElements', mode, ...rest);
    return 0;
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
    const kind = restarts ? -bytes : bytes;
    const { last } = buffer;
    if (last.offset === offset && last.count === count && last.kind === kind) {
      return last.highest;
    }
    const key = `${offset} ${count} ${kind}`;
    let highest = buffer.highest.get(key);
    if (highest === undefined) {
      const view = new { 1: Uint8Array, 2: Uint16Array, 4: Uint32Array }[bytes](
        buffer.data.buffer as ArrayBuffer,
        buffer.data.byteOffset + offset,
        count,
      );
      highest = highestOf(view, restarts ? 2 ** (bytes * 8) - 1 : -1) + 1;
      if (buffer.highest.size >= RANGES) buffer.highest.clear();
      buffer.highest.set(key, highest);
    }
    buffer.last = { offset, count, kind, highest };
    return highest;
  }
}

type Does = (this: DrawBounds, a: unknown[], name: string) => number;
const P = DrawBounds.prototype;
/** What changes what a draw reads, and what draws. */
const CALLS = new Map<string, Does>(
  Object.entries({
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
  }),
);
