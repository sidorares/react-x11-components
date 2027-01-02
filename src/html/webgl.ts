// A page's WebGL on a real GPU: the seam a page's contexts draw through
// (`HtmlScripts.webgl`), and `gpuWebGL`, which is x11-dri's windowless GL
// behind it. Nothing here runs unless a host hands it in; with none a context
// keeps its state and draws nothing (`scripts/webgl.ts`).
//
// **A context draws in the page's process and is read back into its canvas.**
// A `<glarea>` is a surface over the window, so everything a document paints
// after the canvas would have to go over it, and a page's fluid or glow is
// usually under its text; a canvas's pixels are drawn where the document paints
// the canvas, as a 2d one's are (`canvasPut`). So each context has a GL context
// of its own that no window knows of, whose default framebuffer is one this
// makes, and what was drawn is read out as the document paints it (`present`,
// from `PageContexts.settle`): a canvas nobody can see costs no read.
//
// **`x11-dri` is optional, its types are ours, and it is asked for by a name
// the compiler cannot see**, as `quico.ts` and `werift.ts` have theirs: an app
// that did not install it can still type-check against this package, and
// `gpuWebGL` answers null. It is core's optional dependency, so an app that
// has `<glarea>` has it.
//
// **This gives a page the driver, which a browser does not.** Chrome hands
// WebGL to ANGLE, which validates every call and rewrites every shader. What a
// page's calls read and write is held here to what is the page's: uploads and
// reads to their arrays (`gl-bounds.ts`), draws to their buffers
// (`gl-draws.ts`), storage to what was written (`gl-zeros.ts`), and a shader's
// indexes to what they index (`glsl-bounds.ts`). The rest is the driver's: a
// shader that hangs is not stopped, and one that crashes a driver's compiler
// takes the process down. A host that hands this in is trusting the pages it
// shows with that much, and at worst a page takes down its own process, which
// is a tab in the example browser.

import { pixelReach } from './gl-bounds.js';
import {
  ZeroedStorage,
  compressedSize,
  isCompressed,
  storesFormat,
} from './gl-zeros.js';
import type { PixelLayout } from './gl-bounds.js';
import { DrawBounds } from './gl-draws.js';
import { boundShader } from './glsl-bounds.js';
import type { GlslEnvironment } from './glsl-bounds.js';
import { discardFrame, keepFrame, peekFrame } from './frame-store.js';

declare const Buffer: {
  from(text: string, encoding: 'base64'): Uint8Array;
  from(
    buffer: ArrayBufferLike,
    offset?: number,
    length?: number,
  ): Uint8Array & { toString(encoding: 'base64'): string };
};

/** What a page's context asked for. */
export interface HtmlGLOptions {
  /** WebGL's version: 2 is ES 3.0's. */
  version: 1 | 2;
  width: number;
  height: number;
  alpha: boolean;
  depth: boolean;
  stencil: boolean;
  antialias: boolean;
  premultipliedAlpha: boolean;
}

/** One call: its name, and its arguments as `scripts/webgl.ts` writes them.
 *  An object is `['o', number]`, the number the page's context gave it; bytes
 *  are `['b', view, base64]`; a plain array is `['a', …]`. */
export type HtmlGLCommand = [string, ...unknown[]];

/** A context that draws. */
export interface HtmlGLContext {
  /** Runs the calls in order, and answers what the last one came to. */
  run(commands: HtmlGLCommand[]): unknown;
  /** The drawing buffer takes a new size, and is cleared. */
  resize(width: number, height: number): void;
  /** As `run`, where nothing is asked of what it came to: a context a thread
   *  away posts the calls and goes on, since each one asked and slept on is a
   *  round trip. Absent where `run` is as cheap. */
  post?(commands: HtmlGLCommand[]): void;
  /** What has been drawn, as straight RGBA with its top row first. */
  present(into: Uint8ClampedArray): void;
  /** What has been drawn, kept where the pixels will be taken from
   *  (`frame-store.ts`), and its number: a frame is handed to a canvas as
   *  that, where `present` copies it to wherever the caller is. Absent where
   *  a context cannot keep one. */
  snapshot?(): { id: number; width: number; height: number } | null;
  /** A kept frame no one will take, let go. */
  discard?(id: number): void;
  /** A kept frame's pixels, which stay kept: a read of one that something
   *  other than a canvas is to hold. */
  frameData?(id: number): Uint8ClampedArray | null;
  /** A finished frame of a layer's framebuffer (`xrFramebuffer`), by the
   *  number the page gave it, for a headset (`src/html/webxr.ts`). Absent
   *  where a context keeps none. */
  layer?(object: number): {
    /** Where it is on the GPU, for whoever shows it to look up. */
    surface: { kind: 'iosurface'; id: number } | null;
    /** Its pixels, straight RGBA with the top row first. */
    read(): Uint8ClampedArray;
  } | null;
  /** The extensions `getExtension` finds. */
  extensions: readonly string[];
  dispose(): void;
}

/** What makes them. */
export interface HtmlWebGL {
  /** A context, or null where there is none to be had, which leaves the
   *  page one that draws nothing. */
  open(options: HtmlGLOptions): HtmlGLContext | null;
}

// --- x11-dri, as far as this reads it --------------------------------------

type GLName = number;
type Bytes = Uint8Array | Float32Array | Int32Array | Uint32Array | Uint16Array;

interface DriGL extends Record<string, unknown> {
  [name: string]: unknown;
}

/** The constants read here, by value: `gl`'s are the same, and a page's are
 *  WebGL's, which are ES's. */
const GL = {
  WAIT_FAILED: 0x911d,
  INVALID_VALUE: 0x501,
  TEXTURE_CUBE_MAP: 0x8513,
  PACK_ROW_LENGTH: 0xd02,
  PACK_SKIP_ROWS: 0xd03,
  PACK_SKIP_PIXELS: 0xd04,
  PACK_ALIGNMENT: 0xd05,
  PIXEL_PACK_BUFFER: 0x88eb,
  PIXEL_PACK_BUFFER_BINDING: 0x88ed,
  PIXEL_UNPACK_BUFFER_BINDING: 0x88ef,
  INVALID_ENUM: 0x500,
  UNPACK_ROW_LENGTH: 0xcf2,
  UNPACK_SKIP_ROWS: 0xcf3,
  UNPACK_SKIP_PIXELS: 0xcf4,
  UNPACK_ALIGNMENT: 0xcf5,
  UNPACK_SKIP_IMAGES: 0x806d,
  UNPACK_IMAGE_HEIGHT: 0x806e,
  INVALID_OPERATION: 0x502,
  TEXTURE_SWIZZLE_R: 0x8e42,
  FRAMEBUFFER: 0x8d40,
  READ_FRAMEBUFFER: 0x8ca8,
  DRAW_FRAMEBUFFER: 0x8ca9,
  RENDERBUFFER: 0x8d41,
  COLOR_ATTACHMENT0: 0x8ce0,
  DEPTH_STENCIL_ATTACHMENT: 0x821a,
  DEPTH_ATTACHMENT: 0x8d00,
  RGBA8: 0x8058,
  RGB8: 0x8051,
  DEPTH24_STENCIL8: 0x88f0,
  DEPTH_COMPONENT24: 0x81a6,
  RGBA: 0x1908,
  UNSIGNED_BYTE: 0x1401,
  COLOR_BUFFER_BIT: 0x4000,
  DEPTH_BUFFER_BIT: 0x100,
  STENCIL_BUFFER_BIT: 0x400,
  NEAREST: 0x2600,
  SCISSOR_TEST: 0xc11,
  BACK: 0x405,
  COMPILE_STATUS: 0x8b81,
  SHADER_TYPE: 0x8b4f,
  LINK_STATUS: 0x8b82,
  DELETE_STATUS: 0x8b80,
  VALIDATE_STATUS: 0x8b83,
  VERTEX_PROGRAM_POINT_SIZE: 0x8642,
  ARRAY_BUFFER: 0x8892,
  /** Where a page's own `pixelStorei` names begin: `UNPACK_FLIP_Y_WEBGL`
   *  and its kin, which no GL has. */
  WEBGL_PIXEL_STORE: 0x9240,
};

/** What hands a driver an address and a size of the page's. */
const SIZED = new Set([
  'texImage2D',
  'texSubImage2D',
  'texImage3D',
  'texSubImage3D',
  'texStorage2D',
  'texStorage3D',
  'renderbufferStorage',
  'renderbufferStorageMultisample',
  'readPixels',
]);

/** The layout of a read into an array of just its size. */
const TIGHT: [number, number][] = [
  [GL.PACK_ALIGNMENT, 4],
  [GL.PACK_ROW_LENGTH, 0],
  [GL.PACK_SKIP_PIXELS, 0],
  [GL.PACK_SKIP_ROWS, 0],
];

const ASKS = /^(?:get|is[A-Z])/;
/** What of a page's asks a driver something, and what makes a thing that
 *  starts so: any other `get` or `is` writes what it finds where the binding
 *  has room for one, and no page's facade sends it. */
const ANSWERS = new Set([
  'getActiveAttrib',
  'getActiveUniform',
  'getAttribLocation',
  'getError',
  'getProgramInfoLog',
  'getProgramParameter',
  'getShaderInfoLog',
  'getShaderParameter',
  'getSyncParameter',
  'getUniformLocation',
]);

/** What a core profile has for the formats it lost: the format and sized
 *  internal format to upload as, and the swizzle (r, g, b, a) that makes a
 *  sampler read them as the legacy format did. 0 and 1 are `ZERO` and `ONE`,
 *  0x1903 and 0x1904 the red and green channels. */
const LEGACY_FORMATS: Record<
  number,
  { format: number; internal: number; swizzle: number[] }
> = {
  // ALPHA: no colour, and the one channel is alpha
  0x1906: { format: 0x1903, internal: 0x8229, swizzle: [0, 0, 0, 0x1903] },
  // LUMINANCE: the one channel is grey, and opaque
  0x1909: {
    format: 0x1903,
    internal: 0x8229,
    swizzle: [0x1903, 0x1903, 0x1903, 1],
  },
  // LUMINANCE_ALPHA: grey, and alpha
  0x190a: {
    format: 0x8227,
    internal: 0x822b,
    swizzle: [0x1903, 0x1903, 0x1903, 0x1904],
  },
};

/** How many samples `antialias` asks for: what Chrome's default comes to. */
const SAMPLES = 4;

const VIEWS: Record<string, (b: ArrayBuffer, n: number) => Bytes> = {
  Uint8Array: (b, n) => new Uint8Array(b, 0, n),
  Uint8ClampedArray: (b, n) => new Uint8Array(b, 0, n),
  Int8Array: (b, n) => new Uint8Array(b, 0, n),
  Float32Array: (b, n) => new Float32Array(b, 0, n >> 2),
  Int32Array: (b, n) => new Int32Array(b, 0, n >> 2),
  Uint32Array: (b, n) => new Uint32Array(b, 0, n >> 2),
  Int16Array: (b, n) => new Uint16Array(b, 0, n >> 1),
  Uint16Array: (b, n) => new Uint16Array(b, 0, n >> 1),
};

/** Base64 as a view of its kind, on memory of its own: a view of the
 *  runtime's pooled `Buffer` is at an offset no `Float32Array` can start at. */
function bytesOf(view: string, base64: string): Bytes {
  const data = Buffer.from(base64, 'base64');
  const whole = new ArrayBuffer(data.length);
  new Uint8Array(whole).set(data);
  return (VIEWS[view] ?? VIEWS.Uint8Array)(whole, data.length);
}

/**
 * GLSL as a desktop context takes it. ES 1.00 goes as it is: x11-dri puts the
 * `#version 100` a core profile asks for on it, and ARB_ES2_compatibility does
 * the rest. ES 3.00 has no such door on a Mac, which has no
 * ARB_ES3_compatibility, so it is said as GLSL 4.10, which reads all but a
 * few of the same words.
 */
export function desktopGlsl(source: string, core: boolean): string {
  if (!core) return source;
  const ES3 = /^(\s*(?:\/\/[^\n]*\n\s*)*)#version\s+300\s+es\b/;
  if (!ES3.test(source)) return source;
  return source.replace(ES3, '$1#version 410 core');
}

/** What `__VERSION__` may be, on the GLs a page's contexts are made on. */
const VERSIONS = [
  100, 300, 310, 320, 410, 150, 330, 400, 420, 430, 440, 450, 460,
];

/** Exported for a test to run over a GL of its own. */
export class GpuContext implements HtmlGLContext {
  readonly extensions: readonly string[];
  private readonly _names = new Map<number, GLName>();
  private _fbo = 0;
  private _resolve = 0;
  private _storage: GLName[] = [];
  private _width: number;
  private _height: number;
  private _read: Uint8Array;
  /** What the page has bound, which `present` has to put back. */
  private _drawBound = 0;
  /** An error of this side's, for a call no driver was handed. */
  private _error = 0;
  private _readBound = 0;
  /** What the driver defines, by what it was asked. */
  private readonly _defined = new Map<string, ReturnType<GlslEnvironment>>();
  /** The shaders whose source this side did not read, and why. */
  private readonly _refused = new Map<number, { log: string; told: boolean }>();
  /** What the page's draws read, held to its buffers. */
  private readonly _draws: DrawBounds;
  /** What a page makes and does not write, cleared. */
  private readonly _zeros = new ZeroedStorage((name, ...args) =>
    this._call(name, ...args),
  );
  /** What stands for WebGL's default vertex array, where GL has none. */
  private _vertexArray = 0;
  /** A framebuffer the drawing buffer is turned over into to be read
   *  (`_flipInto`), made as it is first read and again at a new size. */
  private _flip: { fbo: GLName; color: GLName } | null = null;
  /** What a headset's layers are drawn in, by the page's number for each. */
  private readonly _layers = new Map<number, Layer>();

  constructor(
    private readonly _gl: DriGL,
    private readonly _current: () => void,
    private readonly _destroy: () => void,
    private readonly _core: boolean,
    private readonly _options: HtmlGLOptions,
    /** A framebuffer another process may find, where this GL makes them. */
    private readonly _target:
      ((width: number, height: number) => SharedTarget) | null = null,
  ) {
    this._width = Math.max(1, _options.width);
    this._height = Math.max(1, _options.height);
    this._read = new Uint8Array(this._width * this._height * 4);
    this._current();
    const driver = this._call('getSupportedExtensions');
    this.extensions = [
      ...(_options.version === 2 ? EXTENSIONS_2 : EXTENSIONS_1),
      ...(Array.isArray(driver) &&
      driver.includes('GL_EXT_texture_compression_s3tc')
        ? [S3TC]
        : []),
    ];
    this._framebuffers();
    // WebGL starts at the size of its drawing buffer, where a context with
    // no window starts at nothing, and a page that never says draws nothing
    this._call('viewport', 0, 0, this._width, this._height);
    this._call('scissor', 0, 0, this._width, this._height);
    // `gl_PointSize` is written by a shader in ES, and only where this is on
    // in a desktop context; and WebGL has a default vertex array, where a
    // core profile has none to bind, and every attribute and every draw with
    // none bound is an error that leaves nothing drawn
    if (this._core) {
      this._call('enable', GL.VERTEX_PROGRAM_POINT_SIZE);
      this._vertexArray = this._call('createVertexArray') as GLName;
      this._call('bindVertexArray', this._vertexArray);
    }
    this._draws = new DrawBounds(
      (name, ...args) => this._call(name, ...args),
      _options.version,
      this._vertexArray,
    );
  }

  /** What the driver has of the names a shader's source does not define, for
   *  its kind and the version it is compiled as. */
  private _defines(shader: number): GlslEnvironment {
    const kind = this._call('getShaderParameter', shader, GL.SHADER_TYPE);
    return (name, language) => {
      const key = `${kind} ${language} ${name}`;
      const known = this._defined.get(key);
      if (known !== undefined) return known;
      const says = (line: string): boolean =>
        this._compiles(kind as number, language, `${line}\n#error\n#endif`);
      const defined = says(`#ifndef ${name}`);
      const version = name === '__VERSION__';
      const value =
        defined || version
          ? ((version ? VERSIONS : [1]).find((n) =>
              says(`#if ${name} != ${n}`),
            ) ?? NaN)
          : null;
      const found = { defined, value };
      // a page has as many names to ask of as it likes
      if (this._defined.size > 1000) this._defined.clear();
      this._defined.set(key, found);
      return found;
    };
  }

  private _compiles(kind: number, version: number, lines: string): boolean {
    const gl = (name: string, ...a: unknown[]): unknown =>
      this._call(name, ...a);
    const shader = gl('createShader', kind);
    const source = `${version === 300 ? '#version 300 es\n' : ''}${lines}\nvoid main(){}`;
    gl('shaderSource', shader, desktopGlsl(source, this._core));
    gl('compileShader', shader);
    const done = !!gl('getShaderParameter', shader, GL.COMPILE_STATUS);
    gl('deleteShader', shader);
    return done;
  }

  private _call(name: string, ...args: unknown[]): unknown {
    const fn = this._gl[name] as ((...a: unknown[]) => unknown) | undefined;
    return typeof fn === 'function' ? fn.apply(this._gl, args) : undefined;
  }

  /** The default framebuffer WebGL has and a windowless context does not:
   *  multisampled where the page asked, with what resolves it beside it. */
  private _framebuffers(): void {
    const { alpha, depth, stencil, antialias } = this._options;
    const gl = (name: string, ...a: unknown[]): number =>
      this._call(name, ...a) as number;
    if (this._flip) {
      gl('deleteFramebuffer', this._flip.fbo);
      gl('deleteRenderbuffer', this._flip.color);
      this._flip = null;
    }
    for (const name of this._storage) gl('deleteRenderbuffer', name);
    this._storage = [];
    if (this._fbo) gl('deleteFramebuffer', this._fbo);
    if (this._resolve) gl('deleteFramebuffer', this._resolve);
    const storage = (format: number): GLName => {
      const name = gl('createRenderbuffer');
      gl('bindRenderbuffer', GL.RENDERBUFFER, name);
      if (antialias) {
        gl(
          'renderbufferStorageMultisample',
          GL.RENDERBUFFER,
          SAMPLES,
          format,
          this._width,
          this._height,
        );
      } else {
        gl(
          'renderbufferStorage',
          GL.RENDERBUFFER,
          format,
          this._width,
          this._height,
        );
      }
      this._storage.push(name);
      return name;
    };
    this._fbo = gl('createFramebuffer');
    gl('bindFramebuffer', GL.FRAMEBUFFER, this._fbo);
    gl(
      'framebufferRenderbuffer',
      GL.FRAMEBUFFER,
      GL.COLOR_ATTACHMENT0,
      GL.RENDERBUFFER,
      storage(alpha ? GL.RGBA8 : GL.RGB8),
    );
    if (depth || stencil) {
      gl(
        'framebufferRenderbuffer',
        GL.FRAMEBUFFER,
        stencil ? GL.DEPTH_STENCIL_ATTACHMENT : GL.DEPTH_ATTACHMENT,
        GL.RENDERBUFFER,
        storage(stencil ? GL.DEPTH24_STENCIL8 : GL.DEPTH_COMPONENT24),
      );
    }
    this._resolve = 0;
    if (antialias) {
      const color = gl('createRenderbuffer');
      gl('bindRenderbuffer', GL.RENDERBUFFER, color);
      // the format of what it resolves: a blit out of a multisampled buffer
      // into another format is an error, and leaves what it was
      gl(
        'renderbufferStorage',
        GL.RENDERBUFFER,
        alpha ? GL.RGBA8 : GL.RGB8,
        this._width,
        this._height,
      );
      this._storage.push(color);
      this._resolve = gl('createFramebuffer');
      gl('bindFramebuffer', GL.FRAMEBUFFER, this._resolve);
      gl(
        'framebufferRenderbuffer',
        GL.FRAMEBUFFER,
        GL.COLOR_ATTACHMENT0,
        GL.RENDERBUFFER,
        color,
      );
    }
    gl('bindFramebuffer', GL.FRAMEBUFFER, this._fbo);
    gl('bindRenderbuffer', GL.RENDERBUFFER, 0);
    this._drawBound = this._fbo;
    this._readBound = this._fbo;
    gl('clearColor', 0, 0, 0, 0);
    gl(
      'clear',
      GL.COLOR_BUFFER_BIT | GL.DEPTH_BUFFER_BIT | GL.STENCIL_BUFFER_BIT,
    );
  }

  resize(width: number, height: number): void {
    this._current();
    this._width = Math.max(1, width);
    this._height = Math.max(1, height);
    this._read = new Uint8Array(this._width * this._height * 4);
    this._framebuffers();
  }

  /** An argument as `scripts/webgl.ts` wrote it. */
  private _argument(arg: unknown): unknown {
    if (!Array.isArray(arg)) return arg;
    if (arg[0] === 'o') return this._names.get(arg[1] as number) ?? 0;
    if (arg[0] === 'b') return bytesOf(arg[1] as string, arg[2] as string);
    if (arg[0] === 'a') return arg.slice(1);
    return arg;
  }

  run(commands: HtmlGLCommand[]): unknown {
    this._current();
    let answer: unknown;
    let drew = false;
    for (const [name, ...args] of commands) {
      answer = this._command(name, args.map(this._argument, this));
      if (!drew && (name.startsWith('draw') || name === 'fenceSync')) {
        drew = true;
      }
    }
    // a browser flushes what a task drew as the task ends. A fence the page
    // polls (`getSyncParameter`) is signaled only once its commands have been
    // sent to the GPU, and with no flush they waited for the next read of the
    // frame: a panel's frames came in bursts, smooth and then slow.
    if (drew) this._call('flush');
    return answer;
  }

  private _command(name: string, a: unknown[]): unknown {
    // most of a frame is these, so what is the driver's goes to it from here
    const taken = this._draws.take(name, a);
    if (taken !== 'not ours') {
      if (taken === 'go') return this._call(name, ...a);
      this._error ||= this._draws.error;
      return undefined;
    }
    if (ASKS.test(name) && !ANSWERS.has(name)) return undefined;
    // a size is compared as the number the binding hands a driver
    if (SIZED.has(name)) {
      a = a.map((v) => (typeof v === 'object' ? v : Number(v) | 0));
    }
    switch (name) {
      case 'getError': {
        const error = this._error;
        this._error = 0;
        return error || this._call(name);
      }
      case 'texImage3D':
        if (!this._holds(a, 3, 3)) return undefined;
        return this._stored(a[9], name, a, () =>
          this._zeros.texture(
            a[0] as number,
            a[2] as number,
            {
              width: a[3] as number,
              height: a[4] as number,
              depth: a[5] as number,
            },
            a[1] as number,
            1,
            [a[7] as number, a[8] as number],
          ),
        );
      case 'texSubImage3D':
        return this._holds(a, 5, 3) ? this._call(name, ...a) : undefined;
      case 'createBuffer':
      case 'createFramebuffer':
      case 'createProgram':
      case 'createRenderbuffer':
      case 'createTexture':
      case 'createVertexArray':
      case 'createQuery': {
        // the page numbered it: the first argument is that number as written
        const made = this._call(name) as GLName;
        this._names.set(a[0] as number, made);
        if (name === 'createBuffer') this._draws.buffer(made);
        else if (name === 'createProgram') this._draws.program(made);
        else if (name === 'createVertexArray') this._draws.vertexArray(made);
        return undefined;
      }
      case 'xrFramebuffer':
        this._layerMade(a[0] as number, JSON.parse(a[1] as string));
        return undefined;
      case 'getSyncParameter':
      case 'clientWaitSync':
        // a sync object deleted or unknown is an error value in WebGL, where
        // the driver's binding throws
        try {
          return this._call(name, ...a);
        } catch {
          return name === 'clientWaitSync' ? GL.WAIT_FAILED : null;
        }
      case 'fenceSync':
        // the page numbered it, as it did a buffer: what it waits on is the
        // GPU's, which the glass of rida.dev limits its frames in flight by
        this._names.set(a[0] as number, this._call(name, a[1], a[2]) as GLName);
        return undefined;
      case 'createShader':
        this._names.set(a[0] as number, this._call(name, a[1]) as GLName);
        return undefined;
      case 'shaderSource': {
        const shader = a[0] as number;
        const source = `${a[1]}`;
        const made = boundShader(source, this._defines(shader));
        if ('source' in made) {
          this._refused.delete(shader);
          return this._call(name, shader, desktopGlsl(made.source, this._core));
        }
        // one this side does not read compiles nowhere, and says why
        this._refused.set(shader, { log: made.log, told: false });
        return this._call(name, shader, '#error');
      }
      case 'compileShader': {
        const refused = this._refused.get(a[0] as number);
        if (refused) refused.told = true;
        return this._call(name, a[0]);
      }
      case 'deleteShader':
        this._refused.delete(a[0] as number);
        return this._call(name, a[0]);
      case 'getShaderInfoLog': {
        const refused = this._refused.get(a[0] as number);
        return refused?.told ? refused.log : this._call(name, a[0]);
      }
      case 'bindFramebuffer': {
        const bound = (a[1] as number) || this._fbo;
        if (a[0] !== GL.READ_FRAMEBUFFER) this._drawBound = bound;
        if (a[0] !== GL.DRAW_FRAMEBUFFER) this._readBound = bound;
        return this._call(name, a[0], bound);
      }
      case 'texImage2D':
      case 'texSubImage2D': {
        if (!this._holds(a, name === 'texImage2D' ? 3 : 4, 2)) return undefined;
        if (statsOn()) {
          const sub = name === 'texSubImage2D';
          const w = Number(a[sub ? 4 : 3]);
          const h = Number(a[sub ? 5 : 4]);
          const data = a[a.length - 1] as { byteLength?: number } | null;
          noteUpload(name, w, h, data?.byteLength ?? w * h * 4);
        }
        // a core profile has no ALPHA, LUMINANCE or LUMINANCE_ALPHA, which
        // WebGL does: they are one or two channels, read through a swizzle
        // as the legacy format would be
        const legacy = this._core ? LEGACY_FORMATS[a[6] as number] : undefined;
        const args = [...a];
        if (legacy) {
          args[6] = legacy.format;
          if (name === 'texImage2D') args[2] = legacy.internal;
        }
        const out =
          name === 'texSubImage2D'
            ? this._call(name, ...args)
            : this._stored(args[8], name, args, () =>
                this._zeros.texture(
                  args[0] as number,
                  args[2] as number,
                  { width: args[3] as number, height: args[4] as number },
                  args[1] as number,
                  1,
                  [args[6] as number, args[7] as number],
                ),
              );
        legacy?.swizzle.forEach((value, i) =>
          this._call('texParameteri', a[0], GL.TEXTURE_SWIZZLE_R + i, value),
        );
        return out;
      }
      case 'texStorage2D':
      case 'texStorage3D': {
        const [target, levels, internal, width, height, depth] = a as number[];
        if (isCompressed(internal)) {
          return this._storedBlocks(name === 'texStorage3D', a as number[]);
        }
        if (!storesFormat(internal)) {
          this._error ||= GL.INVALID_ENUM;
          return undefined;
        }
        return this._stored(null, name, a, () =>
          this._zeros.texture(
            target,
            internal,
            { width, height, depth: name === 'texStorage3D' ? depth : 1 },
            0,
            levels,
          ),
        );
      }
      case 'compressedTexImage2D':
      case 'compressedTexSubImage2D':
      case 'compressedTexImage3D':
      case 'compressedTexSubImage3D':
        return this._blocksHeld(name, a) ? this._call(name, ...a) : undefined;
      case 'renderbufferStorage':
      case 'renderbufferStorageMultisample':
        return this._stored(null, name, a, () =>
          this._zeros.renderbuffer(a[a.length - 3] as number),
        );
      case 'clearDepth':
        return this._call('clearDepthf', a[0]);
      case 'pixelStorei':
        return (a[0] as number) < GL.WEBGL_PIXEL_STORE
          ? this._call(name, a[0], a[1])
          : undefined;
      case 'uniform1fv':
      case 'uniform2fv':
      case 'uniform3fv':
      case 'uniform4fv':
        return this._call(name, a[0], floats(a[1]));
      case 'uniform1iv':
        return this._call(name, a[0], ints(a[1]));
      case 'uniform2iv':
      case 'uniform3iv':
      case 'uniform4iv':
        return this._call(
          `uniform${name[7]}i`,
          a[0],
          ...Array.from(ints(a[1])).slice(0, Number(name[7])),
        );
      case 'uniformMatrix2fv':
      case 'uniformMatrix3fv':
      case 'uniformMatrix4fv':
        return this._call(name, a[0], a[1], floats(a[2]));
      case 'drawBuffers':
        return this._call(
          name,
          (a[0] as number[]).map((b) =>
            b === GL.BACK ? GL.COLOR_ATTACHMENT0 : b,
          ),
        );
      case 'readBuffer':
        return this._call(name, a[0] === GL.BACK ? GL.COLOR_ATTACHMENT0 : a[0]);
      case 'getShaderParameter':
      case 'getProgramParameter': {
        const value = this._call(name, a[0], a[1]) as number;
        return BOOLEAN_STATUS.has(a[1] as number) ? !!value : value;
      }
      case 'getUniformLocation': {
        const at = this._call(name, a[0], a[1]) as number;
        return at < 0 ? null : at;
      }
      case 'readPixels': {
        const [x, y, w, h, format, type, bytes] = a as [
          number,
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        const into = new Uint8Array(bytes);
        // a buffer bound for reads is where they go, whose length a driver
        // knows, and `into` is no address then
        const fits =
          this._int(GL.PIXEL_PACK_BUFFER_BINDING) !== 0 ||
          pixelReach(this._layout('PACK'), w, h, 1, format, type) <= bytes;
        if (fits) {
          this._reading(() => this._call(name, x, y, w, h, format, type, into));
        } else {
          this._error ||= GL.INVALID_OPERATION;
        }
        return Buffer.from(
          into.buffer,
          into.byteOffset,
          into.byteLength,
        ).toString('base64');
      }
      case 'copyTexImage2D':
      case 'copyTexSubImage2D':
      case 'copyTexSubImage3D':
        return this._reading(() => this._call(name, ...a));
      default:
        return this._call(name, ...a);
    }
  }

  /** A layer's framebuffer (WebXR's opaque one): the drawing buffer's
   *  kind, of a size of its own. */
  private _layerMade(object: number, o: LayerOptions): void {
    const gl = (name: string, ...a: unknown[]): number =>
      this._call(name, ...a) as number;
    const { width, height, antialias } = o;
    const color = o.alpha ? GL.RGBA8 : GL.RGB8;
    const attach = (point: number, format: number, samples: number): void => {
      const name = gl('createRenderbuffer');
      gl('bindRenderbuffer', GL.RENDERBUFFER, name);
      if (samples) {
        gl(
          'renderbufferStorageMultisample',
          GL.RENDERBUFFER,
          samples,
          format,
          width,
          height,
        );
      } else {
        gl('renderbufferStorage', GL.RENDERBUFFER, format, width, height);
      }
      this._zeros.renderbuffer(format);
      gl(
        'framebufferRenderbuffer',
        GL.FRAMEBUFFER,
        point,
        GL.RENDERBUFFER,
        name,
      );
    };
    const fbo = gl('createFramebuffer');
    gl('bindFramebuffer', GL.FRAMEBUFFER, fbo);
    attach(GL.COLOR_ATTACHMENT0, color, antialias ? SAMPLES : 0);
    if (o.depth || o.stencil) {
      attach(
        o.stencil ? GL.DEPTH_STENCIL_ATTACHMENT : GL.DEPTH_ATTACHMENT,
        o.stencil ? GL.DEPTH24_STENCIL8 : GL.DEPTH_COMPONENT24,
        antialias ? SAMPLES : 0,
      );
    }
    let resolve = 0;
    if (antialias) {
      resolve = gl('createFramebuffer');
      gl('bindFramebuffer', GL.FRAMEBUFFER, resolve);
      attach(GL.COLOR_ATTACHMENT0, color, 0);
    }
    gl('bindRenderbuffer', GL.RENDERBUFFER, 0);
    this._rebind();
    this._names.set(object, fbo);
    this._layers.set(object, { ...o, fbo, resolve, targets: [], turn: 0 });
  }

  /** The page's own framebuffers, bound again. */
  private _rebind(): void {
    this._call('bindFramebuffer', GL.READ_FRAMEBUFFER, this._readBound);
    this._call('bindFramebuffer', GL.DRAW_FRAMEBUFFER, this._drawBound);
  }

  private _layerBound(fbo: GLName): Layer | undefined {
    if (!this._layers.size) return undefined;
    for (const layer of this._layers.values()) {
      if (layer.fbo === fbo) return layer;
    }
    return undefined;
  }

  /** Copies a layer's size from one framebuffer to another, whatever the
   *  page has its scissor at. */
  private _copy({ width, height }: Layer, from: GLName, to: GLName): void {
    const scissored = this._call('isEnabled', GL.SCISSOR_TEST);
    if (scissored) this._call('disable', GL.SCISSOR_TEST);
    this._call('bindFramebuffer', GL.READ_FRAMEBUFFER, from);
    this._call('bindFramebuffer', GL.DRAW_FRAMEBUFFER, to);
    this._call(
      'blitFramebuffer',
      ...[0, 0, width, height, 0, 0, width, height],
      GL.COLOR_BUFFER_BIT,
      GL.NEAREST,
    );
    if (scissored) this._call('enable', GL.SCISSOR_TEST);
  }

  private _layerResolved(layer: Layer): GLName {
    if (!layer.resolve) return layer.fbo;
    this._copy(layer, layer.fbo, layer.resolve);
    return layer.resolve;
  }

  layer(object: number): ReturnType<NonNullable<HtmlGLContext['layer']>> {
    const layer = this._layers.get(object);
    if (!layer) return null;
    this._current();
    // resolved first, and copied from there: samples are resolved only into
    // a buffer of their own format, which a shared surface need not be
    const source = this._layerResolved(layer);
    let surface: { kind: 'iosurface'; id: number } | null = null;
    if (this._target) {
      // three in turn, so that one being shown is not the one drawn over
      layer.turn = (layer.turn + 1) % 3;
      const target = (layer.targets[layer.turn] ??= this._target(
        layer.width,
        layer.height,
      ));
      this._copy(layer, source, target.fbo);
      surface = { kind: 'iosurface', id: target.id };
    }
    this._rebind();
    // sent, or who looks the surface up finds what was there before
    this._call('flush');
    return {
      surface,
      read: () => {
        this._current();
        const { width, height } = layer;
        const rows = new Uint8Array(width * height * 4);
        this._call('bindFramebuffer', GL.READ_FRAMEBUFFER, source);
        this._readTight(width, height, rows);
        this._rebind();
        const out = new Uint8ClampedArray(rows.length);
        const row = width * 4;
        for (let y = 0; y < height; y += 1) {
          const from = (height - 1 - y) * row;
          out.set(rows.subarray(from, from + row), y * row);
        }
        if (layer.alpha) straighten(out);
        return out;
      },
    };
  }

  /** Storage made by a call: cleared, where the page gave nothing to put in
   *  it. */
  private _stored(
    data: unknown,
    name: string,
    a: unknown[],
    clear: () => void,
  ): undefined {
    // with a buffer bound for uploads null is where in it they start
    if (data || this._int(GL.PIXEL_UNPACK_BUFFER_BINDING)) {
      if (data || name.startsWith('texImage')) {
        this._call(name, ...a);
        return;
      }
    }
    this._error ||= this._zeros.made(() => this._call(name, ...a), clear);
  }

  /** Whether a compressed upload's array is the blocks its size says, no more
   *  and no fewer, where WebGL takes such a size (S3TC's extension, 1.1). */
  private _blocksHeld(name: string, a: unknown[]): boolean {
    const sub = name.includes('Sub');
    const flat = name.endsWith('2D');
    const at = sub ? (flat ? 4 : 5) : 3;
    const [w, h, d] = a.slice(at, at + 3) as number[];
    const depth = flat ? 1 : d;
    const format = Number(sub ? a[a.length - 2] : a[2]);
    const data = a[a.length - 1];
    const whole = (n: number) => n % 4 === 0 || (Number(a[1]) > 0 && n < 4);
    const offsets = sub ? (a.slice(2, 4) as number[]) : [];
    const error = !isCompressed(format)
      ? GL.INVALID_ENUM
      : Math.min(w, h, depth) < 0 ||
          !ArrayBuffer.isView(data) ||
          data.byteLength !== compressedSize(format, w, h, depth)
        ? GL.INVALID_VALUE
        : (!sub && !(whole(w) && whole(h))) || offsets.some((n) => n % 4)
          ? GL.INVALID_OPERATION
          : 0;
    this._error ||= error;
    return !error;
  }

  /** Storage of a compressed format, its blocks zeros: black. */
  private _storedBlocks(deep: boolean, a: number[]): undefined {
    const [target, levels, internal, width, height] = a;
    const depth = deep ? a[5] : 1;
    if (width % 4 || height % 4) {
      this._error ||= GL.INVALID_OPERATION;
      return;
    }
    const faces =
      target === GL.TEXTURE_CUBE_MAP
        ? Array.from({ length: 6 }, (_, i) => 0x8515 + i)
        : [target];
    this._error ||= this._zeros.made(
      () => this._call(deep ? 'texStorage3D' : 'texStorage2D', ...a),
      () => {
        for (let level = 0; level < levels; level += 1) {
          const w = Math.max(1, width >> level);
          const h = Math.max(1, height >> level);
          const zeros = new Uint8Array(compressedSize(internal, w, h));
          for (const face of faces) {
            for (let z = 0; z < depth; z += 1) {
              const size = deep ? [0, 0, z, w, h, 1] : [0, 0, w, h];
              this._call(
                deep ? 'compressedTexSubImage3D' : 'compressedTexSubImage2D',
                face,
                level,
                ...size,
                internal,
                zeros,
              );
            }
          }
        }
      },
    );
  }

  private _int(name: number): number {
    return Number(this._call('getIntegerv', name)) || 0;
  }

  /** How the page has rows laid out for its uploads, or for its reads: asked
   *  of the driver, which goes by it, and not kept here, where one it turned
   *  down would be believed. */
  private _layout(of: 'PACK' | 'UNPACK'): PixelLayout {
    return {
      alignment: this._int(GL[`${of}_ALIGNMENT`]) || 8,
      rowLength: this._int(GL[`${of}_ROW_LENGTH`]),
      skipPixels: this._int(GL[`${of}_SKIP_PIXELS`]),
      skipRows: this._int(GL[`${of}_SKIP_ROWS`]),
    };
  }

  /** Whether an upload's array holds all a driver would read of it, its
   *  sizes being at `at`: the width, the height and, in 3D, the depth. */
  private _holds(a: unknown[], at: number, dimensions: 2 | 3): boolean {
    const data = a[a.length - 1];
    if (!ArrayBuffer.isView(data)) return true;
    const [w, h, d] = a.slice(at, at + 3) as number[];
    const [format, type] = a.slice(-3) as number[];
    const layout = this._layout('UNPACK');
    if (dimensions === 3) {
      layout.imageHeight = this._int(GL.UNPACK_IMAGE_HEIGHT);
      layout.skipImages = this._int(GL.UNPACK_SKIP_IMAGES);
    }
    const reach = pixelReach(
      layout,
      w,
      h,
      dimensions === 3 ? d : 1,
      format,
      type,
    );
    if (reach <= data.byteLength) return true;
    this._error ||= GL.INVALID_OPERATION;
    return false;
  }

  /** The framebuffer bound to be read, for this side, into an array of just
   *  its size: with none of the page's own layout of rows, which wrote past
   *  the array's end, nor into a buffer it has bound for its reads. */
  private _readTight(width: number, height: number, into: Bytes | Uint8Array) {
    const buffer = this._int(GL.PIXEL_PACK_BUFFER_BINDING);
    if (buffer) this._call('bindBuffer', GL.PIXEL_PACK_BUFFER, 0);
    const set = TIGHT.map(([key, tight]) => [key, tight, this._int(key)]);
    for (const [key, tight, was] of set) {
      if (was !== tight) this._call('pixelStorei', key, tight);
    }
    this._call(
      'readPixels',
      ...[0, 0, width, height, GL.RGBA, GL.UNSIGNED_BYTE, into],
    );
    for (const [key, tight, was] of set) {
      if (was !== tight) this._call('pixelStorei', key, was);
    }
    if (buffer) this._call('bindBuffer', GL.PIXEL_PACK_BUFFER, buffer);
  }

  /** `read`, a read of the framebuffer bound to be read: of the default one,
   *  or a layer's, it reads what that resolves into, since GL refuses a read of a
   *  multisampled one, and the page has its own bindings back after. */
  private _reading(read: () => unknown): unknown {
    const layer = this._layerBound(this._readBound);
    if (
      layer ? !layer.resolve : !this._resolve || this._readBound !== this._fbo
    ) {
      return read();
    }
    const from = layer ? this._layerResolved(layer) : this._resolved();
    this._call('bindFramebuffer', GL.READ_FRAMEBUFFER, from);
    const out = read();
    this._call('bindFramebuffer', GL.READ_FRAMEBUFFER, this._readBound);
    this._call('bindFramebuffer', GL.DRAW_FRAMEBUFFER, this._drawBound);
    return out;
  }

  /** The framebuffer a read of the drawing buffer is made from: the
   *  default one, or what it resolves into where it is multisampled. GL
   *  refuses `readPixels` from a multisampled framebuffer
   *  (`INVALID_OPERATION`), which is every context that kept WebGL's
   *  `antialias`, and so every page that read its canvas back. */
  private _resolved(): number {
    if (!this._resolve) return this._fbo;
    const gl = (name: string, ...a: unknown[]): unknown =>
      this._call(name, ...a);
    const scissored = gl('isEnabled', GL.SCISSOR_TEST);
    if (scissored) gl('disable', GL.SCISSOR_TEST);
    gl('bindFramebuffer', GL.READ_FRAMEBUFFER, this._fbo);
    gl('bindFramebuffer', GL.DRAW_FRAMEBUFFER, this._resolve);
    gl(
      'blitFramebuffer',
      0,
      0,
      this._width,
      this._height,
      0,
      0,
      this._width,
      this._height,
      GL.COLOR_BUFFER_BIT,
      GL.NEAREST,
    );
    if (scissored) gl('enable', GL.SCISSOR_TEST);
    return this._resolve;
  }

  /** Reads a framebuffer top row first into `into`: copied to one of its
   *  own turned over, which is how a read comes out the right way up with no
   *  pass over the pixels here. */
  private _flipInto(source: number, into: Uint8Array): void {
    const gl = (name: string, ...a: unknown[]): unknown =>
      this._call(name, ...a);
    const width = this._width;
    const height = this._height;
    if (!this._flip) {
      const color = gl('createRenderbuffer') as GLName;
      gl('bindRenderbuffer', GL.RENDERBUFFER, color);
      gl('renderbufferStorage', GL.RENDERBUFFER, GL.RGBA8, width, height);
      gl('bindRenderbuffer', GL.RENDERBUFFER, 0);
      const fbo = gl('createFramebuffer') as GLName;
      gl('bindFramebuffer', GL.FRAMEBUFFER, fbo);
      gl(
        'framebufferRenderbuffer',
        GL.FRAMEBUFFER,
        GL.COLOR_ATTACHMENT0,
        GL.RENDERBUFFER,
        color,
      );
      this._flip = { fbo, color };
    }
    const scissored = gl('isEnabled', GL.SCISSOR_TEST);
    if (scissored) gl('disable', GL.SCISSOR_TEST);
    gl('bindFramebuffer', GL.READ_FRAMEBUFFER, source);
    gl('bindFramebuffer', GL.DRAW_FRAMEBUFFER, this._flip.fbo);
    gl(
      'blitFramebuffer',
      0,
      0,
      width,
      height,
      0,
      height,
      width,
      0,
      GL.COLOR_BUFFER_BIT,
      GL.NEAREST,
    );
    if (scissored) gl('enable', GL.SCISSOR_TEST);
    gl('bindFramebuffer', GL.READ_FRAMEBUFFER, this._flip.fbo);
    this._readTight(width, height, into);
  }

  present(into: Uint8ClampedArray): void {
    this._current();
    const gl = (name: string, ...a: unknown[]): unknown =>
      this._call(name, ...a);
    const width = this._width;
    const height = this._height;
    const source = this._resolved();
    if (into.length === width * height * 4) {
      // the rows turned on the GPU, where GL's are bottom up, and read in
      // place: the turn was a copy of the whole frame, 13 MB at 2x
      this._flipInto(
        source,
        new Uint8Array(into.buffer, into.byteOffset, into.byteLength),
      );
      gl('bindFramebuffer', GL.READ_FRAMEBUFFER, this._readBound);
      gl('bindFramebuffer', GL.DRAW_FRAMEBUFFER, this._drawBound);
      if (this._options.alpha && this._options.premultipliedAlpha) {
        straighten(into);
      }
      return;
    }
    gl('bindFramebuffer', GL.READ_FRAMEBUFFER, source);
    const read = this._read;
    this._readTight(width, height, read);
    gl('bindFramebuffer', GL.READ_FRAMEBUFFER, this._readBound);
    gl('bindFramebuffer', GL.DRAW_FRAMEBUFFER, this._drawBound);
    const stride = width * 4;
    const rows = Math.min(height, Math.floor(into.length / stride));
    for (let y = 0; y < rows; y += 1) {
      const from = (height - 1 - y) * stride;
      into.set(read.subarray(from, from + stride), y * stride);
    }
    // with no alpha to hold, GL reads each pixel as opaque already
    if (this._options.alpha && this._options.premultipliedAlpha) {
      straighten(into);
    }
  }

  snapshot(): { id: number; width: number; height: number } | null {
    const width = this._width;
    const height = this._height;
    const data = new Uint8ClampedArray(width * height * 4);
    this.present(data);
    return { id: keepFrame({ width, height, data }), width, height };
  }

  discard(id: number): void {
    discardFrame(id);
  }

  frameData(id: number): Uint8ClampedArray | null {
    return peekFrame(id)?.data ?? null;
  }

  dispose(): void {
    if (this._layers.size) {
      this._current();
      for (const { targets } of this._layers.values()) {
        for (const target of targets) target?.destroy();
      }
    }
    this._destroy();
  }
}

/** What a page's `XRWebGLLayer` asked for. */
interface LayerOptions {
  width: number;
  height: number;
  alpha: boolean;
  antialias: boolean;
  depth: boolean;
  stencil: boolean;
}
interface SharedTarget {
  fbo: GLName;
  id: number;
  destroy(): void;
}
interface Layer extends LayerOptions {
  fbo: GLName;
  /** What a multisampled one resolves into, or 0. */
  resolve: GLName;
  targets: SharedTarget[];
  turn: number;
}

/** Straight colour from premultiplied, by alpha and colour, built the way a
 *  clamped array rounds `colour * 255 / alpha`, which is what the loop it
 *  replaces did a pixel at a time. */
let UNPREMULTIPLIED: Uint8ClampedArray | null = null;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** Straight colour from premultiplied, which is what a canvas's picture is
 *  read as. A picture at 2x is millions of pixels and most of a glass panel's
 *  are neither clear nor opaque, so this is a lookup and a word a pixel. */
function straighten(pixels: Uint8ClampedArray): void {
  if (!UNPREMULTIPLIED) {
    const table = new Uint8ClampedArray(256 * 256);
    for (let a = 1; a < 255; a += 1) {
      const scale = 255 / a;
      for (let c = 0; c < 256; c += 1) table[(a << 8) | c] = c * scale;
    }
    UNPREMULTIPLIED = table;
  }
  const table = UNPREMULTIPLIED;
  if (LITTLE_ENDIAN && (pixels.byteOffset & 3) === 0) {
    const words = new Uint32Array(
      pixels.buffer,
      pixels.byteOffset,
      pixels.length >> 2,
    );
    for (let j = 0; j < words.length; j += 1) {
      const w = words[j];
      const a = w >>> 24;
      if (a === 0 || a === 255) continue;
      const base = a << 8;
      words[j] =
        ((a << 24) |
          (table[base | ((w >>> 16) & 255)] << 16) |
          (table[base | ((w >>> 8) & 255)] << 8) |
          table[base | (w & 255)]) >>>
        0;
    }
    return;
  }
  for (let i = 3; i < pixels.length; i += 4) {
    const a = pixels[i];
    if (a === 0 || a === 255) continue;
    const base = a << 8;
    pixels[i - 3] = table[base | pixels[i - 3]];
    pixels[i - 2] = table[base | pixels[i - 2]];
    pixels[i - 1] = table[base | pixels[i - 1]];
  }
}

const floats = (v: unknown): Float32Array =>
  v instanceof Float32Array ? v : new Float32Array(v as number[]);
const ints = (v: unknown): Int32Array =>
  v instanceof Int32Array ? v : new Int32Array(v as number[]);

const BOOLEAN_STATUS = new Set([
  GL.COMPILE_STATUS,
  GL.LINK_STATUS,
  GL.DELETE_STATUS,
  GL.VALIDATE_STATUS,
]);

/** What `getExtension` finds, which is what asks nothing of a page's calls
 *  that the GL behind them does not do anyway. */
const S3TC = 'WEBGL_compressed_texture_s3tc';
const EXTENSIONS_2 = [
  'EXT_color_buffer_float',
  'EXT_color_buffer_half_float',
  'OES_texture_float_linear',
];
const EXTENSIONS_1 = [
  'OES_element_index_uint',
  'OES_texture_float',
  'OES_texture_float_linear',
  'OES_texture_half_float',
];

interface DriModule {
  gl: DriGL;
  apple?: {
    Context: new (options: Record<string, unknown>) => {
      makeCurrent(): void;
      destroy(): void;
      createTarget(
        width: number,
        height: number,
        options: { depth: boolean },
      ): { iosurfaceId: number; fbo: GLName; destroy(): void };
    };
  };
  Gpu?: new (options: Record<string, unknown>) => {
    gl: DriGL;
    createSurface(width: number, height: number): { destroy(): void };
    makeCurrent(surface: unknown): void;
    destroy(): void;
  };
}

// x11-dri is not safe to call from two threads at once: two threads each
// making a context and clearing it abort the process in malloc, its
// bindings' state being the process's. So every call into a context, from
// whichever thread, is made holding one lock in memory the threads share
// (`useGpuLock`), and a glass panel's thread draws while the page's waits
// for its turn rather than the other way round.
let gpuMade: Int32Array | null = null;
/** Made at first use, which keeps this module free of side effects. */
const gpuWord = (): Int32Array =>
  (gpuMade ??= new Int32Array(new SharedArrayBuffer(4)));
/** How long a turn may be waited for before the holder is taken to be gone
 *  with the lock, as a thread terminated in the middle of a call is. */
const STALE_MS = 5_000;
declare const performance: { now(): number };

/** The memory the lock is in, to hand to a thread (`useGpuLock`). */
/** `RX_GLSTATS=1`: what a page uploads as textures, a line a second on
 *  stderr, for measuring what a stage moves. Read once, here, at no cost
 *  where it is off. */
let uploadStats: boolean | undefined;
const statsOn = (): boolean =>
  (uploadStats ??= !!(
    globalThis as { process?: { env?: Record<string, string> } }
  ).process?.env?.RX_GLSTATS);
const uploads = { at: 0, n: 0, bytes: 0, max: 0, maxDims: '' };
function noteUpload(name: string, w: number, h: number, bytes: number): void {
  uploads.n += 1;
  uploads.bytes += bytes;
  if (bytes > uploads.max) {
    uploads.max = bytes;
    uploads.maxDims = `${name} ${w}x${h}`;
  }
  const now = Date.now();
  if (!uploads.at) uploads.at = now;
  if (now - uploads.at < 1000) return;
  (
    globalThis as { process?: { stderr?: { write(s: string): void } } }
  ).process?.stderr?.write(
    `[glstats] ${uploads.n} uploads, ${(uploads.bytes / 1048576).toFixed(2)} MB, largest ${(uploads.max / 1048576).toFixed(2)} MB (${uploads.maxDims})\n`,
  );
  uploads.at = now;
  uploads.n = 0;
  uploads.bytes = 0;
  uploads.max = 0;
}

export function gpuLockBuffer(): SharedArrayBuffer {
  return gpuWord().buffer as SharedArrayBuffer;
}

/** This thread takes its turns on the lock another made. */
export function useGpuLock(buffer: SharedArrayBuffer): void {
  gpuMade = new Int32Array(buffer);
}

function withGpu<T>(call: () => T): T {
  const word = gpuWord();
  const started = performance.now();
  while (Atomics.compareExchange(word, 0, 0, 1) !== 0) {
    if (performance.now() - started > STALE_MS) break;
    Atomics.wait(word, 0, 1, 10);
  }
  try {
    return call();
  } finally {
    Atomics.store(word, 0, 0);
    Atomics.notify(word, 0, 1);
  }
}

/** A context whose every call takes its turn on the GPU. */
function inTurns(inner: HtmlGLContext): HtmlGLContext {
  const turn =
    <A extends unknown[], R>(call: (...args: A) => R) =>
    (...args: A): R =>
      withGpu(() => call.apply(inner, args));
  const { snapshot, discard, frameData, layer } = inner;
  return {
    extensions: inner.extensions,
    run: turn(inner.run),
    resize: turn(inner.resize),
    present: turn(inner.present),
    dispose: turn(inner.dispose),
    ...(snapshot && { snapshot: turn(snapshot) }),
    ...(discard && { discard: turn(discard) }),
    ...(frameData && { frameData: turn(frameData) }),
    ...(layer && {
      layer: turn((object: number) => {
        const made = layer.call(inner, object);
        return made && { surface: made.surface, read: turn(made.read) };
      }),
    }),
  };
}

/**
 * x11-dri's GL behind a page's contexts: a CGL context on a Mac, and on Linux
 * an EGL one over a GBM surface on the first render node. Null where it is not
 * installed, which nothing need say more about than a page's contexts drawing
 * nothing. Only the Mac's has been run.
 */
export async function gpuWebGL(): Promise<HtmlWebGL | null> {
  let dri: DriModule;
  try {
    const name = 'x11-dri';
    const loaded = (await import(/* @vite-ignore */ name)) as DriModule & {
      default?: DriModule;
    };
    dri = loaded.default ?? loaded;
  } catch {
    return null;
  }
  return {
    open(options) {
      const made = withGpu(() => open(options));
      return made && inTurns(made);
    },
  };
  function open(options: HtmlGLOptions): HtmlGLContext | null {
    {
      try {
        const apple = dri.apple;
        if (apple) {
          const context = new apple.Context({
            alphaSize: 8,
            depthSize: 24,
            stencilSize: 8,
            doubleBuffer: false,
            profile: 'core',
          });
          context.makeCurrent();
          return new GpuContext(
            dri.gl,
            () => context.makeCurrent(),
            () => context.destroy(),
            true,
            options,
            (width, height) => {
              const made = context.createTarget(width, height, {
                depth: false,
              });
              return {
                fbo: made.fbo,
                id: made.iosurfaceId,
                destroy: () => made.destroy(),
              };
            },
          );
        }
        if (dri.Gpu) {
          const gpu = new dri.Gpu({
            depthSize: 24,
            stencilSize: 8,
            glVersion: 3,
          });
          const surface = gpu.createSurface(1, 1);
          gpu.makeCurrent(surface);
          return new GpuContext(
            gpu.gl,
            () => gpu.makeCurrent(surface),
            () => {
              surface.destroy();
              gpu.destroy();
            },
            false,
            options,
          );
        }
      } catch {
        // no GPU this process can reach: a healthy machine with no picture
      }
      return null;
    }
  }
}
