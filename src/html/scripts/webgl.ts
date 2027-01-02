// A `<canvas>`'s WebGL context, as a page's scripts see it: every
// interface WebGL 1 and 2 define, of the page's own classes, over a context
// that keeps the state a page sets and reads back, and draws nothing unless
// the host handed in something that draws (`HtmlScripts.webgl`, the end of
// this file).
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing, and `installDom` is handed it and calls it.
//
// Why a context that draws nothing rather than none. A browser has WebGL
// wherever it has a canvas — Chrome falls back to a renderer of its own in
// software (SwiftShader) where there is no GPU — so a page is written for a
// context that is there: up.com.au's react-three-fiber scene throws from
// its first commit where `getContext('webgl2')` is null, and React takes
// the whole page down with it, which is what Chrome does too with WebGL
// turned off. Answered, the scene is a transparent box and the page around
// it is the page. What a page cannot tell from a context that draws is
// little: a shader compiles and a program links (with no active uniforms or
// attributes), a framebuffer is complete, `readPixels` reads zeros, a query
// and a fence are done at once, and no extension is offered. The cost is
// the page that tests for WebGL and has a fallback: it shows the empty
// canvas rather than its picture. A 2d context draws a path and text as
// nothing too (`dom.ts`, `CanvasRenderingContext2D`), for the same reason.

/** What `installDom` is handed back: the interfaces, for the global, and a
 *  canvas's context of a kind. */
export interface WebGLInstall {
  classes: Record<string, unknown>;
  /** Attributes a page asked for, read (`context`). */
  attributes(options: unknown): unknown;
  context(
    canvas: unknown,
    kind: 'webgl' | 'webgl2',
    attributes: unknown,
  ): unknown;
  /** The canvas took a new size, which is its drawing buffer's. */
  resized(context: unknown): void;
  /** The drawing buffer as an image: top down and straight, or null where
   *  no GL holds any. */
  pixels(
    context: unknown,
  ): { width: number; height: number; data: Uint8ClampedArray } | null;
  /** A frame of the context kept where its pixels are taken from, and its
   *  number: null where the host cannot keep one. */
  snapshot(
    context: unknown,
  ): { ctx: number; id: number; width: number; height: number } | null;
  /** What `XRWebGLLayer` asks of a context (`webxr.ts`). */
  xr: Record<string, unknown>;
}

// the page's, as `dom.ts`'s are: this runs in its context
declare const queueMicrotask: (fn: () => void) => void;
declare const console: { warn(...args: unknown[]): void };

/** What a context asks of the realm around it. */
export interface WebGLHost {
  /** Asks the host (`gl…`, `gl.ts`): a primitive each way. */
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  base64(bytes: Uint8Array): string;
  bytes(base64: string): Uint8Array;
  /** The canvas as the host numbers it: null for one that is no element. */
  id(canvas: unknown): number | null;
  /** Whether the canvas is an `OffscreenCanvas`, which no element shows:
   *  its frames are handed to the realm (`deliver`), which routes them to
   *  the placeholder, here or across a thread. */
  offscreen(canvas: unknown): boolean;
  /** A frame an offscreen canvas's context drew, as straight RGBA with its
   *  top row first, in base64. */
  deliver(canvas: unknown, frame: string): void;
  /** Whether the canvas's picture is shown anywhere: a context no element
   *  and no placeholder shows reads no frame out. */
  shown(canvas: unknown): boolean;
  /** A source's pixels, for `texImage2D`: straight RGBA, or null where the
   *  realm has none of it. */
  pixelsOf(
    source: unknown,
  ): { width: number; height: number; data: Uint8Array } | null;
  /** Whether a value is a `TexImageSource` (WebGL 2, 3.7): an image, a
   *  canvas, a video, an `ImageBitmap`, an `ImageData`, an
   *  `OffscreenCanvas` or a `VideoFrame`, which Web IDL takes no other
   *  object for. */
  isSource(value: unknown): boolean;
  /** Whether a source holds nothing any more: a `VideoFrame` closed, whose
   *  upload is an `INVALID_OPERATION` (WebCodecs 9.4.6). */
  isClosed(value: unknown): boolean;
  /** Whether a context asked for with `xrCompatible` is: there is a headset,
   *  and the document may use it. */
  xrCompatible(): boolean;
}

export function installWebGL(Event: unknown, host: WebGLHost): WebGLInstall {
  'use strict';
  type Any = any;

  // --- the constants ----------------------------------------------------------

  // Each interface's constants as Chrome's prototypes have them, in hex:
  // WebGL 1's, which WebGL 2 has as well, and WebGL 2's own.
  const WEBGL1 = [
    'DEPTH_BUFFER_BIT=100 STENCIL_BUFFER_BIT=400 COLOR_BUFFER_BIT=4000',
    'POINTS=0 LINES=1 LINE_LOOP=2 LINE_STRIP=3 TRIANGLES=4 TRIANGLE_STRIP=5',
    'TRIANGLE_FAN=6 ZERO=0 ONE=1 SRC_COLOR=300 ONE_MINUS_SRC_COLOR=301',
    'SRC_ALPHA=302 ONE_MINUS_SRC_ALPHA=303 DST_ALPHA=304',
    'ONE_MINUS_DST_ALPHA=305 DST_COLOR=306 ONE_MINUS_DST_COLOR=307',
    'SRC_ALPHA_SATURATE=308 FUNC_ADD=8006 BLEND_EQUATION=8009',
    'BLEND_EQUATION_RGB=8009 BLEND_EQUATION_ALPHA=883d FUNC_SUBTRACT=800a',
    'FUNC_REVERSE_SUBTRACT=800b BLEND_DST_RGB=80c8 BLEND_SRC_RGB=80c9',
    'BLEND_DST_ALPHA=80ca BLEND_SRC_ALPHA=80cb CONSTANT_COLOR=8001',
    'ONE_MINUS_CONSTANT_COLOR=8002 CONSTANT_ALPHA=8003',
    'ONE_MINUS_CONSTANT_ALPHA=8004 BLEND_COLOR=8005 ARRAY_BUFFER=8892',
    'ELEMENT_ARRAY_BUFFER=8893 ARRAY_BUFFER_BINDING=8894',
    'ELEMENT_ARRAY_BUFFER_BINDING=8895 STREAM_DRAW=88e0 STATIC_DRAW=88e4',
    'DYNAMIC_DRAW=88e8 BUFFER_SIZE=8764 BUFFER_USAGE=8765',
    'CURRENT_VERTEX_ATTRIB=8626 FRONT=404 BACK=405 FRONT_AND_BACK=408',
    'TEXTURE_2D=de1 CULL_FACE=b44 BLEND=be2 DITHER=bd0 STENCIL_TEST=b90',
    'DEPTH_TEST=b71 SCISSOR_TEST=c11 POLYGON_OFFSET_FILL=8037',
    'SAMPLE_ALPHA_TO_COVERAGE=809e SAMPLE_COVERAGE=80a0 NO_ERROR=0',
    'INVALID_ENUM=500 INVALID_VALUE=501 INVALID_OPERATION=502',
    'OUT_OF_MEMORY=505 CW=900 CCW=901 LINE_WIDTH=b21',
    'ALIASED_POINT_SIZE_RANGE=846d ALIASED_LINE_WIDTH_RANGE=846e',
    'CULL_FACE_MODE=b45 FRONT_FACE=b46 DEPTH_RANGE=b70 DEPTH_WRITEMASK=b72',
    'DEPTH_CLEAR_VALUE=b73 DEPTH_FUNC=b74 STENCIL_CLEAR_VALUE=b91',
    'STENCIL_FUNC=b92 STENCIL_FAIL=b94 STENCIL_PASS_DEPTH_FAIL=b95',
    'STENCIL_PASS_DEPTH_PASS=b96 STENCIL_REF=b97 STENCIL_VALUE_MASK=b93',
    'STENCIL_WRITEMASK=b98 STENCIL_BACK_FUNC=8800 STENCIL_BACK_FAIL=8801',
    'STENCIL_BACK_PASS_DEPTH_FAIL=8802 STENCIL_BACK_PASS_DEPTH_PASS=8803',
    'STENCIL_BACK_REF=8ca3 STENCIL_BACK_VALUE_MASK=8ca4',
    'STENCIL_BACK_WRITEMASK=8ca5 VIEWPORT=ba2 SCISSOR_BOX=c10',
    'COLOR_CLEAR_VALUE=c22 COLOR_WRITEMASK=c23 UNPACK_ALIGNMENT=cf5',
    'PACK_ALIGNMENT=d05 MAX_TEXTURE_SIZE=d33 MAX_VIEWPORT_DIMS=d3a',
    'SUBPIXEL_BITS=d50 RED_BITS=d52 GREEN_BITS=d53 BLUE_BITS=d54',
    'ALPHA_BITS=d55 DEPTH_BITS=d56 STENCIL_BITS=d57',
    'POLYGON_OFFSET_UNITS=2a00 POLYGON_OFFSET_FACTOR=8038',
    'TEXTURE_BINDING_2D=8069 SAMPLE_BUFFERS=80a8 SAMPLES=80a9',
    'SAMPLE_COVERAGE_VALUE=80aa SAMPLE_COVERAGE_INVERT=80ab',
    'COMPRESSED_TEXTURE_FORMATS=86a3 DONT_CARE=1100 FASTEST=1101',
    'NICEST=1102 GENERATE_MIPMAP_HINT=8192 BYTE=1400 UNSIGNED_BYTE=1401',
    'SHORT=1402 UNSIGNED_SHORT=1403 INT=1404 UNSIGNED_INT=1405 FLOAT=1406',
    'DEPTH_COMPONENT=1902 ALPHA=1906 RGB=1907 RGBA=1908 LUMINANCE=1909',
    'LUMINANCE_ALPHA=190a UNSIGNED_SHORT_4_4_4_4=8033',
    'UNSIGNED_SHORT_5_5_5_1=8034 UNSIGNED_SHORT_5_6_5=8363',
    'FRAGMENT_SHADER=8b30 VERTEX_SHADER=8b31 MAX_VERTEX_ATTRIBS=8869',
    'MAX_VERTEX_UNIFORM_VECTORS=8dfb MAX_VARYING_VECTORS=8dfc',
    'MAX_COMBINED_TEXTURE_IMAGE_UNITS=8b4d',
    'MAX_VERTEX_TEXTURE_IMAGE_UNITS=8b4c MAX_TEXTURE_IMAGE_UNITS=8872',
    'MAX_FRAGMENT_UNIFORM_VECTORS=8dfd SHADER_TYPE=8b4f DELETE_STATUS=8b80',
    'LINK_STATUS=8b82 VALIDATE_STATUS=8b83 ATTACHED_SHADERS=8b85',
    'ACTIVE_UNIFORMS=8b86 ACTIVE_ATTRIBUTES=8b89',
    'SHADING_LANGUAGE_VERSION=8b8c CURRENT_PROGRAM=8b8d NEVER=200 LESS=201',
    'EQUAL=202 LEQUAL=203 GREATER=204 NOTEQUAL=205 GEQUAL=206 ALWAYS=207',
    'KEEP=1e00 REPLACE=1e01 INCR=1e02 DECR=1e03 INVERT=150a INCR_WRAP=8507',
    'DECR_WRAP=8508 VENDOR=1f00 RENDERER=1f01 VERSION=1f02 NEAREST=2600',
    'LINEAR=2601 NEAREST_MIPMAP_NEAREST=2700 LINEAR_MIPMAP_NEAREST=2701',
    'NEAREST_MIPMAP_LINEAR=2702 LINEAR_MIPMAP_LINEAR=2703',
    'TEXTURE_MAG_FILTER=2800 TEXTURE_MIN_FILTER=2801 TEXTURE_WRAP_S=2802',
    'TEXTURE_WRAP_T=2803 TEXTURE=1702 TEXTURE_CUBE_MAP=8513',
    'TEXTURE_BINDING_CUBE_MAP=8514 TEXTURE_CUBE_MAP_POSITIVE_X=8515',
    'TEXTURE_CUBE_MAP_NEGATIVE_X=8516 TEXTURE_CUBE_MAP_POSITIVE_Y=8517',
    'TEXTURE_CUBE_MAP_NEGATIVE_Y=8518 TEXTURE_CUBE_MAP_POSITIVE_Z=8519',
    'TEXTURE_CUBE_MAP_NEGATIVE_Z=851a MAX_CUBE_MAP_TEXTURE_SIZE=851c',
    'TEXTURE0=84c0 TEXTURE1=84c1 TEXTURE2=84c2 TEXTURE3=84c3 TEXTURE4=84c4',
    'TEXTURE5=84c5 TEXTURE6=84c6 TEXTURE7=84c7 TEXTURE8=84c8 TEXTURE9=84c9',
    'TEXTURE10=84ca TEXTURE11=84cb TEXTURE12=84cc TEXTURE13=84cd',
    'TEXTURE14=84ce TEXTURE15=84cf TEXTURE16=84d0 TEXTURE17=84d1',
    'TEXTURE18=84d2 TEXTURE19=84d3 TEXTURE20=84d4 TEXTURE21=84d5',
    'TEXTURE22=84d6 TEXTURE23=84d7 TEXTURE24=84d8 TEXTURE25=84d9',
    'TEXTURE26=84da TEXTURE27=84db TEXTURE28=84dc TEXTURE29=84dd',
    'TEXTURE30=84de TEXTURE31=84df ACTIVE_TEXTURE=84e0 REPEAT=2901',
    'CLAMP_TO_EDGE=812f MIRRORED_REPEAT=8370 FLOAT_VEC2=8b50',
    'FLOAT_VEC3=8b51 FLOAT_VEC4=8b52 INT_VEC2=8b53 INT_VEC3=8b54',
    'INT_VEC4=8b55 BOOL=8b56 BOOL_VEC2=8b57 BOOL_VEC3=8b58 BOOL_VEC4=8b59',
    'FLOAT_MAT2=8b5a FLOAT_MAT3=8b5b FLOAT_MAT4=8b5c SAMPLER_2D=8b5e',
    'SAMPLER_CUBE=8b60 VERTEX_ATTRIB_ARRAY_ENABLED=8622',
    'VERTEX_ATTRIB_ARRAY_SIZE=8623 VERTEX_ATTRIB_ARRAY_STRIDE=8624',
    'VERTEX_ATTRIB_ARRAY_TYPE=8625 VERTEX_ATTRIB_ARRAY_NORMALIZED=886a',
    'VERTEX_ATTRIB_ARRAY_POINTER=8645',
    'VERTEX_ATTRIB_ARRAY_BUFFER_BINDING=889f',
    'IMPLEMENTATION_COLOR_READ_TYPE=8b9a',
    'IMPLEMENTATION_COLOR_READ_FORMAT=8b9b COMPILE_STATUS=8b81',
    'LOW_FLOAT=8df0 MEDIUM_FLOAT=8df1 HIGH_FLOAT=8df2 LOW_INT=8df3',
    'MEDIUM_INT=8df4 HIGH_INT=8df5 FRAMEBUFFER=8d40 RENDERBUFFER=8d41',
    'RGBA4=8056 RGB5_A1=8057 RGB565=8d62 DEPTH_COMPONENT16=81a5',
    'STENCIL_INDEX8=8d48 DEPTH_STENCIL=84f9 RENDERBUFFER_WIDTH=8d42',
    'RENDERBUFFER_HEIGHT=8d43 RENDERBUFFER_INTERNAL_FORMAT=8d44',
    'RENDERBUFFER_RED_SIZE=8d50 RENDERBUFFER_GREEN_SIZE=8d51',
    'RENDERBUFFER_BLUE_SIZE=8d52 RENDERBUFFER_ALPHA_SIZE=8d53',
    'RENDERBUFFER_DEPTH_SIZE=8d54 RENDERBUFFER_STENCIL_SIZE=8d55',
    'FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE=8cd0',
    'FRAMEBUFFER_ATTACHMENT_OBJECT_NAME=8cd1',
    'FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL=8cd2',
    'FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE=8cd3',
    'COLOR_ATTACHMENT0=8ce0 DEPTH_ATTACHMENT=8d00 STENCIL_ATTACHMENT=8d20',
    'DEPTH_STENCIL_ATTACHMENT=821a NONE=0 FRAMEBUFFER_COMPLETE=8cd5',
    'FRAMEBUFFER_INCOMPLETE_ATTACHMENT=8cd6',
    'FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT=8cd7',
    'FRAMEBUFFER_INCOMPLETE_DIMENSIONS=8cd9 FRAMEBUFFER_UNSUPPORTED=8cdd',
    'FRAMEBUFFER_BINDING=8ca6 RENDERBUFFER_BINDING=8ca7',
    'MAX_RENDERBUFFER_SIZE=84e8 INVALID_FRAMEBUFFER_OPERATION=506',
    'UNPACK_FLIP_Y_WEBGL=9240 UNPACK_PREMULTIPLY_ALPHA_WEBGL=9241',
    'CONTEXT_LOST_WEBGL=9242 UNPACK_COLORSPACE_CONVERSION_WEBGL=9243',
    'BROWSER_DEFAULT_WEBGL=9244 RGB8=8051 RGBA8=8058',
  ];
  const WEBGL2 = [
    'READ_BUFFER=c02 UNPACK_ROW_LENGTH=cf2 UNPACK_SKIP_ROWS=cf3',
    'UNPACK_SKIP_PIXELS=cf4 PACK_ROW_LENGTH=d02 PACK_SKIP_ROWS=d03',
    'PACK_SKIP_PIXELS=d04 COLOR=1800 DEPTH=1801 STENCIL=1802 RED=1903',
    'RGB10_A2=8059 TEXTURE_BINDING_3D=806a UNPACK_SKIP_IMAGES=806d',
    'UNPACK_IMAGE_HEIGHT=806e TEXTURE_3D=806f TEXTURE_WRAP_R=8072',
    'MAX_3D_TEXTURE_SIZE=8073 UNSIGNED_INT_2_10_10_10_REV=8368',
    'MAX_ELEMENTS_VERTICES=80e8 MAX_ELEMENTS_INDICES=80e9',
    'TEXTURE_MIN_LOD=813a TEXTURE_MAX_LOD=813b TEXTURE_BASE_LEVEL=813c',
    'TEXTURE_MAX_LEVEL=813d MIN=8007 MAX=8008 DEPTH_COMPONENT24=81a6',
    'MAX_TEXTURE_LOD_BIAS=84fd TEXTURE_COMPARE_MODE=884c',
    'TEXTURE_COMPARE_FUNC=884d CURRENT_QUERY=8865 QUERY_RESULT=8866',
    'QUERY_RESULT_AVAILABLE=8867 STREAM_READ=88e1 STREAM_COPY=88e2',
    'STATIC_READ=88e5 STATIC_COPY=88e6 DYNAMIC_READ=88e9 DYNAMIC_COPY=88ea',
    'MAX_DRAW_BUFFERS=8824 DRAW_BUFFER0=8825 DRAW_BUFFER1=8826',
    'DRAW_BUFFER2=8827 DRAW_BUFFER3=8828 DRAW_BUFFER4=8829',
    'DRAW_BUFFER5=882a DRAW_BUFFER6=882b DRAW_BUFFER7=882c',
    'DRAW_BUFFER8=882d DRAW_BUFFER9=882e DRAW_BUFFER10=882f',
    'DRAW_BUFFER11=8830 DRAW_BUFFER12=8831 DRAW_BUFFER13=8832',
    'DRAW_BUFFER14=8833 DRAW_BUFFER15=8834',
    'MAX_FRAGMENT_UNIFORM_COMPONENTS=8b49',
    'MAX_VERTEX_UNIFORM_COMPONENTS=8b4a SAMPLER_3D=8b5f',
    'SAMPLER_2D_SHADOW=8b62 FRAGMENT_SHADER_DERIVATIVE_HINT=8b8b',
    'PIXEL_PACK_BUFFER=88eb PIXEL_UNPACK_BUFFER=88ec',
    'PIXEL_PACK_BUFFER_BINDING=88ed PIXEL_UNPACK_BUFFER_BINDING=88ef',
    'SRGB=8c40 SRGB8=8c41 SRGB8_ALPHA8=8c43 COMPARE_REF_TO_TEXTURE=884e',
    'RGBA32F=8814 RGB32F=8815 RGBA16F=881a RGB16F=881b',
    'VERTEX_ATTRIB_ARRAY_INTEGER=88fd MAX_ARRAY_TEXTURE_LAYERS=88ff',
    'MIN_PROGRAM_TEXEL_OFFSET=8904 MAX_PROGRAM_TEXEL_OFFSET=8905',
    'MAX_VARYING_COMPONENTS=8b4b TEXTURE_2D_ARRAY=8c1a',
    'TEXTURE_BINDING_2D_ARRAY=8c1d R11F_G11F_B10F=8c3a',
    'UNSIGNED_INT_10F_11F_11F_REV=8c3b RGB9_E5=8c3d',
    'UNSIGNED_INT_5_9_9_9_REV=8c3e TRANSFORM_FEEDBACK_BUFFER_MODE=8c7f',
    'MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS=8c80',
    'TRANSFORM_FEEDBACK_VARYINGS=8c83 TRANSFORM_FEEDBACK_BUFFER_START=8c84',
    'TRANSFORM_FEEDBACK_BUFFER_SIZE=8c85',
    'TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN=8c88 RASTERIZER_DISCARD=8c89',
    'MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS=8c8a',
    'MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS=8c8b INTERLEAVED_ATTRIBS=8c8c',
    'SEPARATE_ATTRIBS=8c8d TRANSFORM_FEEDBACK_BUFFER=8c8e',
    'TRANSFORM_FEEDBACK_BUFFER_BINDING=8c8f RGBA32UI=8d70 RGB32UI=8d71',
    'RGBA16UI=8d76 RGB16UI=8d77 RGBA8UI=8d7c RGB8UI=8d7d RGBA32I=8d82',
    'RGB32I=8d83 RGBA16I=8d88 RGB16I=8d89 RGBA8I=8d8e RGB8I=8d8f',
    'RED_INTEGER=8d94 RGB_INTEGER=8d98 RGBA_INTEGER=8d99',
    'SAMPLER_2D_ARRAY=8dc1 SAMPLER_2D_ARRAY_SHADOW=8dc4',
    'FLOAT_MAT2x3=8b65 FLOAT_MAT2x4=8b66 FLOAT_MAT3x2=8b67',
    'FLOAT_MAT3x4=8b68 FLOAT_MAT4x2=8b69 FLOAT_MAT4x3=8b6a',
    'SAMPLER_CUBE_SHADOW=8dc5 UNSIGNED_INT_VEC2=8dc6 UNSIGNED_INT_VEC3=8dc7',
    'UNSIGNED_INT_VEC4=8dc8 INT_SAMPLER_2D=8dca INT_SAMPLER_3D=8dcb',
    'INT_SAMPLER_CUBE=8dcc INT_SAMPLER_2D_ARRAY=8dcf',
    'UNSIGNED_INT_SAMPLER_2D=8dd2 UNSIGNED_INT_SAMPLER_3D=8dd3',
    'UNSIGNED_INT_SAMPLER_CUBE=8dd4 UNSIGNED_INT_SAMPLER_2D_ARRAY=8dd7',
    'DEPTH_COMPONENT32F=8cac DEPTH32F_STENCIL8=8cad',
    'FLOAT_32_UNSIGNED_INT_24_8_REV=8dad',
    'FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING=8210',
    'FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE=8211',
    'FRAMEBUFFER_ATTACHMENT_RED_SIZE=8212',
    'FRAMEBUFFER_ATTACHMENT_GREEN_SIZE=8213',
    'FRAMEBUFFER_ATTACHMENT_BLUE_SIZE=8214',
    'FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE=8215',
    'FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE=8216',
    'FRAMEBUFFER_ATTACHMENT_STENCIL_SIZE=8217 FRAMEBUFFER_DEFAULT=8218',
    'UNSIGNED_INT_24_8=84fa DEPTH24_STENCIL8=88f0 UNSIGNED_NORMALIZED=8c17',
    'DRAW_FRAMEBUFFER_BINDING=8ca6 READ_FRAMEBUFFER=8ca8',
    'DRAW_FRAMEBUFFER=8ca9 READ_FRAMEBUFFER_BINDING=8caa',
    'RENDERBUFFER_SAMPLES=8cab FRAMEBUFFER_ATTACHMENT_TEXTURE_LAYER=8cd4',
    'MAX_COLOR_ATTACHMENTS=8cdf COLOR_ATTACHMENT1=8ce1',
    'COLOR_ATTACHMENT2=8ce2 COLOR_ATTACHMENT3=8ce3 COLOR_ATTACHMENT4=8ce4',
    'COLOR_ATTACHMENT5=8ce5 COLOR_ATTACHMENT6=8ce6 COLOR_ATTACHMENT7=8ce7',
    'COLOR_ATTACHMENT8=8ce8 COLOR_ATTACHMENT9=8ce9 COLOR_ATTACHMENT10=8cea',
    'COLOR_ATTACHMENT11=8ceb COLOR_ATTACHMENT12=8cec',
    'COLOR_ATTACHMENT13=8ced COLOR_ATTACHMENT14=8cee',
    'COLOR_ATTACHMENT15=8cef FRAMEBUFFER_INCOMPLETE_MULTISAMPLE=8d56',
    'MAX_SAMPLES=8d57 HALF_FLOAT=140b RG=8227 RG_INTEGER=8228 R8=8229',
    'RG8=822b R16F=822d R32F=822e RG16F=822f RG32F=8230 R8I=8231 R8UI=8232',
    'R16I=8233 R16UI=8234 R32I=8235 R32UI=8236 RG8I=8237 RG8UI=8238',
    'RG16I=8239 RG16UI=823a RG32I=823b RG32UI=823c',
    'VERTEX_ARRAY_BINDING=85b5 R8_SNORM=8f94 RG8_SNORM=8f95 RGB8_SNORM=8f96',
    'RGBA8_SNORM=8f97 SIGNED_NORMALIZED=8f9c COPY_READ_BUFFER=8f36',
    'COPY_WRITE_BUFFER=8f37 COPY_READ_BUFFER_BINDING=8f36',
    'COPY_WRITE_BUFFER_BINDING=8f37 UNIFORM_BUFFER=8a11',
    'UNIFORM_BUFFER_BINDING=8a28 UNIFORM_BUFFER_START=8a29',
    'UNIFORM_BUFFER_SIZE=8a2a MAX_VERTEX_UNIFORM_BLOCKS=8a2b',
    'MAX_FRAGMENT_UNIFORM_BLOCKS=8a2d MAX_COMBINED_UNIFORM_BLOCKS=8a2e',
    'MAX_UNIFORM_BUFFER_BINDINGS=8a2f MAX_UNIFORM_BLOCK_SIZE=8a30',
    'MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS=8a31',
    'MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS=8a33',
    'UNIFORM_BUFFER_OFFSET_ALIGNMENT=8a34 ACTIVE_UNIFORM_BLOCKS=8a36',
    'UNIFORM_TYPE=8a37 UNIFORM_SIZE=8a38 UNIFORM_BLOCK_INDEX=8a3a',
    'UNIFORM_OFFSET=8a3b UNIFORM_ARRAY_STRIDE=8a3c',
    'UNIFORM_MATRIX_STRIDE=8a3d UNIFORM_IS_ROW_MAJOR=8a3e',
    'UNIFORM_BLOCK_BINDING=8a3f UNIFORM_BLOCK_DATA_SIZE=8a40',
    'UNIFORM_BLOCK_ACTIVE_UNIFORMS=8a42',
    'UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES=8a43',
    'UNIFORM_BLOCK_REFERENCED_BY_VERTEX_SHADER=8a44',
    'UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER=8a46',
    'INVALID_INDEX=ffffffff MAX_VERTEX_OUTPUT_COMPONENTS=9122',
    'MAX_FRAGMENT_INPUT_COMPONENTS=9125 MAX_SERVER_WAIT_TIMEOUT=9111',
    'OBJECT_TYPE=9112 SYNC_CONDITION=9113 SYNC_STATUS=9114 SYNC_FLAGS=9115',
    'SYNC_FENCE=9116 SYNC_GPU_COMMANDS_COMPLETE=9117 UNSIGNALED=9118',
    'SIGNALED=9119 ALREADY_SIGNALED=911a TIMEOUT_EXPIRED=911b',
    'CONDITION_SATISFIED=911c WAIT_FAILED=911d SYNC_FLUSH_COMMANDS_BIT=1',
    'VERTEX_ATTRIB_ARRAY_DIVISOR=88fe ANY_SAMPLES_PASSED=8c2f',
    'ANY_SAMPLES_PASSED_CONSERVATIVE=8d6a SAMPLER_BINDING=8919',
    'RGB10_A2UI=906f INT_2_10_10_10_REV=8d9f TRANSFORM_FEEDBACK=8e22',
    'TRANSFORM_FEEDBACK_PAUSED=8e23 TRANSFORM_FEEDBACK_ACTIVE=8e24',
    'TRANSFORM_FEEDBACK_BINDING=8e25 TEXTURE_IMMUTABLE_FORMAT=912f',
    'MAX_ELEMENT_INDEX=8d6b TEXTURE_IMMUTABLE_LEVELS=82df',
    'TIMEOUT_IGNORED=-1 MAX_CLIENT_WAIT_TIMEOUT_WEBGL=9247',
  ];
  const constantsOf = (lines: string[]): [string, number][] =>
    lines.flatMap((line) =>
      line.split(' ').map((pair): [string, number] => {
        const at = pair.indexOf('=');
        return [pair.slice(0, at), parseInt(pair.slice(at + 1), 16)];
      }),
    );
  const ONE = constantsOf(WEBGL1);
  const TWO = ONE.concat(constantsOf(WEBGL2));
  const K: Record<string, number> = Object.fromEntries(TWO);

  const illegal = (): never => {
    throw new TypeError('Illegal constructor');
  };
  /** An interface a page can name and test for, and not construct. */
  const iface = (name: string, base?: Any): Any => {
    const C: Any = base
      ? class extends base {
          constructor() {
            super();
            illegal();
          }
        }
      : class {
          constructor() {
            illegal();
          }
        };
    Object.defineProperty(C, 'name', { value: name });
    return C;
  };
  /** A made object of an interface, past its constructor, with what this
   *  keeps on it out of a page's enumeration. */
  const make = (C: Any, fields: Any = {}): Any => {
    const o = Object.create(C.prototype);
    for (const [key, value] of Object.entries(fields)) {
      Object.defineProperty(o, key, { value, writable: true });
    }
    return o;
  };
  const constants = (C: Any, list: [string, number][]): void => {
    for (const [name, value] of list) {
      const desc = { value, enumerable: true };
      Object.defineProperty(C, name, desc);
      Object.defineProperty(C.prototype, name, desc);
    }
  };

  // --- the objects --------------------------------------------------------------

  /** What each object starts with: not deleted. */
  const ALIVE = { _deleted: false };

  const WebGLObject = iface('WebGLObject');
  const WebGLBuffer = iface('WebGLBuffer', WebGLObject);
  const WebGLFramebuffer = iface('WebGLFramebuffer', WebGLObject);
  const WebGLProgram = iface('WebGLProgram', WebGLObject);
  const WebGLRenderbuffer = iface('WebGLRenderbuffer', WebGLObject);
  const WebGLShader = iface('WebGLShader', WebGLObject);
  const WebGLTexture = iface('WebGLTexture', WebGLObject);
  const WebGLQuery = iface('WebGLQuery', WebGLObject);
  const WebGLSampler = iface('WebGLSampler', WebGLObject);
  const WebGLSync = iface('WebGLSync', WebGLObject);
  const WebGLTransformFeedback = iface('WebGLTransformFeedback', WebGLObject);
  const WebGLVertexArrayObject = iface('WebGLVertexArrayObject', WebGLObject);
  const WebGLUniformLocation = iface('WebGLUniformLocation');
  const WebGLActiveInfo = iface('WebGLActiveInfo');
  const WebGLShaderPrecisionFormat = iface('WebGLShaderPrecisionFormat');
  const WebGLRenderingContext = iface('WebGLRenderingContext');
  const WebGL2RenderingContext = iface('WebGL2RenderingContext');
  constants(WebGLRenderingContext, ONE);
  constants(WebGL2RenderingContext, TWO);
  /** An attribute on a prototype, its getter and its setter named as Web
   *  IDL names them. */
  const attribute = (
    C: Any,
    name: string,
    get: (self: Any) => Any,
    set?: (self: Any, value: Any) => void,
  ): void => {
    const desc = Object.getOwnPropertyDescriptor(
      set
        ? {
            get [name]() {
              return get(this);
            },
            set [name](value: Any) {
              set(this, value);
            },
          }
        : {
            get [name]() {
              return get(this);
            },
          },
      name,
    )!;
    Object.defineProperty(C.prototype, name, { ...desc, enumerable: true });
  };
  /** What an object of these answers, which its interface's getters read. */
  const held = new WeakMap<object, Any>();
  const holds = (C: Any, names: string[]): void => {
    for (const name of names) {
      attribute(C, name, (self) => {
        const of = apply(heldBy, held, [self]);
        if (!of || !(name in of)) throw new TypeError('Illegal invocation');
        return of[name];
      });
    }
  };
  const heldBy = WeakMap.prototype.get;
  /** An object of an interface whose attributes are `fields`. */
  const holding = (C: Any, fields: Any): Any => {
    const o = make(C);
    held.set(o, fields);
    return o;
  };
  holds(WebGLActiveInfo, ['size', 'type', 'name']);
  holds(WebGLShaderPrecisionFormat, ['rangeMin', 'rangeMax', 'precision']);
  attribute(
    WebGLObject,
    'label',
    (self) => {
      if (!(self instanceof WebGLObject)) {
        throw new TypeError('Illegal invocation');
      }
      return apply(heldBy, held, [self]) ?? '';
    },
    (self, value) => {
      if (!(self instanceof WebGLObject)) {
        throw new TypeError('Illegal invocation');
      }
      held.set(self, `${value}`);
    },
  );
  class WebGLContextEvent extends (Event as Any) {
    constructor(type: Any, init: Any = {}) {
      super(type, init);
      held.set(this, { statusMessage: `${init?.statusMessage ?? ''}` });
    }
  }
  holds(WebGLContextEvent, ['statusMessage']);

  // --- the context ----------------------------------------------------------

  // The limits a context answers: Chrome's on a Mac.
  const LIMITS: Record<string, Any> = {
    MAX_TEXTURE_SIZE: 8192,
    MAX_CUBE_MAP_TEXTURE_SIZE: 16384,
    MAX_RENDERBUFFER_SIZE: 8192,
    MAX_TEXTURE_IMAGE_UNITS: 32,
    MAX_VERTEX_TEXTURE_IMAGE_UNITS: 32,
    MAX_COMBINED_TEXTURE_IMAGE_UNITS: 64,
    MAX_VERTEX_ATTRIBS: 16,
    MAX_VERTEX_UNIFORM_VECTORS: 4096,
    MAX_VARYING_VECTORS: 31,
    MAX_FRAGMENT_UNIFORM_VECTORS: 4096,
    MAX_VIEWPORT_DIMS: () => new Int32Array([8192, 8192]),
    ALIASED_LINE_WIDTH_RANGE: () => new Float32Array([1, 1]),
    ALIASED_POINT_SIZE_RANGE: () => new Float32Array([1, 1023]),
    SUBPIXEL_BITS: 4,
    RED_BITS: 8,
    GREEN_BITS: 8,
    BLUE_BITS: 8,
    ALPHA_BITS: 8,
    DEPTH_BITS: 24,
    STENCIL_BITS: 0,
    SAMPLES: 0,
    SAMPLE_BUFFERS: 0,
    VENDOR: 'WebKit',
    RENDERER: 'WebKit WebGL',
    COMPRESSED_TEXTURE_FORMATS: () => new Uint32Array(0),
    IMPLEMENTATION_COLOR_READ_FORMAT: 0x1908,
    IMPLEMENTATION_COLOR_READ_TYPE: 0x1401,
  };
  const LIMITS2: Record<string, Any> = {
    MAX_SAMPLES: 4,
    MAX_3D_TEXTURE_SIZE: 2048,
    MAX_ARRAY_TEXTURE_LAYERS: 2048,
    MAX_DRAW_BUFFERS: 6,
    MAX_COLOR_ATTACHMENTS: 6,
    MAX_UNIFORM_BUFFER_BINDINGS: 72,
    MAX_UNIFORM_BLOCK_SIZE: 65536,
    MAX_VERTEX_UNIFORM_BLOCKS: 14,
    MAX_FRAGMENT_UNIFORM_BLOCKS: 14,
    MAX_COMBINED_UNIFORM_BLOCKS: 60,
    UNIFORM_BUFFER_OFFSET_ALIGNMENT: 256,
    MAX_VERTEX_UNIFORM_COMPONENTS: 16384,
    MAX_FRAGMENT_UNIFORM_COMPONENTS: 16384,
    MAX_VARYING_COMPONENTS: 124,
    MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS: 1130496,
    MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS: 1130496,
    MAX_ELEMENT_INDEX: 1073741823,
    MAX_ELEMENTS_INDICES: 2147483647,
    MAX_ELEMENTS_VERTICES: 2147483647,
    MAX_TEXTURE_LOD_BIAS: 15,
    MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS: 4,
    MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS: 128,
    MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS: 4,
    MAX_VERTEX_OUTPUT_COMPONENTS: 128,
    MAX_FRAGMENT_INPUT_COMPONENTS: 128,
    MIN_PROGRAM_TEXEL_OFFSET: -8,
    MAX_PROGRAM_TEXEL_OFFSET: 7,
    MAX_SERVER_WAIT_TIMEOUT: 0,
  };

  /** Where `bindX` puts each kind of object, by target, and the
   *  `getParameter` name each is read back by. */
  const BINDINGS: [string, string][] = [
    ['ARRAY_BUFFER', 'ARRAY_BUFFER_BINDING'],
    ['ELEMENT_ARRAY_BUFFER', 'ELEMENT_ARRAY_BUFFER_BINDING'],
    ['COPY_READ_BUFFER', 'COPY_READ_BUFFER_BINDING'],
    ['COPY_WRITE_BUFFER', 'COPY_WRITE_BUFFER_BINDING'],
    ['PIXEL_PACK_BUFFER', 'PIXEL_PACK_BUFFER_BINDING'],
    ['PIXEL_UNPACK_BUFFER', 'PIXEL_UNPACK_BUFFER_BINDING'],
    ['TRANSFORM_FEEDBACK_BUFFER', 'TRANSFORM_FEEDBACK_BUFFER_BINDING'],
    ['UNIFORM_BUFFER', 'UNIFORM_BUFFER_BINDING'],
    ['RENDERBUFFER', 'RENDERBUFFER_BINDING'],
    ['TEXTURE_2D', 'TEXTURE_BINDING_2D'],
    ['TEXTURE_CUBE_MAP', 'TEXTURE_BINDING_CUBE_MAP'],
    ['TEXTURE_3D', 'TEXTURE_BINDING_3D'],
    ['TEXTURE_2D_ARRAY', 'TEXTURE_BINDING_2D_ARRAY'],
  ];
  const BOUND_BY: Record<number, string> = {};
  for (const [target, binding] of BINDINGS) BOUND_BY[K[target]] = binding;

  const UNIT_BINDINGS = BINDINGS.map(([, binding]) => binding).filter((name) =>
    name.startsWith('TEXTURE_BINDING'),
  );

  /** The state a context starts with that `getParameter` reads back. */
  const initialState = (
    width: number,
    height: number,
  ): Record<string, Any> => ({
    VIEWPORT: [0, 0, width, height],
    SCISSOR_BOX: [0, 0, width, height],
    COLOR_CLEAR_VALUE: [0, 0, 0, 0],
    COLOR_WRITEMASK: [true, true, true, true],
    BLEND_COLOR: [0, 0, 0, 0],
    DEPTH_RANGE: [0, 1],
    DEPTH_CLEAR_VALUE: 1,
    STENCIL_CLEAR_VALUE: 0,
    DEPTH_WRITEMASK: true,
    DEPTH_FUNC: K.LESS,
    CULL_FACE_MODE: K.BACK,
    FRONT_FACE: K.CCW,
    LINE_WIDTH: 1,
    POLYGON_OFFSET_FACTOR: 0,
    POLYGON_OFFSET_UNITS: 0,
    SAMPLE_COVERAGE_VALUE: 1,
    SAMPLE_COVERAGE_INVERT: false,
    BLEND_SRC_RGB: K.ONE,
    BLEND_SRC_ALPHA: K.ONE,
    BLEND_DST_RGB: K.ZERO,
    BLEND_DST_ALPHA: K.ZERO,
    BLEND_EQUATION_RGB: K.FUNC_ADD,
    BLEND_EQUATION_ALPHA: K.FUNC_ADD,
    STENCIL_FUNC: K.ALWAYS,
    STENCIL_REF: 0,
    STENCIL_VALUE_MASK: 0x7fffffff,
    STENCIL_WRITEMASK: 0x7fffffff,
    STENCIL_FAIL: K.KEEP,
    STENCIL_PASS_DEPTH_FAIL: K.KEEP,
    STENCIL_PASS_DEPTH_PASS: K.KEEP,
    STENCIL_BACK_FUNC: K.ALWAYS,
    STENCIL_BACK_REF: 0,
    STENCIL_BACK_VALUE_MASK: 0x7fffffff,
    STENCIL_BACK_WRITEMASK: 0x7fffffff,
    STENCIL_BACK_FAIL: K.KEEP,
    STENCIL_BACK_PASS_DEPTH_FAIL: K.KEEP,
    STENCIL_BACK_PASS_DEPTH_PASS: K.KEEP,
    ACTIVE_TEXTURE: K.TEXTURE0,
    CURRENT_PROGRAM: null,
    FRAMEBUFFER_BINDING: null,
    DRAW_FRAMEBUFFER_BINDING: null,
    READ_FRAMEBUFFER_BINDING: null,
    VERTEX_ARRAY_BINDING: null,
    TRANSFORM_FEEDBACK_BINDING: null,
    SAMPLER_BINDING: null,
    PACK_ALIGNMENT: 4,
    UNPACK_ALIGNMENT: 4,
    PACK_ROW_LENGTH: 0,
    PACK_SKIP_PIXELS: 0,
    PACK_SKIP_ROWS: 0,
    UNPACK_ROW_LENGTH: 0,
    UNPACK_IMAGE_HEIGHT: 0,
    UNPACK_SKIP_PIXELS: 0,
    UNPACK_SKIP_ROWS: 0,
    UNPACK_SKIP_IMAGES: 0,
    UNPACK_FLIP_Y_WEBGL: false,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: false,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: K.BROWSER_DEFAULT_WEBGL,
    GENERATE_MIPMAP_HINT: K.DONT_CARE,
    FRAGMENT_SHADER_DERIVATIVE_HINT: K.DONT_CARE,
    READ_BUFFER: K.BACK,
    DRAW_BUFFER0: K.BACK,
    ...Object.fromEntries(BINDINGS.map(([, binding]) => [binding, null])),
  });
  /** Which values `getParameter` hands back as typed arrays. */
  const TYPED: Record<string, Any> = {
    VIEWPORT: Int32Array,
    SCISSOR_BOX: Int32Array,
    COLOR_CLEAR_VALUE: Float32Array,
    BLEND_COLOR: Float32Array,
    DEPTH_RANGE: Float32Array,
  };
  /** A value's name, WebGL 1's where two share it: `DRAW_FRAMEBUFFER_BINDING`
   *  is `FRAMEBUFFER_BINDING`. */
  const NAMES: Record<number, string> = {};
  for (const [name, value] of TWO) NAMES[value] ??= name;

  /** What a context keeps, behind a private field of the page's. */
  const stateOf = new WeakMap<object, Any>();
  const own = (gl: Any): Any => {
    const s = stateOf.get(gl);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };

  /**
   * What `vertexAttribPointer` and its kin said of an attribute: the array
   * state, which is the bound vertex array's (WebGL 2, 3.7.10), its own or
   * the context's default one's, and the current value, which is the
   * context's (`CURRENT_VERTEX_ATTRIB`). Read back by `getVertexAttrib`.
   */
  const attribArrays = new WeakMap<object, Map<number, Any>>();
  const arrayOf = (gl: Any, index: Any): Any => {
    const s = own(gl);
    const owner = s.params.VERTEX_ARRAY_BINDING ?? s;
    let arrays = attribArrays.get(owner);
    if (!arrays) attribArrays.set(owner, (arrays = new Map()));
    const i = Number(index) >>> 0;
    let a = arrays.get(i);
    if (!a) {
      a = {
        enabled: false,
        size: 4,
        stride: 0,
        type: K.FLOAT,
        normalized: false,
        integer: false,
        divisor: 0,
        buffer: null,
        offset: 0,
      };
      arrays.set(i, a);
    }
    return a;
  };
  /** An attribute's current value, as its setter last made it: four
   *  floats, ints or unsigned ints, and `0, 0, 0, 1` until one is set. */
  const currentOf = (gl: Any, index: Any): Any => {
    const s = own(gl);
    s.current ??= new Map();
    const i = Number(index) >>> 0;
    return s.current.get(i) ?? { kind: Float32Array, values: [0, 0, 0, 1] };
  };
  /** A vertex attribute's current value set, from four numbers or a list
   *  of as many as its setter takes, the rest from `0, 0, 0, 1`. */
  const setCurrent = (gl: Any, index: Any, kind: Any, given: Any[]): void => {
    const s = own(gl);
    s.current ??= new Map();
    const values = [0, 0, 0, 1];
    for (let i = 0; i < given.length && i < 4; i += 1) {
      values[i] = Number(given[i]);
    }
    s.current.set(Number(index) >>> 0, { kind, values });
  };

  /** The methods both contexts have, WebGL 1's, by what they answer. */
  const methods: Record<string, (this: Any, ...args: Any[]) => Any> = {
    getContextAttributes() {
      const s = own(this);
      return s.lost ? null : { ...s.attributes };
    },
    isContextLost() {
      return own(this).lost;
    },
    getSupportedExtensions() {
      return own(this).lost ? null : [];
    },
    getExtension() {
      return null;
    },
    getError() {
      return own(this).lost ? K.CONTEXT_LOST_WEBGL : K.NO_ERROR;
    },
    getParameter(pname: Any) {
      const s = own(this);
      const name = NAMES[pname];
      if (s.lost || name === undefined) return null;
      if (name === 'VERSION') {
        return s.two
          ? 'WebGL 2.0 (OpenGL ES 3.0 Chromium)'
          : 'WebGL 1.0 (OpenGL ES 2.0 Chromium)';
      }
      if (name === 'SHADING_LANGUAGE_VERSION') {
        return s.two
          ? 'WebGL GLSL ES 3.00 (OpenGL ES GLSL ES 3.0 Chromium)'
          : 'WebGL GLSL ES 1.0 (OpenGL ES GLSL ES 1.0 Chromium)';
      }
      if (name in s.enabled) return s.enabled[name];
      // the drawing buffer's, as the context was asked to make it, where
      // no framebuffer of the page's is bound
      if (!s.params.FRAMEBUFFER_BINDING) {
        if (name === 'ALPHA_BITS') return s.attributes.alpha ? 8 : 0;
        if (name === 'DEPTH_BITS') return s.attributes.depth ? 24 : 0;
        if (name === 'STENCIL_BITS') return s.attributes.stencil ? 8 : 0;
      }
      if (name in s.params) {
        const v = s.params[name];
        if (name === 'COLOR_WRITEMASK') return v.slice();
        return TYPED[name] ? new TYPED[name](v) : v;
      }
      const limit =
        name in LIMITS ? LIMITS[name] : s.two ? LIMITS2[name] : undefined;
      if (limit === undefined) return null;
      return typeof limit === 'function' ? limit() : limit;
    },
    getShaderPrecisionFormat(_shaderType: Any, precision: Any) {
      const int = precision >= K.LOW_INT;
      return holding(WebGLShaderPrecisionFormat, {
        rangeMin: int ? 31 : 127,
        rangeMax: int ? 30 : 127,
        precision: int ? 0 : 23,
      });
    },
    enable(cap: Any) {
      const name = NAMES[cap];
      if (name in own(this).enabled) own(this).enabled[name] = true;
    },
    disable(cap: Any) {
      const name = NAMES[cap];
      if (name in own(this).enabled) own(this).enabled[name] = false;
    },
    isEnabled(cap: Any) {
      return !!own(this).enabled[NAMES[cap]];
    },
    viewport(x: Any, y: Any, w: Any, h: Any) {
      own(this).params.VIEWPORT = [x, y, w, h].map(Number);
    },
    scissor(x: Any, y: Any, w: Any, h: Any) {
      own(this).params.SCISSOR_BOX = [x, y, w, h].map(Number);
    },
    clearColor(r: Any, g: Any, b: Any, a: Any) {
      own(this).params.COLOR_CLEAR_VALUE = [r, g, b, a].map(Number);
    },
    clearDepth(d: Any) {
      own(this).params.DEPTH_CLEAR_VALUE = Number(d);
    },
    clearStencil(v: Any) {
      own(this).params.STENCIL_CLEAR_VALUE = Number(v);
    },
    colorMask(r: Any, g: Any, b: Any, a: Any) {
      own(this).params.COLOR_WRITEMASK = [r, g, b, a].map(Boolean);
    },
    depthMask(flag: Any) {
      own(this).params.DEPTH_WRITEMASK = !!flag;
    },
    depthFunc(f: Any) {
      own(this).params.DEPTH_FUNC = f;
    },
    depthRange(near: Any, far: Any) {
      own(this).params.DEPTH_RANGE = [Number(near), Number(far)];
    },
    cullFace(mode: Any) {
      own(this).params.CULL_FACE_MODE = mode;
    },
    frontFace(mode: Any) {
      own(this).params.FRONT_FACE = mode;
    },
    lineWidth(w: Any) {
      own(this).params.LINE_WIDTH = Number(w);
    },
    polygonOffset(factor: Any, units: Any) {
      const p = own(this).params;
      p.POLYGON_OFFSET_FACTOR = Number(factor);
      p.POLYGON_OFFSET_UNITS = Number(units);
    },
    sampleCoverage(value: Any, invert: Any) {
      const p = own(this).params;
      p.SAMPLE_COVERAGE_VALUE = Number(value);
      p.SAMPLE_COVERAGE_INVERT = !!invert;
    },
    blendColor(r: Any, g: Any, b: Any, a: Any) {
      own(this).params.BLEND_COLOR = [r, g, b, a].map(Number);
    },
    blendEquation(mode: Any) {
      methods.blendEquationSeparate.call(this, mode, mode);
    },
    blendEquationSeparate(rgb: Any, alpha: Any) {
      const p = own(this).params;
      p.BLEND_EQUATION_RGB = rgb;
      p.BLEND_EQUATION_ALPHA = alpha;
    },
    blendFunc(src: Any, dst: Any) {
      methods.blendFuncSeparate.call(this, src, dst, src, dst);
    },
    blendFuncSeparate(srcRgb: Any, dstRgb: Any, srcAlpha: Any, dstAlpha: Any) {
      const p = own(this).params;
      p.BLEND_SRC_RGB = srcRgb;
      p.BLEND_DST_RGB = dstRgb;
      p.BLEND_SRC_ALPHA = srcAlpha;
      p.BLEND_DST_ALPHA = dstAlpha;
    },
    stencilFunc(func: Any, ref: Any, mask: Any) {
      methods.stencilFuncSeparate.call(this, K.FRONT_AND_BACK, func, ref, mask);
    },
    stencilFuncSeparate(face: Any, func: Any, ref: Any, mask: Any) {
      const p = own(this).params;
      if (face !== K.BACK) {
        p.STENCIL_FUNC = func;
        p.STENCIL_REF = ref;
        p.STENCIL_VALUE_MASK = mask;
      }
      if (face !== K.FRONT) {
        p.STENCIL_BACK_FUNC = func;
        p.STENCIL_BACK_REF = ref;
        p.STENCIL_BACK_VALUE_MASK = mask;
      }
    },
    stencilMask(mask: Any) {
      methods.stencilMaskSeparate.call(this, K.FRONT_AND_BACK, mask);
    },
    stencilMaskSeparate(face: Any, mask: Any) {
      const p = own(this).params;
      if (face !== K.BACK) p.STENCIL_WRITEMASK = mask;
      if (face !== K.FRONT) p.STENCIL_BACK_WRITEMASK = mask;
    },
    stencilOp(fail: Any, zfail: Any, zpass: Any) {
      methods.stencilOpSeparate.call(
        this,
        K.FRONT_AND_BACK,
        fail,
        zfail,
        zpass,
      );
    },
    stencilOpSeparate(face: Any, fail: Any, zfail: Any, zpass: Any) {
      const p = own(this).params;
      if (face !== K.BACK) {
        p.STENCIL_FAIL = fail;
        p.STENCIL_PASS_DEPTH_FAIL = zfail;
        p.STENCIL_PASS_DEPTH_PASS = zpass;
      }
      if (face !== K.FRONT) {
        p.STENCIL_BACK_FAIL = fail;
        p.STENCIL_BACK_PASS_DEPTH_FAIL = zfail;
        p.STENCIL_BACK_PASS_DEPTH_PASS = zpass;
      }
    },
    hint(target: Any, mode: Any) {
      const name = NAMES[target];
      if (name in own(this).params) own(this).params[name] = mode;
    },
    pixelStorei(pname: Any, param: Any) {
      const name = NAMES[pname];
      const p = own(this).params;
      if (!(name in p)) return;
      p[name] = typeof p[name] === 'boolean' ? !!param : Number(param);
    },
    activeTexture(unit: Any) {
      const s = own(this);
      const p = s.params;
      // a texture is bound to the unit that is active, each with its own
      const units: Any = (s.units ??= {});
      const left: Any = (units[p.ACTIVE_TEXTURE] = {});
      const now = units[unit] ?? {};
      for (const name of UNIT_BINDINGS) {
        left[name] = p[name];
        const held = now[name];
        p[name] = held && !held._deleted ? held : null;
      }
      p.ACTIVE_TEXTURE = unit;
    },

    // objects: made, bound, told apart, and deleted
    createBuffer() {
      return make(WebGLBuffer, ALIVE);
    },
    createFramebuffer() {
      return make(WebGLFramebuffer, ALIVE);
    },
    createRenderbuffer() {
      return make(WebGLRenderbuffer, ALIVE);
    },
    createTexture() {
      return make(WebGLTexture, ALIVE);
    },
    createProgram() {
      return make(WebGLProgram, { _shaders: [] as Any[], _deleted: false });
    },
    createShader(type: Any) {
      if (type !== K.VERTEX_SHADER && type !== K.FRAGMENT_SHADER) return null;
      return make(WebGLShader, { _type: type, _source: '', _deleted: false });
    },
    isBuffer(o: Any) {
      return o instanceof WebGLBuffer && !o._deleted;
    },
    isFramebuffer(o: Any) {
      return o instanceof WebGLFramebuffer && !o._deleted;
    },
    isRenderbuffer(o: Any) {
      return o instanceof WebGLRenderbuffer && !o._deleted;
    },
    isTexture(o: Any) {
      return o instanceof WebGLTexture && !o._deleted;
    },
    isProgram(o: Any) {
      return o instanceof WebGLProgram && !o._deleted;
    },
    isShader(o: Any) {
      return o instanceof WebGLShader && !o._deleted;
    },
    bindBuffer(target: Any, buffer: Any) {
      bind(this, target, buffer);
    },
    bindRenderbuffer(target: Any, buffer: Any) {
      bind(this, target, buffer);
    },
    bindTexture(target: Any, texture: Any) {
      bind(this, target, texture);
    },
    bindFramebuffer(target: Any, framebuffer: Any) {
      const p = own(this).params;
      const fb = framebuffer ?? null;
      if (target !== K.READ_FRAMEBUFFER) p.FRAMEBUFFER_BINDING = fb;
      if (target !== K.DRAW_FRAMEBUFFER) p.READ_FRAMEBUFFER_BINDING = fb;
    },
    useProgram(program: Any) {
      own(this).params.CURRENT_PROGRAM = program ?? null;
    },
    deleteBuffer(o: Any) {
      gone(this, o);
    },
    deleteFramebuffer(o: Any) {
      gone(this, o);
    },
    deleteRenderbuffer(o: Any) {
      gone(this, o);
    },
    deleteTexture(o: Any) {
      gone(this, o);
    },
    deleteProgram(o: Any) {
      gone(this, o);
    },
    deleteShader(o: Any) {
      gone(this, o);
    },
    checkFramebufferStatus() {
      return own(this).lost ? 0 : K.FRAMEBUFFER_COMPLETE;
    },

    // shaders and programs: each compiles and links, and has no active
    // uniform or attribute to report
    shaderSource(shader: Any, source: Any) {
      if (shader instanceof WebGLShader) shader._source = String(source);
    },
    getShaderSource(shader: Any) {
      return shader instanceof WebGLShader ? shader._source : null;
    },
    getShaderParameter(shader: Any, pname: Any) {
      if (!(shader instanceof WebGLShader)) return null;
      if (pname === K.SHADER_TYPE) return shader._type;
      if (pname === K.DELETE_STATUS) return !!shader._deleted;
      if (pname === K.COMPILE_STATUS) return true;
      return null;
    },
    getShaderInfoLog(shader: Any) {
      return shader instanceof WebGLShader ? '' : null;
    },
    attachShader(program: Any, shader: Any) {
      if (
        program instanceof WebGLProgram &&
        !program._shaders.includes(shader)
      ) {
        program._shaders.push(shader);
      }
    },
    detachShader(program: Any, shader: Any) {
      if (program instanceof WebGLProgram) {
        program._shaders = program._shaders.filter((s: Any) => s !== shader);
      }
    },
    getAttachedShaders(program: Any) {
      return program instanceof WebGLProgram ? program._shaders.slice() : null;
    },
    getProgramParameter(program: Any, pname: Any) {
      if (!(program instanceof WebGLProgram)) return null;
      switch (pname) {
        case K.DELETE_STATUS:
          return !!program._deleted;
        case K.LINK_STATUS:
        case K.VALIDATE_STATUS:
          return true;
        case K.ATTACHED_SHADERS:
          return program._shaders.length;
        case K.TRANSFORM_FEEDBACK_BUFFER_MODE:
          return K.SEPARATE_ATTRIBS;
        case K.ACTIVE_ATTRIBUTES:
        case K.ACTIVE_UNIFORMS:
        case K.ACTIVE_UNIFORM_BLOCKS:
        case K.TRANSFORM_FEEDBACK_VARYINGS:
          return 0;
      }
      return null;
    },
    getProgramInfoLog(program: Any) {
      return program instanceof WebGLProgram ? '' : null;
    },
    getActiveAttrib() {
      return null;
    },
    getActiveUniform() {
      return null;
    },
    getAttribLocation() {
      return -1;
    },
    getUniformLocation() {
      return null;
    },
    getUniform() {
      return null;
    },

    // reads of what is drawn, of which there is none
    readPixels(...args: Any[]) {
      const out = args.find((a) => ArrayBuffer.isView(a));
      if (out)
        new Uint8Array(out.buffer, out.byteOffset, out.byteLength).fill(0);
    },
    getBufferParameter() {
      return null;
    },
    getTexParameter() {
      return null;
    },
    getRenderbufferParameter() {
      return null;
    },
    getFramebufferAttachmentParameter() {
      return null;
    },
    getVertexAttrib(index: Any, pname: Any) {
      if (own(this).lost) return null;
      if (pname === K.CURRENT_VERTEX_ATTRIB) {
        const { kind, values } = currentOf(this, index);
        return new kind(values);
      }
      const a = arrayOf(this, index);
      switch (pname) {
        case K.VERTEX_ATTRIB_ARRAY_ENABLED:
          return a.enabled;
        case K.VERTEX_ATTRIB_ARRAY_SIZE:
          return a.size;
        case K.VERTEX_ATTRIB_ARRAY_STRIDE:
          return a.stride;
        case K.VERTEX_ATTRIB_ARRAY_TYPE:
          return a.type;
        case K.VERTEX_ATTRIB_ARRAY_NORMALIZED:
          return a.normalized;
        case K.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING:
          return a.buffer;
      }
      if (own(this).two) {
        if (pname === K.VERTEX_ATTRIB_ARRAY_INTEGER) return a.integer;
        if (pname === K.VERTEX_ATTRIB_ARRAY_DIVISOR) return a.divisor;
      }
      return null;
    },
    getVertexAttribOffset(index: Any, pname: Any) {
      return pname === K.VERTEX_ATTRIB_ARRAY_POINTER
        ? arrayOf(this, index).offset
        : 0;
    },
    vertexAttribPointer(
      index: Any,
      size: Any,
      type: Any,
      normalized: Any,
      stride: Any,
      offset: Any,
    ) {
      const a = arrayOf(this, index);
      a.size = Number(size);
      a.type = Number(type);
      a.normalized = !!normalized;
      a.stride = Number(stride);
      a.offset = Number(offset);
      a.integer = false;
      a.buffer = own(this).params.ARRAY_BUFFER_BINDING ?? null;
    },
    enableVertexAttribArray(index: Any) {
      arrayOf(this, index).enabled = true;
    },
    disableVertexAttribArray(index: Any) {
      arrayOf(this, index).enabled = false;
    },
    ...Object.fromEntries(
      ['1', '2', '3', '4'].flatMap((n) => [
        [
          `vertexAttrib${n}f`,
          function (this: Any, index: Any, ...v: Any[]) {
            setCurrent(this, index, Float32Array, v.slice(0, Number(n)));
          },
        ],
        [
          `vertexAttrib${n}fv`,
          function (this: Any, index: Any, v: Any) {
            setCurrent(
              this,
              index,
              Float32Array,
              Array.from(v ?? []).slice(0, Number(n)),
            );
          },
        ],
      ]),
    ),
  };
  // what draws, uploads or sets what a draw reads: taken, and nothing done
  for (const name of [
    'bindAttribLocation',
    'bufferData',
    'bufferSubData',
    'clear',
    'compileShader',
    'compressedTexImage2D',
    'compressedTexSubImage2D',
    'copyTexImage2D',
    'copyTexSubImage2D',
    'disableVertexAttribArray',
    'drawArrays',
    'drawElements',
    'drawingBufferStorage',
    'enableVertexAttribArray',
    'finish',
    'flush',
    'framebufferRenderbuffer',
    'framebufferTexture2D',
    'generateMipmap',
    'linkProgram',
    'renderbufferStorage',
    'texImage2D',
    'texParameterf',
    'texParameteri',
    'texSubImage2D',
    'validateProgram',
    'vertexAttribPointer',
    'vertexAttrib1f',
    'vertexAttrib1fv',
    'vertexAttrib2f',
    'vertexAttrib2fv',
    'vertexAttrib3f',
    'vertexAttrib3fv',
    'vertexAttrib4f',
    'vertexAttrib4fv',
    ...['1', '2', '3', '4'].flatMap((n) =>
      ['f', 'fv', 'i', 'iv'].map((t) => `uniform${n}${t}`),
    ),
    'uniformMatrix2fv',
    'uniformMatrix3fv',
    'uniformMatrix4fv',
  ]) {
    methods[name] ??= () => {};
  }

  /** WebGL 2's own. */
  const methods2: Record<string, (this: Any, ...args: Any[]) => Any> = {
    vertexAttribIPointer(
      index: Any,
      size: Any,
      type: Any,
      stride: Any,
      offset: Any,
    ) {
      const a = arrayOf(this, index);
      a.size = Number(size);
      a.type = Number(type);
      a.normalized = false;
      a.stride = Number(stride);
      a.offset = Number(offset);
      a.integer = true;
      a.buffer = own(this).params.ARRAY_BUFFER_BINDING ?? null;
    },
    vertexAttribDivisor(index: Any, divisor: Any) {
      arrayOf(this, index).divisor = Number(divisor) >>> 0;
    },
    vertexAttribI4i(index: Any, ...v: Any[]) {
      setCurrent(this, index, Int32Array, v);
    },
    vertexAttribI4iv(index: Any, v: Any) {
      setCurrent(this, index, Int32Array, Array.from(v ?? []));
    },
    vertexAttribI4ui(index: Any, ...v: Any[]) {
      setCurrent(this, index, Uint32Array, v);
    },
    vertexAttribI4uiv(index: Any, v: Any) {
      setCurrent(this, index, Uint32Array, Array.from(v ?? []));
    },
    createQuery() {
      return make(WebGLQuery, ALIVE);
    },
    createSampler() {
      return make(WebGLSampler, ALIVE);
    },
    createTransformFeedback() {
      return make(WebGLTransformFeedback, ALIVE);
    },
    createVertexArray() {
      return make(WebGLVertexArrayObject, ALIVE);
    },
    fenceSync() {
      return make(WebGLSync, ALIVE);
    },
    isQuery(o: Any) {
      return o instanceof WebGLQuery && !o._deleted;
    },
    isSampler(o: Any) {
      return o instanceof WebGLSampler && !o._deleted;
    },
    isSync(o: Any) {
      return o instanceof WebGLSync && !o._deleted;
    },
    isTransformFeedback(o: Any) {
      return o instanceof WebGLTransformFeedback && !o._deleted;
    },
    isVertexArray(o: Any) {
      return o instanceof WebGLVertexArrayObject && !o._deleted;
    },
    deleteQuery(o: Any) {
      gone(this, o);
    },
    deleteSampler(o: Any) {
      gone(this, o);
    },
    deleteSync(o: Any) {
      gone(this, o);
    },
    deleteTransformFeedback(o: Any) {
      gone(this, o);
    },
    deleteVertexArray(o: Any) {
      gone(this, o);
    },
    bindVertexArray(vao: Any) {
      own(this).params.VERTEX_ARRAY_BINDING = vao ?? null;
    },
    bindTransformFeedback(_target: Any, tf: Any) {
      own(this).params.TRANSFORM_FEEDBACK_BINDING = tf ?? null;
    },
    bindBufferBase(target: Any, _index: Any, buffer: Any) {
      bind(this, target, buffer);
    },
    bindBufferRange(target: Any, _index: Any, buffer: Any) {
      bind(this, target, buffer);
    },
    readBuffer(src: Any) {
      own(this).params.READ_BUFFER = src;
    },
    // with no GPU behind it a fence is passed, and a query has its answer,
    // at once; with one they are the GPU's (`ASKED`)
    clientWaitSync() {
      return K.ALREADY_SIGNALED;
    },
    getSyncParameter(_sync: Any, pname: Any) {
      switch (pname) {
        case K.OBJECT_TYPE:
          return K.SYNC_FENCE;
        case K.SYNC_STATUS:
          return K.SIGNALED;
        case K.SYNC_CONDITION:
          return K.SYNC_GPU_COMMANDS_COMPLETE;
        case K.SYNC_FLAGS:
          return 0;
      }
      return null;
    },
    getQuery() {
      return null;
    },
    getQueryParameter(_query: Any, pname: Any) {
      if (pname === K.QUERY_RESULT_AVAILABLE) return true;
      if (pname === K.QUERY_RESULT) return 0;
      return null;
    },
    getSamplerParameter() {
      return null;
    },
    getIndexedParameter() {
      return null;
    },
    getInternalformatParameter(_target: Any, _format: Any, pname: Any) {
      return pname === K.SAMPLES ? new Int32Array([4]) : null;
    },
    getFragDataLocation() {
      return -1;
    },
    getUniformBlockIndex() {
      return K.INVALID_INDEX;
    },
    getUniformIndices(_program: Any, names: Any) {
      return Array.from(names ?? [], () => K.INVALID_INDEX);
    },
    getActiveUniforms(_program: Any, indices: Any) {
      return Array.from(indices ?? [], () => 0);
    },
    getActiveUniformBlockName() {
      return null;
    },
    getActiveUniformBlockParameter() {
      return null;
    },
    getTransformFeedbackVarying() {
      return null;
    },
    getBufferSubData(...args: Any[]) {
      const out = args.find((a) => ArrayBuffer.isView(a));
      if (out)
        new Uint8Array(out.buffer, out.byteOffset, out.byteLength).fill(0);
    },
  };
  for (const name of [
    'beginQuery',
    'beginTransformFeedback',
    'bindSampler',
    'blitFramebuffer',
    'clearBufferfi',
    'clearBufferfv',
    'clearBufferiv',
    'clearBufferuiv',
    'compressedTexImage3D',
    'compressedTexSubImage3D',
    'copyBufferSubData',
    'copyTexSubImage3D',
    'drawArraysInstanced',
    'drawBuffers',
    'drawElementsInstanced',
    'drawRangeElements',
    'endQuery',
    'endTransformFeedback',
    'framebufferTextureLayer',
    'invalidateFramebuffer',
    'invalidateSubFramebuffer',
    'pauseTransformFeedback',
    'renderbufferStorageMultisample',
    'resumeTransformFeedback',
    'samplerParameterf',
    'samplerParameteri',
    'texImage3D',
    'texStorage2D',
    'texStorage3D',
    'texSubImage3D',
    'transformFeedbackVaryings',
    'uniformBlockBinding',
    'vertexAttribDivisor',
    'vertexAttribI4i',
    'vertexAttribI4iv',
    'vertexAttribI4ui',
    'vertexAttribI4uiv',
    'vertexAttribIPointer',
    'waitSync',
    ...['1', '2', '3', '4'].flatMap((n) =>
      ['ui', 'uiv'].map((t) => `uniform${n}${t}`),
    ),
    'uniformMatrix2x3fv',
    'uniformMatrix2x4fv',
    'uniformMatrix3x2fv',
    'uniformMatrix3x4fv',
    'uniformMatrix4x2fv',
    'uniformMatrix4x3fv',
  ]) {
    methods2[name] ??= () => {};
  }

  /** A binding point set, by the target's name. */
  const bind = (gl: Any, target: Any, object: Any): void => {
    const binding = BOUND_BY[target];
    if (binding) own(gl).params[binding] = object ?? null;
  };
  /** An object deleted, and unbound wherever the context had it. */
  const gone = (gl: Any, object: Any): void => {
    if (!(object instanceof WebGLObject)) return;
    object._deleted = true;
    const p = own(gl).params;
    for (const key of Object.keys(p)) if (p[key] === object) p[key] = null;
  };

  const install = (C: Any, table: Record<string, Any>): void => {
    for (const [name, fn] of Object.entries(table)) {
      Object.defineProperty(C.prototype, name, {
        value: fn,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
  };
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    install(C, methods);
    const getters: Record<string, (s: Any) => Any> = {
      canvas: (s) => s.canvas,
      drawingBufferWidth: (s) => s.canvas.width,
      drawingBufferHeight: (s) => s.canvas.height,
      drawingBufferFormat: () => K.RGBA8,
    };
    for (const [name, read] of Object.entries(getters)) {
      attribute(C, name, (self) => read(own(self)));
    }
    // what a page may set, and reads back as it set it
    for (const name of ['drawingBufferColorSpace', 'unpackColorSpace']) {
      attribute(
        C,
        name,
        (self) => own(self)[name],
        (self, v) => {
          const s = own(self);
          if (v === 'srgb' || v === 'display-p3') s[name] = v;
        },
      );
    }
  }
  install(WebGL2RenderingContext, methods2);

  // --- a context that draws -----------------------------------------------------
  //
  // Where the host has a GL (`HtmlScripts.webgl`) a context's calls go to it
  // as well: the methods above go on keeping the state a page reads back,
  // and what a driver has to answer is asked of it. Calls are queued as JSON
  // and sent where something has to be answered and at the end of a task, so
  // a frame of a few hundred calls is a few crossings, and the bytes a call
  // carries are base64, since a string is what crosses. Nothing here is
  // handed anything of the host's but numbers and strings. What a page reads
  // of a context on the way through may be its own hand in `JSON` or `Array`:
  // these are taken before any page code runs.
  const stringify: Any = JSON.stringify;
  const parse: Any = JSON.parse;
  const isView: Any = ArrayBuffer.isView;
  const classOf: Any = Object.prototype.toString;
  const apply: Any = Reflect.apply;
  const Uint8: Any = Uint8Array;
  const tagOf: Any = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(Uint8Array.prototype),
    Symbol.toStringTag,
  )!.get;

  /** What the driver answers, past what a context keeps. */
  const ASKED = new Set([
    'checkFramebufferStatus',
    'getActiveAttrib',
    'getActiveUniform',
    'getAttribLocation',
    'getError',
    'getProgramInfoLog',
    'getProgramParameter',
    'getShaderInfoLog',
    'getShaderParameter',
    'getUniformLocation',
    // a fence is a GPU's, where there is one, and passed at once where not
    'clientWaitSync',
    'getSyncParameter',
    'readPixels',
  ]);
  /** What draws, and shows where the default framebuffer is bound. */
  const DRAWS = new Set([
    'blitFramebuffer',
    'clear',
    'clearBufferfi',
    'clearBufferfv',
    'clearBufferiv',
    'clearBufferuiv',
    'drawArrays',
    'drawArraysInstanced',
    'drawElements',
    'drawElementsInstanced',
  ]);
  /** A context's own answers, which change nothing a driver holds. */
  const KEPT = /^(?:get|is[A-Z])/;
  /** Where a call has booleans: a page hands 1 for one, which a driver's
   *  binding reads as false. */
  const BOOLEANS: Record<string, number[]> = {
    colorMask: [0, 1, 2, 3],
    depthMask: [0],
    sampleCoverage: [1],
    vertexAttribPointer: [3],
  };

  let objects = 0;
  /** The contexts with something to send at the end of this task. */
  const waiting = new Set<Any>();
  let flushing = false;

  /** A call's argument as `src/html/webgl.ts` reads it. */
  const written = (arg: Any): Any => {
    if (arg === null || arg === undefined) return null;
    if (typeof arg !== 'object') return arg;
    if (arg instanceof WebGLObject) return ['o', (arg as Any)._live ?? 0];
    if (arg instanceof WebGLUniformLocation) return (arg as Any)._live;
    if (isView(arg)) {
      const bytes = new Uint8(arg.buffer, arg.byteOffset, arg.byteLength);
      return ['b', apply(tagOf, arg, []), host.base64(bytes)];
    }
    if (apply(classOf, arg, []) === '[object ArrayBuffer]') {
      return ['b', 'Uint8Array', host.base64(new Uint8(arg))];
    }
    if (Array.isArray(arg)) return ['a', ...arg];
    return null;
  };
  const send = (s: Any): void => {
    if (!s.queue.length) return;
    const calls = stringify(s.queue);
    s.queue = [];
    host.call('glRun', s.live, calls);
  };
  const flushAll = (): void => {
    flushing = false;
    for (const s of waiting) {
      send(s);
      if (s.drew) {
        s.drew = false;
        const element = host.id(s.canvas);
        if (element !== null) host.call('glPresent', s.live, element);
        // an `OffscreenCanvas` has no element to read into: the frame is
        // read out and handed to the canvas, which routes it
        else if (s.offscreen && host.shown(s.canvas)) {
          const frame = host.call('glRead', s.live);
          if (typeof frame === 'string' && frame) host.deliver(s.canvas, frame);
        }
      }
    }
    waiting.clear();
  };
  const soon = (s: Any): void => {
    waiting.add(s);
    if (flushing) return;
    flushing = true;
    queueMicrotask(flushAll);
  };
  /** What the driver says, once what was queued has run. */
  const ask = (s: Any, name: string, args: Any[]): Any => {
    s.queue[s.queue.length] = [name, ...args.map(written)];
    const calls = stringify(s.queue);
    s.queue = [];
    const answer = host.call('glAsk', s.live, calls);
    return typeof answer === 'string' ? parse(answer) : null;
  };
  /** A texture format's channels, as which of RGBA's they keep. */
  const CHANNELS: Record<number, number[]> = {
    0x1906: [3], // ALPHA
    0x1907: [0, 1, 2], // RGB
    0x1908: [0, 1, 2, 3], // RGBA
    0x1909: [0], // LUMINANCE
    0x190a: [0, 3], // LUMINANCE_ALPHA
    0x1903: [0], // RED
    0x8227: [0, 1], // RG
  };
  /** A source element or an `ImageData` as `texImage2D`'s long form, or
   *  `texSubImage2D`'s: its pixels, turned and premultiplied as `pixelStorei`
   *  said to take them, and kept to the channels of the format they are
   *  uploaded as (a canvas uploaded as `ALPHA` is its alpha channel alone, which
   *  is how a glyph atlas is a coverage texture). */
  /** The kinds of source an upload was dropped for, told of once. */
  const unread = new Set<string>();
  const sourced = (s: Any, args: Any[], sub = false): Any[] | null => {
    const short = sub ? args.length === 7 : args.length === 6;
    const [target, level, first, second, format, type, source] = sub
      ? short
        ? [args[0], args[1], args[2], args[3], args[4], args[5], args[6]]
        : [args[0], args[1], args[2], args[3], args[6], args[7], args[8]]
      : short
        ? [args[0], args[1], args[2], 0, args[3], args[4], args[5]]
        : [args[0], args[1], args[2], 0, args[6], args[7], args[8]];
    const pixels = host.pixelsOf(source);
    if (!pixels) {
      // as a browser says of an upload it cannot take, once for each kind of
      // source: the texture has no storage, and a driver says it is
      // unloadable where it is sampled, as a zero texture
      const kind = String((source as Any)?.constructor?.name ?? source);
      if (!unread.has(kind)) {
        unread.add(kind);
        console.warn(
          `WebGL: ${sub ? 'texSubImage2D' : 'texImage2D'}: no pixels could be read from a ${kind}, and the texture is left as it was`,
        );
      }
      return null;
    }
    const { width, height } = pixels;
    let { data } = pixels;
    if (s.params.UNPACK_FLIP_Y_WEBGL) {
      const stride = width * 4;
      const turned = new Uint8(data.length);
      for (let y = 0; y < height; y += 1) {
        const from = y * stride;
        turned.set(
          data.subarray(from, from + stride),
          (height - 1 - y) * stride,
        );
      }
      data = turned;
    }
    if (s.params.UNPACK_PREMULTIPLY_ALPHA_WEBGL) {
      const premultiplied = new Uint8(data.length);
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        premultiplied[i] = (data[i] * a + 127) / 255;
        premultiplied[i + 1] = (data[i + 1] * a + 127) / 255;
        premultiplied[i + 2] = (data[i + 2] * a + 127) / 255;
        premultiplied[i + 3] = a;
      }
      data = premultiplied;
    }
    const channels = CHANNELS[format];
    if (channels && channels.length < 4 && type === 0x1401) {
      const kept = new Uint8(width * height * channels.length);
      for (let i = 0, o = 0; i < data.length; i += 4) {
        for (const c of channels) kept[o++] = data[i + c];
      }
      data = kept;
    }
    return sub
      ? [target, level, first, second, width, height, format, type, data]
      : [target, level, first, width, height, 0, format, type, data];
  };
  const SOURCE_FORM = (args: Any[]): boolean =>
    args.length === 6 ||
    (args.length === 9 &&
      args[8] !== null &&
      typeof args[8] === 'object' &&
      !isView(args[8]));

  // --- WebGL 2's offsets into a view ----------------------------------------------
  //
  // WebGL 2 lets a call name a range of a view, `srcOffset` and `srcLength`
  // in its elements, and Emscripten passes its whole heap so — HEAPF32 and
  // an offset, for every uniform, buffer and texture. The host takes a call
  // as WebGL 1 has it, a view and nothing more, so the range is cut out
  // here and the offsets left off: sent whole, every `uniform4fv` of a game
  // was its 512 MB of memory as base64, which no string holds.
  const VIEW_OF: Record<string, Any> = {
    Int8Array,
    Uint8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
  };
  /** `view`'s elements from `from`, `count` of them or to its end, as a
   *  view of the same kind over the same bytes. */
  const range = (view: Any, from: number, count?: number): Any => {
    const make = VIEW_OF[apply(tagOf, view, []) ?? ''];
    if (!make) return view;
    const length = view.length;
    const start = Math.min(Math.max(0, Math.trunc(from) || 0), length);
    const end =
      count === undefined || !(count > 0)
        ? length
        : Math.min(length, start + Math.trunc(count));
    return new make(
      view.buffer,
      view.byteOffset + start * view.BYTES_PER_ELEMENT,
      end - start,
    );
  };
  /** How many bytes a pixel of `format` and `type` is, or 0 for one not
   *  known: an upload's size, where WebGL 2 names no length. */
  const pixelBytes = (format: number, type: number): number => {
    switch (type) {
      case K.UNSIGNED_SHORT_5_6_5:
      case K.UNSIGNED_SHORT_4_4_4_4:
      case K.UNSIGNED_SHORT_5_5_5_1:
        return 2;
      case K.UNSIGNED_INT_2_10_10_10_REV:
      case K.UNSIGNED_INT_10F_11F_11F_REV:
      case K.UNSIGNED_INT_5_9_9_9_REV:
      case K.UNSIGNED_INT_24_8:
        return 4;
      case K.FLOAT_32_UNSIGNED_INT_24_8_REV:
        return 8;
    }
    const size =
      type === K.UNSIGNED_BYTE || type === K.BYTE
        ? 1
        : type === K.UNSIGNED_SHORT ||
            type === K.SHORT ||
            type === K.HALF_FLOAT ||
            type === 0x8d61
          ? 2
          : type === K.UNSIGNED_INT || type === K.INT || type === K.FLOAT
            ? 4
            : 0;
    const parts =
      format === K.RGBA || format === K.RGBA_INTEGER
        ? 4
        : format === K.RGB || format === K.RGB_INTEGER
          ? 3
          : format === K.RG ||
              format === K.RG_INTEGER ||
              format === K.LUMINANCE_ALPHA
            ? 2
            : format === K.RED ||
                format === K.RED_INTEGER ||
                format === K.ALPHA ||
                format === K.LUMINANCE ||
                format === K.DEPTH_COMPONENT
              ? 1
              : 0;
    return size * parts;
  };
  /** The elements of `view` an upload of `width` by `height` by `depth`
   *  reads, past its offset: rows padded to the most `UNPACK_ALIGNMENT`
   *  can ask, so never fewer. Undefined, to its end, for a layout not
   *  known, or one `pixelStorei` cut otherwise than whole rows. */
  const imageCount = (
    s: Any,
    view: Any,
    width: number,
    height: number,
    depth: number,
    format: number,
    type: number,
  ): number | undefined => {
    const p = s.params;
    if (
      p.UNPACK_ROW_LENGTH ||
      p.UNPACK_IMAGE_HEIGHT ||
      p.UNPACK_SKIP_ROWS ||
      p.UNPACK_SKIP_PIXELS ||
      p.UNPACK_SKIP_IMAGES
    ) {
      return undefined;
    }
    const bytes = pixelBytes(format, type);
    if (!bytes || !(width > 0) || !(height > 0) || !(depth > 0)) {
      return undefined;
    }
    const row = width * bytes;
    const padded = Math.ceil(row / 8) * 8;
    const total = padded * (height * depth - 1) + row;
    return Math.ceil(total / view.BYTES_PER_ELEMENT);
  };
  /** A call with a range of a view, as WebGL 1 has it: the view cut to the
   *  range, and the offset and length left off. */
  const windowed = (s: Any, name: string, args: Any[]): Any[] => {
    /** The view at `at`, cut from the offset at `at + 1` for `count`. */
    const cut = (at: number, count?: number): Any[] => {
      const view = args[at];
      if (!isView(view)) return args;
      const offset = args[at + 1];
      if (offset === undefined && count === undefined) return args;
      return [...args.slice(0, at), range(view, offset ?? 0, count)];
    };
    if (/^uniform[1-4](?:f|i|ui)v$/.test(name)) return cut(1, args[3]);
    if (/^uniformMatrix[2-4](?:x[2-4])?fv$/.test(name)) return cut(2, args[4]);
    switch (name) {
      case 'clearBufferfv':
      case 'clearBufferiv':
      case 'clearBufferuiv':
        // a colour is four, a depth or a stencil one: four is all it reads
        return cut(2, 4);
      case 'bufferData':
        return isView(args[1]) && args.length > 3
          ? [args[0], range(args[1], args[3], args[4]), args[2]]
          : args;
      case 'bufferSubData':
        return cut(2, args[4]);
      case 'texImage2D':
        // the long form with a view: (…, format, type, view, srcOffset)
        return args.length >= 9 && isView(args[8])
          ? cut(
              8,
              imageCount(s, args[8], args[3], args[4], 1, args[6], args[7]),
            )
          : args;
      case 'texSubImage2D':
        return args.length >= 9 && isView(args[8])
          ? cut(
              8,
              imageCount(s, args[8], args[4], args[5], 1, args[6], args[7]),
            )
          : args;
      case 'texImage3D':
        return isView(args[9])
          ? cut(
              9,
              imageCount(
                s,
                args[9],
                args[3],
                args[4],
                args[5],
                args[7],
                args[8],
              ),
            )
          : args;
      case 'texSubImage3D':
        return isView(args[10])
          ? cut(
              10,
              imageCount(
                s,
                args[10],
                args[5],
                args[6],
                args[7],
                args[8],
                args[9],
              ),
            )
          : args;
      case 'compressedTexImage2D':
        return cut(6, args[8]);
      case 'compressedTexSubImage2D':
        return cut(7, args[9]);
      case 'compressedTexImage3D':
        return cut(7, args[9]);
      case 'compressedTexSubImage3D':
        return cut(9, args[11]);
    }
    return args;
  };

  /** The parameters a driver lays an upload's rows out by, and what each is
   *  for packed rows. */
  const UNPACKS: [string, number][] = [
    ['UNPACK_ALIGNMENT', 1],
    ['UNPACK_ROW_LENGTH', 0],
    ['UNPACK_IMAGE_HEIGHT', 0],
    ['UNPACK_SKIP_ROWS', 0],
    ['UNPACK_SKIP_PIXELS', 0],
    ['UNPACK_SKIP_IMAGES', 0],
  ];
  const liveCall = (
    gl: Any,
    s: Any,
    name: string,
    fn: Any,
    args: Any[],
  ): Any => {
    args = windowed(s, name, args);
    let packed = false;
    switch (name) {
      case 'getSupportedExtensions':
        return [...s.extensions];
      case 'getExtension': {
        // a name is matched in any case (WebGL 1, 5.14.14)
        const asked = `${args[0]}`.toLowerCase();
        const wanted = s.extensions.find(
          (name: string) => name.toLowerCase() === asked,
        );
        s.found ??= {};
        if (!wanted) return null;
        return (s.found[wanted] ??= { ...EXTENSION_VALUES[wanted] });
      }
      case 'getParameter':
        if (Number(args[0]) === K.COMPRESSED_TEXTURE_FORMATS) {
          return new Uint32Array(
            [...ANY_COMPRESSED].filter((format) => compressedTaken(s, format)),
          );
        }
        break;
      case 'bufferData':
        args = args.slice(0, 3);
        break;
      case 'texImage2D':
        if (SOURCE_FORM(args)) {
          const long = sourced(s, args);
          if (!long) return undefined;
          args = long;
          packed = true;
        }
        break;
      case 'texSubImage2D':
        if (
          args.length === 7 ||
          (args.length === 9 &&
            args[8] !== null &&
            typeof args[8] === 'object' &&
            !isView(args[8]))
        ) {
          const long = sourced(s, args, true);
          if (!long) return undefined;
          args = long;
          packed = true;
        }
        break;
      case 'drawRangeElements':
        name = 'drawElements';
        args = [args[0], args[3], args[4], args[5]];
        break;
    }
    if (ASKED.has(name)) {
      if (name === 'readPixels') {
        const [x, y, w, h, format, type, into, offset] = args;
        const size = into
          ? into.byteLength - (offset ?? 0) * into.BYTES_PER_ELEMENT
          : 0;
        const b64 = ask(s, name, [x, y, w, h, format, type, size]);
        if (typeof b64 === 'string' && into) {
          new Uint8(into.buffer, into.byteOffset, into.byteLength).set(
            host.bytes(b64),
            (offset ?? 0) * into.BYTES_PER_ELEMENT,
          );
        }
        return undefined;
      }
      const answer = ask(s, name, args);
      if (name === 'getUniformLocation') {
        return answer === null
          ? null
          : make(WebGLUniformLocation, {
              _live: answer,
              _name: `${args[1]}`,
              _of: args[0],
            });
      }
      if (name === 'getActiveAttrib' || name === 'getActiveUniform') {
        return answer && holding(WebGLActiveInfo, answer);
      }
      return answer;
    }
    // a uniform a shader optimized away has a null location, and setting it
    // does nothing: said to GL it would be location 0, someone else's
    if (args[0] === null && name.startsWith('uniform')) return undefined;
    const out = apply(fn, gl, args);
    if (KEPT.test(name)) return out;
    // a source's rows are packed, whatever a page's own views are aligned to
    // (WebGL 1, 5.14.8): a driver pads them by its unpack parameters
    const layout = packed
      ? UNPACKS.filter(([key, d]) => (s.params[key] ?? d) !== d)
      : [];
    for (const [key, set] of layout) {
      s.queue[s.queue.length] = ['pixelStorei', K[key], set];
    }
    if ((name.startsWith('create') || name === 'fenceSync') && out) {
      objects += 1;
      Object.defineProperty(out, '_live', { value: objects });
      s.queue[s.queue.length] = [name, objects, ...args.map(written)];
    } else {
      s.queue[s.queue.length] = [name, ...args.map(written)];
    }
    for (const [key] of layout) {
      s.queue[s.queue.length] = ['pixelStorei', K[key], s.params[key]];
    }
    if (DRAWS.has(name) && s.params.FRAMEBUFFER_BINDING === null) {
      s.drew = true;
      s.read = null;
    }
    soon(s);
    return out;
  };
  /**
   * Whether Web IDL's overload resolution finds no `texImage2D` or
   * `texSubImage2D` for a call (WebGL 1, 5.14; WebGL 2, 3.7.6): its short
   * form takes a `TexImageSource` alone, and its long one's last argument
   * is a view, null, or in WebGL 2 an offset or a source. An object that is
   * none of those is a `TypeError`, whatever it says of its size.
   */
  const unresolved = (s: Any, name: string, args: Any[]): boolean => {
    const short = name === 'texImage2D' ? 6 : 7;
    const long = 9;
    if (args.length === short) return !host.isSource(args[short - 1]);
    if (args.length !== long) return false;
    const last = args[long - 1];
    if (last === null || last === undefined || typeof last !== 'object') {
      return false;
    }
    return !isView(last) && !(s.two && host.isSource(last));
  };
  // --- what WebGL checks before a driver hears of a call ---------------------
  //
  // A call WebGL turns down records an error, which `getError` hands back
  // and clears, and goes no further: not to the context's state, nor to a
  // driver, which checks by desktop GL's rules and not WebGL's. With no GPU
  // there is no other error to tell; with one, the driver's comes after.

  /** What an extension's object holds: its constants. */
  const EXTENSION_VALUES: Record<string, Record<string, number>> = {
    WEBGL_compressed_texture_s3tc: {
      COMPRESSED_RGB_S3TC_DXT1_EXT: 0x83f0,
      COMPRESSED_RGBA_S3TC_DXT1_EXT: 0x83f1,
      COMPRESSED_RGBA_S3TC_DXT3_EXT: 0x83f2,
      COMPRESSED_RGBA_S3TC_DXT5_EXT: 0x83f3,
    },
    OES_texture_half_float: { HALF_FLOAT_OES: 0x8d61 },
  };

  /** The compressed formats each extension brings, which a texture takes
   *  only once the extension is enabled (WebGL 1, 5.14.8). */
  const COMPRESSED: Record<string, number[]> = {
    webgl_compressed_texture_s3tc: [0x83f0, 0x83f1, 0x83f2, 0x83f3],
    webgl_compressed_texture_s3tc_srgb: [0x8c4c, 0x8c4d, 0x8c4e, 0x8c4f],
    webgl_compressed_texture_etc1: [0x8d64],
    webgl_compressed_texture_etc: [
      0x9270, 0x9271, 0x9272, 0x9273, 0x9274, 0x9275, 0x9276, 0x9277, 0x9278,
      0x9279,
    ],
    webgl_compressed_texture_pvrtc: [0x8c00, 0x8c01, 0x8c02, 0x8c03],
    webgl_compressed_texture_astc: Array.from({ length: 28 }, (_, i) =>
      i < 14 ? 0x93b0 + i : 0x93d0 + i - 14,
    ),
    ext_texture_compression_bptc: [0x8e8c, 0x8e8d, 0x8e8e, 0x8e8f],
    ext_texture_compression_rgtc: [0x8dbb, 0x8dbc, 0x8dbd, 0x8dbe],
  };
  const ANY_COMPRESSED = new Set(Object.values(COMPRESSED).flat());
  /** Whether a page has enabled an extension: `getExtension` takes a name
   *  in any case, and an old one under `WEBKIT_`. */
  const enabled = (s: Any, name: string): boolean => {
    for (const key of Object.keys(s.found ?? {})) {
      const k = key.toLowerCase();
      if (k === name || k === `webkit_${name}`) return true;
    }
    return false;
  };
  const compressedTaken = (s: Any, format: number): boolean => {
    for (const [ext, formats] of Object.entries(COMPRESSED)) {
      if (formats.includes(format) && enabled(s, ext)) return true;
    }
    return false;
  };
  /** The types a texture's pixels may be of: WebGL 1's own and what its
   *  extensions bring, and WebGL 2's, which has no `HALF_FLOAT_OES`. */
  const TYPES1 = [
    K.UNSIGNED_BYTE,
    K.UNSIGNED_SHORT_5_6_5,
    K.UNSIGNED_SHORT_4_4_4_4,
    K.UNSIGNED_SHORT_5_5_5_1,
  ];
  const TYPES2 = new Set([
    ...TYPES1,
    K.BYTE,
    K.SHORT,
    K.UNSIGNED_SHORT,
    K.INT,
    K.UNSIGNED_INT,
    K.HALF_FLOAT,
    K.FLOAT,
    K.UNSIGNED_INT_2_10_10_10_REV,
    K.UNSIGNED_INT_10F_11F_11F_REV,
    K.UNSIGNED_INT_5_9_9_9_REV,
    K.UNSIGNED_INT_24_8,
    K.FLOAT_32_UNSIGNED_INT_24_8_REV,
  ]);
  const typeTaken = (s: Any, type: number): boolean => {
    if (s.two) return TYPES2.has(type);
    if (TYPES1.includes(type)) return true;
    if (type === K.FLOAT) return enabled(s, 'oes_texture_float');
    if (type === 0x8d61) return enabled(s, 'oes_texture_half_float');
    return (
      (type === K.UNSIGNED_SHORT ||
        type === K.UNSIGNED_INT ||
        type === K.UNSIGNED_INT_24_8) &&
      enabled(s, 'webgl_depth_texture')
    );
  };
  /** A texture format that names no size, which storage is not made of. */
  const UNSIZED = new Set([
    K.ALPHA,
    K.LUMINANCE,
    K.LUMINANCE_ALPHA,
    K.RGB,
    K.RGBA,
    K.DEPTH_COMPONENT,
    K.DEPTH_STENCIL,
    K.RED,
    K.RG,
  ]);
  const DEPTH_FORMATS = new Set([
    K.DEPTH_COMPONENT16,
    K.DEPTH_COMPONENT24,
    K.DEPTH_COMPONENT32F,
    K.DEPTH24_STENCIL8,
    K.DEPTH32F_STENCIL8,
  ]);
  /** The values that are WebGL 1's, which a WebGL 1 context asks about. */
  const ONE_VALUES = new Set(ONE.map(([, value]) => value));
  /** What each framebuffer has attached, by attachment point. */
  const attachedTo = new WeakMap<object, Set<number>>();
  /** The largest image a level of a texture of `max` texels may hold, or
   *  -1 for a level past its smallest. */
  const levelMost = (max: number, level: number): number =>
    level < 0 || level > Math.log2(max) ? -1 : max >> level;
  /** Whether a size is one a level of a texture holds. */
  const fits = (most: number, ...sizes: number[]): boolean =>
    most >= 0 && sizes.every((n) => n >= 0 && n <= most);
  const CUBE_FACES = new Set([0x8515, 0x8516, 0x8517, 0x8518, 0x8519, 0x851a]);
  /** The least each overload set takes (Web IDL 3.6.8), where a call's
   *  arity is checked before anything else. */
  const LEAST: Record<string, number> = {
    compressedTexImage2D: 7,
    compressedTexSubImage2D: 8,
    compressedTexImage3D: 8,
    compressedTexSubImage3D: 10,
  };
  /** The error a call is turned down with, or 0. */
  const vetted = (s: Any, name: string, args: Any[]): number => {
    const n = (i: number) => Number(args[i]);
    switch (name) {
      case 'compressedTexImage2D':
      case 'compressedTexImage3D':
        return compressedTaken(s, n(2)) ? 0 : K.INVALID_ENUM;
      case 'compressedTexSubImage2D':
        return compressedTaken(s, n(6)) ? 0 : K.INVALID_ENUM;
      case 'compressedTexSubImage3D':
        return compressedTaken(s, n(8)) ? 0 : K.INVALID_ENUM;
      case 'texStorage2D':
      case 'texStorage3D': {
        const format = n(2);
        if (UNSIZED.has(format)) return K.INVALID_ENUM;
        if (ANY_COMPRESSED.has(format) && !compressedTaken(s, format)) {
          return K.INVALID_ENUM;
        }
        if (n(0) === K.TEXTURE_3D && DEPTH_FORMATS.has(format)) {
          return K.INVALID_OPERATION;
        }
        return 0;
      }
      case 'texImage2D': {
        // the long forms (…, format, type, …) and the short one with a
        // source (target, level, internalformat, format, type, source)
        const long = args.length >= 8;
        if (!typeTaken(s, n(long ? 7 : 4))) return K.INVALID_ENUM;
        if (host.isClosed(args[args.length - 1])) return K.INVALID_OPERATION;
        if (!long) return 0;
        const target = n(0);
        if (CUBE_FACES.has(target)) {
          const most = levelMost(LIMITS.MAX_CUBE_MAP_TEXTURE_SIZE, n(1));
          return fits(most, n(3), n(4)) && n(3) === n(4) ? 0 : K.INVALID_VALUE;
        }
        return fits(levelMost(LIMITS.MAX_TEXTURE_SIZE, n(1)), n(3), n(4))
          ? 0
          : K.INVALID_VALUE;
      }
      case 'texSubImage2D':
        if (!typeTaken(s, n(args.length >= 9 ? 7 : 5))) return K.INVALID_ENUM;
        return host.isClosed(args[args.length - 1]) || !updateTaken(s, args)
          ? K.INVALID_OPERATION
          : 0;
      case 'copyTexImage2D':
        return copyTaken(s, n(2)) ? 0 : K.INVALID_OPERATION;
      case 'texImage3D': {
        if (!typeTaken(s, n(8))) return K.INVALID_ENUM;
        const [level, width, height, depth] = [n(1), n(3), n(4), n(5)];
        if (n(0) === K.TEXTURE_3D) {
          const most = levelMost(LIMITS2.MAX_3D_TEXTURE_SIZE, level);
          return fits(most, width, height, depth) ? 0 : K.INVALID_VALUE;
        }
        const most = levelMost(LIMITS.MAX_TEXTURE_SIZE, level);
        return fits(most, width, height) &&
          depth >= 0 &&
          depth <= LIMITS2.MAX_ARRAY_TEXTURE_LAYERS
          ? 0
          : K.INVALID_VALUE;
      }
      case 'texSubImage3D':
        return typeTaken(s, n(9)) ? 0 : K.INVALID_ENUM;
      case 'getParameter': {
        // a value no context has, or WebGL 2's asked of WebGL 1, which an
        // extension of WebGL 1's may bring
        const pname = n(0);
        const known = NAMES[pname] !== undefined;
        const ours = known && (s.two || ONE_VALUES.has(pname));
        return ours || Object.keys(s.found ?? {}).length ? 0 : K.INVALID_ENUM;
      }
      case 'readPixels': {
        // a framebuffer of a page's with nothing where it reads from
        const fb = s.two
          ? s.params.READ_FRAMEBUFFER_BINDING
          : s.params.FRAMEBUFFER_BINDING;
        if (!fb) return 0;
        const from = s.params.READ_BUFFER;
        if (from === K.NONE) return K.INVALID_OPERATION;
        const point = from === K.BACK ? K.COLOR_ATTACHMENT0 : from;
        return attachedTo.get(fb)?.has(point) ? 0 : K.INVALID_OPERATION;
      }
    }
    return 0;
  };
  // --- the formats images have, and the values uniforms were set to ----------
  //
  // A driver's own GL takes some of what ES 3 turns down, and the binding has
  // no way to read a uniform back, so both are kept as the calls that decide
  // them go through.

  /** Each texture's images' formats, by level, and a renderbuffer's at 0. */
  const formatsOf = new WeakMap<object, Map<number, number>>();
  /** What each framebuffer has for its first colour: an object and a level. */
  const firstColour = new WeakMap<object, [object, number]>();
  /** The sized format an upload to an unsized one comes to. */
  const effective = (format: number, type: number): number => {
    if (format === K.RGBA) {
      if (type === K.UNSIGNED_BYTE) return K.RGBA8;
      if (type === K.UNSIGNED_SHORT_4_4_4_4) return K.RGBA4;
      if (type === K.UNSIGNED_SHORT_5_5_5_1) return K.RGB5_A1;
    } else if (format === K.RGB) {
      if (type === K.UNSIGNED_BYTE) return K.RGB8;
      if (type === K.UNSIGNED_SHORT_5_6_5) return K.RGB565;
    }
    return format;
  };
  /** The bits of red, green, blue and alpha of the formats a copy is held
   *  to (ES 3, 3.8.5: a sized copy's are its source's). */
  const BITS = new Map<number, number[]>([
    [K.RGBA8, [8, 8, 8, 8]],
    [K.RGBA4, [4, 4, 4, 4]],
    [K.RGB5_A1, [5, 5, 5, 1]],
    [K.RGB10_A2, [10, 10, 10, 2]],
    [K.RGB8, [8, 8, 8, 0]],
    [K.RGB565, [5, 6, 5, 0]],
    [K.RG8, [8, 8, 0, 0]],
    [K.R8, [8, 0, 0, 0]],
  ]);
  /** The format and the types an image of a sized format is updated with
   *  (ES 3, table 3.2), for those with one format and few types. */
  const UPDATES = new Map<number, [number, number[]]>();
  for (const [suffix, format] of [
    ['R', K.RED],
    ['RG', K.RG],
    ['RGB', K.RGB],
    ['RGBA', K.RGBA],
  ] as [string, number][]) {
    const whole = (K as Any)[
      `${suffix === 'R' ? 'RED' : suffix}_INTEGER`
    ] as number;
    const of = K as Any;
    for (const [name, as, types] of [
      ['16F', format, [K.HALF_FLOAT, K.FLOAT]],
      ['32F', format, [K.FLOAT]],
      ['8I', whole, [K.BYTE]],
      ['8UI', whole, [K.UNSIGNED_BYTE]],
      ['16I', whole, [K.SHORT]],
      ['16UI', whole, [K.UNSIGNED_SHORT]],
      ['32I', whole, [K.INT]],
      ['32UI', whole, [K.UNSIGNED_INT]],
    ] as [string, number, number[]][]) {
      const sized = of[suffix + name];
      if (sized !== undefined && as !== undefined) {
        UPDATES.set(sized, [as, types]);
      }
    }
  }
  const boundTo = (s: Any, target: number): Any =>
    s.params[
      CUBE_FACES.has(target) ? 'TEXTURE_BINDING_CUBE_MAP' : BOUND_BY[target]
    ];
  /** The format of what a copy reads, or undefined where it is not known:
   *  the drawing buffer, and any but the first colour. */
  const sourceFormat = (s: Any): number | undefined => {
    const fb = s.params.READ_FRAMEBUFFER_BINDING;
    if (!fb || !s.two) return undefined;
    const from = s.params.READ_BUFFER;
    if (from !== K.BACK && from !== K.COLOR_ATTACHMENT0) return undefined;
    const at = firstColour.get(fb);
    return at && formatsOf.get(at[0])?.get(at[1]);
  };
  const copyTaken = (s: Any, format: number): boolean => {
    const from = BITS.get(sourceFormat(s) ?? 0);
    const to = BITS.get(format);
    return !from || !to || to.every((bits, i) => !bits || bits === from[i]);
  };
  const updateTaken = (s: Any, args: Any[]): boolean => {
    if (!s.two) return true;
    const held = formatsOf.get(boundTo(s, Number(args[0])))?.get(+args[1]);
    const takes = held === undefined ? undefined : UPDATES.get(held);
    if (!takes) return true;
    const long = args.length >= 9;
    const format = Number(args[long ? 6 : 4]);
    return format === takes[0] && takes[1].includes(+args[long ? 7 : 5]);
  };
  /** The formats a call that went through gives an image. */
  const formatted = (s: Any, name: string, args: Any[]): void => {
    const target = Number(args[0]);
    const object =
      name === 'renderbufferStorage'
        ? s.params.RENDERBUFFER_BINDING
        : boundTo(s, target);
    if (!object) return;
    let levels = formatsOf.get(object);
    if (!levels) formatsOf.set(object, (levels = new Map()));
    const level = Number(args[1]);
    const internal = Number(args[2]);
    switch (name) {
      case 'renderbufferStorage':
        levels.set(0, level);
        break;
      case 'texStorage2D':
        // a texture's storage is made once, and a second call is an error
        if (levels.size) break;
        for (let i = 0; i < level; i += 1) levels.set(i, internal);
        break;
      case 'texImage2D':
        levels.set(level, effective(internal, +args[args.length >= 8 ? 7 : 4]));
        break;
      case 'copyTexImage2D': {
        const bits = BITS.get(sourceFormat(s) ?? 0);
        const count = internal === K.RGBA ? 4 : internal === K.RGB ? 3 : 0;
        const same =
          bits &&
          count &&
          [...BITS].find(([, b]) =>
            b.every((n, i) => n === (i < count ? bits[i] : 0)),
          );
        levels.set(level, same ? same[0] : internal);
        break;
      }
    }
  };

  /** How many values a uniform of a type holds, and what a page is handed
   *  them as: floats, whole numbers, unsigned ones or booleans. */
  const uniformShape = (type: number): [number, 'f' | 'i' | 'u' | 'b'] => {
    const name = NAMES[type] ?? '';
    const sized = /(?:VEC|MAT)(\d)(?:x(\d))?$/.exec(name);
    const n = sized ? Number(sized[1]) : 1;
    const count = name.includes('MAT') ? n * Number(sized?.[2] ?? n) : n;
    const kind = name.startsWith('FLOAT')
      ? 'f'
      : name.startsWith('BOOL')
        ? 'b'
        : /^UNSIGNED_INT(?:_VEC\d)?$/.test(name)
          ? 'u'
          : 'i';
    return [count, kind];
  };
  /** A uniform's value, which a page set through the context it asks. */
  const uniformValue = (gl: Any, s: Any, program: Any, at: Any): Any => {
    if (at?._of !== program) {
      s.error ||= K.INVALID_OPERATION;
      return null;
    }
    const plain = (name: string) => name.replace(/\[0\]$/, '');
    const whole = plain(at._name).replace(/\[\d+\]$/, '');
    const active = Number(
      gl.getProgramParameter(program, K.ACTIVE_UNIFORMS) ?? 0,
    );
    for (let i = 0; i < active; i += 1) {
      const info = gl.getActiveUniform(program, i);
      if (!info || plain(info.name) !== whole) continue;
      const [count, kind] = uniformShape(info.type);
      const set = program._uniforms?.get(at._live) ?? [];
      const out = Array.from({ length: count }, (_, k) =>
        kind === 'b' ? !!set[k] : Number(set[k] ?? 0),
      );
      if (count === 1)
        return kind === 'f' ? Math.fround(out[0] as number) : out[0];
      if (kind === 'b') return out;
      return kind === 'f'
        ? new Float32Array(out as number[])
        : kind === 'u'
          ? new Uint32Array(out as number[])
          : new Int32Array(out as number[]);
    }
    return null;
  };
  const UNIFORM = /^uniform(Matrix)?([1-4])(?:x([1-4]))?(f|i|ui)(v?)$/;
  /** The value a `uniform…` call sets, one for each element of an array. */
  const uniformSet = (s: Any, name: string, args: Any[]): void => {
    const m = UNIFORM.exec(name);
    const at = args[0];
    const program = s.params.CURRENT_PROGRAM;
    if (!m || !at || !program || at._of !== program) return;
    const kept = (program._uniforms ??= new Map<number, number[]>());
    const n = Number(m[2]);
    const count = m[1] ? n * Number(m[3] ?? n) : n;
    const from = m[1] ? args[2] : args[1];
    if (!m[5]) {
      kept.set(at._live, args.slice(1, 1 + count));
      return;
    }
    if (!from) return;
    const offset = Number(args[m[1] ? 3 : 2] ?? 0);
    const end = Number(args[m[1] ? 4 : 3]) || from.length - offset;
    for (let k = 0; (k + 1) * count <= end; k += 1) {
      const start = offset + k * count;
      const one: number[] = [];
      for (let i = 0; i < count; i += 1) one[i] = Number(from[start + i]);
      kept.set(at._live + k, one);
    }
  };

  /** What a call that went through attached, for `readPixels` to ask, the
   *  formats it gave an image and the uniform it set. */
  const noted = (s: Any, name: string, args: Any[]): void => {
    if (s.live && name.startsWith('uniform')) {
      if (name !== 'uniformBlockBinding') uniformSet(s, name, args);
      return;
    }
    if (name === 'linkProgram') {
      if (args[0]) args[0]._uniforms = undefined;
      return;
    }
    if (
      s.two &&
      (name === 'texImage2D' ||
        name === 'texStorage2D' ||
        name === 'copyTexImage2D' ||
        name === 'renderbufferStorage')
    ) {
      formatted(s, name, args);
      return;
    }
    if (
      name !== 'framebufferRenderbuffer' &&
      name !== 'framebufferTexture2D' &&
      name !== 'framebufferTextureLayer'
    ) {
      return;
    }
    const fb =
      Number(args[0]) === K.READ_FRAMEBUFFER
        ? s.params.READ_FRAMEBUFFER_BINDING
        : s.params.FRAMEBUFFER_BINDING;
    if (!fb) return;
    let points = attachedTo.get(fb);
    if (!points) attachedTo.set(fb, (points = new Set()));
    const object = name === 'framebufferTextureLayer' ? args[2] : args[3];
    const at = Number(args[1]);
    if (at === K.COLOR_ATTACHMENT0) {
      if (object && name !== 'framebufferTextureLayer') {
        firstColour.set(fb, [object, Number(args[4] ?? 0)]);
      } else firstColour.delete(fb);
    }
    for (const point of at === K.DEPTH_STENCIL_ATTACHMENT
      ? [K.DEPTH_ATTACHMENT, K.STENCIL_ATTACHMENT, at]
      : [at]) {
      if (object) points.add(point);
      else points.delete(point);
    }
  };

  // --- an `XRWebGLLayer`'s framebuffer ----------------------------------------
  //
  // One a page draws in and may not take apart (WebXR, "opaque framebuffer"):
  // what is attached to it is the host's, and it is there to be drawn in only
  // while its session's callbacks run. `s.xr` says a context has one, so a
  // page with no layer asks none of this.

  const OPAQUE = new WeakMap<object, Any>();
  const XR_DRAWS = /^(?:blit|clear$|clearBuffer|draw(?!Buffers)|invalidate)/;
  /** The error a call a layer's framebuffer refuses is turned down with. */
  const layerVetted = (s: Any, name: string, args: Any[]): number => {
    const { FRAMEBUFFER_BINDING: draw, READ_FRAMEBUFFER_BINDING: read } =
      s.params;
    const shut = (fb: Any): boolean => !!fb && OPAQUE.get(fb)?.open === false;
    if (XR_DRAWS.test(name)) {
      return shut(draw) || (name === 'blitFramebuffer' && shut(read))
        ? K.INVALID_FRAMEBUFFER_OPERATION
        : 0;
    }
    switch (name) {
      case 'readPixels':
      case 'copyTexImage2D':
      case 'copyTexSubImage2D':
      case 'copyTexSubImage3D':
        return shut(read) ? K.INVALID_FRAMEBUFFER_OPERATION : 0;
      case 'framebufferRenderbuffer':
      case 'framebufferTexture2D':
      case 'framebufferTextureLayer':
      case 'getFramebufferAttachmentParameter': {
        const fb = Number(args[0]) === K.READ_FRAMEBUFFER ? read : draw;
        return fb && OPAQUE.has(fb) ? K.INVALID_OPERATION : 0;
      }
      case 'deleteFramebuffer':
        return args[0] && OPAQUE.has(args[0]) ? K.INVALID_OPERATION : 0;
    }
    return 0;
  };
  const xr = {
    is: (gl: Any): boolean => !!gl && typeof gl === 'object' && stateOf.has(gl),
    lost: (gl: Any): boolean => own(gl).lost,
    canvas: (gl: Any): Any => own(gl).canvas,
    antialias: (gl: Any): boolean => own(gl).attributes.antialias,
    compatible: (gl: Any): boolean => own(gl).attributes.xrCompatible,
    makeCompatible: (gl: Any): void => {
      own(gl).attributes.xrCompatible = true;
    },
    /** A framebuffer for a layer, of a size and with what it asks for. */
    framebuffer(gl: Any, options: Any): Any {
      const s = own(gl);
      const fb = make(WebGLFramebuffer, ALIVE);
      s.xr = true;
      OPAQUE.set(fb, { open: false });
      attachedTo.set(fb, new Set([K.COLOR_ATTACHMENT0]));
      if (s.live) {
        objects += 1;
        Object.defineProperty(fb, '_live', { value: objects });
        s.queue[s.queue.length] = [
          'xrFramebuffer',
          objects,
          stringify(options),
        ];
        soon(s);
      }
      return fb;
    },
    /** A frame starts: it may be drawn in, and holds nothing. */
    open(gl: Any, fb: Any): void {
      const s = own(gl);
      OPAQUE.get(fb).open = true;
      if (!s.live) return;
      const p = s.params;
      // cleared whatever the page has set, which it is given back
      s.queue.push(
        ['bindFramebuffer', K.FRAMEBUFFER, written(fb)],
        ['disable', K.SCISSOR_TEST],
        ['colorMask', true, true, true, true],
        ['depthMask', true],
        ['stencilMask', 0xffffffff],
        ['clearColor', 0, 0, 0, 0],
        ['clearDepth', 1],
        ['clearStencil', 0],
        ['clear', 0x4500],
        ['clearColor', ...p.COLOR_CLEAR_VALUE],
        ['clearDepth', p.DEPTH_CLEAR_VALUE],
        ['clearStencil', p.STENCIL_CLEAR_VALUE],
        ['colorMask', ...p.COLOR_WRITEMASK],
        ['depthMask', p.DEPTH_WRITEMASK],
        ['stencilMaskSeparate', K.FRONT, p.STENCIL_WRITEMASK],
        ['stencilMaskSeparate', K.BACK, p.STENCIL_BACK_WRITEMASK],
        ['bindFramebuffer', K.FRAMEBUFFER, written(p.FRAMEBUFFER_BINDING)],
      );
      if (s.enabled.SCISSOR_TEST) {
        s.queue.push(['enable', K.SCISSOR_TEST]);
      }
      if (s.two) {
        s.queue.push([
          'bindFramebuffer',
          K.READ_FRAMEBUFFER,
          written(p.READ_FRAMEBUFFER_BINDING),
        ]);
      }
    },
    /** A frame is over: what the host finds it by, once all of it is sent. */
    close(gl: Any, fb: Any): { ctx: number; object: number } {
      const s = own(gl);
      OPAQUE.get(fb).open = false;
      if (s.live) send(s);
      return { ctx: s.live, object: (fb as Any)._live ?? 0 };
    },
  };

  /** The operations whose own parameters here are not the IDL's, by how many
   *  a call has to have: what `length` says. */
  const LENGTHS: Record<string, number> = {};
  for (const [length, names] of Object.entries({
    1: 'checkFramebufferStatus clear compileShader drawBuffers generateMipmap getExtension linkProgram validateProgram',
    2: 'getActiveAttrib getActiveUniform getActiveUniformBlockName getAttribLocation getBufferParameter getFragDataLocation getRenderbufferParameter getTexParameter getTransformFeedbackVarying getUniform getUniformBlockIndex getUniformLocation invalidateFramebuffer uniform1f uniform1i uniform1ui vertexAttrib1f',
    3: 'bindAttribLocation bufferData bufferSubData drawArrays drawingBufferStorage getActiveUniformBlockParameter getBufferSubData getFramebufferAttachmentParameter getInternalformatParameter texParameterf texParameteri uniform2f uniform2i uniform2ui vertexAttrib2f',
    4: 'drawArraysInstanced drawElements framebufferRenderbuffer renderbufferStorage uniform3f uniform3i uniform3ui vertexAttrib3f',
    5: 'copyBufferSubData drawElementsInstanced framebufferTexture2D framebufferTextureLayer renderbufferStorageMultisample texStorage2D uniform4f uniform4i uniform4ui vertexAttrib4f vertexAttribI4i vertexAttribI4ui',
    6: 'drawRangeElements invalidateSubFramebuffer texImage2D texStorage3D',
    7: 'compressedTexImage2D readPixels texSubImage2D',
    8: 'compressedTexImage3D compressedTexSubImage2D copyTexImage2D copyTexSubImage2D',
    9: 'copyTexSubImage3D',
    10: 'blitFramebuffer compressedTexSubImage3D texImage3D',
    11: 'texSubImage3D',
  })) {
    for (const name of names.split(' ')) LENGTHS[name] = Number(length);
  }
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    for (const name of Object.getOwnPropertyNames(C.prototype)) {
      const fn = Object.getOwnPropertyDescriptor(C.prototype, name)?.value;
      if (typeof fn !== 'function' || name === 'constructor') continue;
      const uploads = name === 'texImage2D' || name === 'texSubImage2D';
      const least = LEAST[name];
      const forward = {
        [name](this: Any, ...args: Any[]) {
          const s = own(this);
          if (least !== undefined && args.length < least) {
            throw new TypeError(
              `Failed to execute '${name}' on '${s.two ? 'WebGL2RenderingContext' : 'WebGLRenderingContext'}': ${least} arguments required, but only ${args.length} present.`,
            );
          }
          if (uploads && unresolved(s, name, args)) {
            throw new TypeError(
              `Failed to execute '${name}' on '${s.two ? 'WebGL2RenderingContext' : 'WebGLRenderingContext'}': Overload resolution failed.`,
            );
          }
          const booleans = name.startsWith('uniformMatrix')
            ? [1]
            : BOOLEANS[name];
          if (booleans) for (const i of booleans) args[i] = !!args[i];
          if (!s.lost) {
            if (s.xr && name === 'checkFramebufferStatus') {
              const at =
                args[0] === K.READ_FRAMEBUFFER
                  ? s.params.READ_FRAMEBUFFER_BINDING
                  : s.params.FRAMEBUFFER_BINDING;
              // a layer's is whole while its frame is drawn, and else none
              if (OPAQUE.has(at)) {
                return OPAQUE.get(at).open
                  ? K.FRAMEBUFFER_COMPLETE
                  : K.FRAMEBUFFER_UNSUPPORTED;
              }
            }
            if (name === 'getUniform' && s.live) {
              return uniformValue(this, s, args[0], args[1]);
            }
            if (name === 'getError' && s.error) {
              const error = s.error;
              s.error = 0;
              return error;
            }
            const error =
              (s.xr && layerVetted(s, name, args)) || vetted(s, name, args);
            if (error) {
              s.error ||= error;
              return KEPT.test(name) ? null : undefined;
            }
          }
          const out = s.live
            ? liveCall(this, s, name, fn, args)
            : apply(fn, this, args);
          if (!s.lost) noted(s, name, args);
          return out;
        },
      }[name];
      Object.defineProperty(forward, 'length', {
        value: LENGTHS[name] ?? fn.length,
      });
      Object.defineProperty(C.prototype, name, {
        value: forward,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
  }

  // how what it draws past white is shown, which a page may set: held, and
  // nothing here shows past white
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const { drawingBufferToneMapping } = {
      drawingBufferToneMapping(this: Any, toneMapping: Any = undefined): Any {
        const s = own(this);
        if (toneMapping !== undefined && toneMapping !== null) {
          const what = `Failed to execute 'drawingBufferToneMapping' on '${C.name}'`;
          if (
            typeof toneMapping !== 'object' &&
            typeof toneMapping !== 'function'
          ) {
            throw new TypeError(
              `${what}: The provided value is not of type 'WebGLToneMapping'.`,
            );
          }
          const said = toneMapping.mode;
          const mode = said === undefined ? 'standard' : `${said}`;
          if (mode !== 'standard' && mode !== 'extended') {
            throw new TypeError(
              `${what}: The provided value '${mode}' is not a valid enum value of type WebGLToneMappingMode.`,
            );
          }
          s.toneMapping = mode;
        }
        return { mode: s.toneMapping };
      },
    };
    Object.defineProperty(C.prototype, 'drawingBufferToneMapping', {
      value: drawingBufferToneMapping,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }

  const ATTRIBUTES = {
    alpha: true,
    antialias: true,
    depth: true,
    desynchronized: false,
    failIfMajorPerformanceCaveat: false,
    powerPreference: 'default',
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    stencil: false,
    xrCompatible: false,
  };

  return {
    classes: {
      WebGLObject,
      WebGLBuffer,
      WebGLFramebuffer,
      WebGLProgram,
      WebGLRenderbuffer,
      WebGLShader,
      WebGLTexture,
      WebGLQuery,
      WebGLSampler,
      WebGLSync,
      WebGLTransformFeedback,
      WebGLVertexArrayObject,
      WebGLUniformLocation,
      WebGLActiveInfo,
      WebGLShaderPrecisionFormat,
      WebGLRenderingContext,
      WebGL2RenderingContext,
      WebGLContextEvent,
    },
    /** A `WebGLContextAttributes` read as Web IDL reads a dictionary: each
     *  asked for, as its kind, over the defaults. */
    attributes(options: Any): Any {
      const attributes: Any = { ...ATTRIBUTES };
      if (options) {
        for (const key of Object.keys(ATTRIBUTES)) {
          const v = options[key];
          if (v === undefined) continue;
          attributes[key] = key === 'powerPreference' ? String(v) : !!v;
        }
      }
      return attributes;
    },
    /** A canvas's context, of attributes `attributes` read. */
    context(canvas: Any, kind: 'webgl' | 'webgl2', attributes: Any) {
      const two = kind === 'webgl2';
      const gl = make(two ? WebGL2RenderingContext : WebGLRenderingContext);
      if (attributes.xrCompatible)
        attributes.xrCompatible = host.xrCompatible();
      // a context's state starts at what its canvas measures then, and what
      // three.js and its kin read back before they set it
      const enabled: Record<string, boolean> = {
        BLEND: false,
        CULL_FACE: false,
        DEPTH_TEST: false,
        DITHER: true,
        POLYGON_OFFSET_FILL: false,
        SAMPLE_ALPHA_TO_COVERAGE: false,
        SAMPLE_COVERAGE: false,
        SCISSOR_TEST: false,
        STENCIL_TEST: false,
      };
      if (two) enabled.RASTERIZER_DISCARD = false;
      // a GL of the host's, where it has one and this is an element's: the
      // page can draw on no canvas nothing shows
      const element = host.id(canvas);
      const offscreen = element === null && host.offscreen(canvas);
      const opened =
        element === null && !offscreen
          ? null
          : parse(
              host.call(
                'glOpen',
                stringify({
                  version: two ? 2 : 1,
                  width: canvas.width,
                  height: canvas.height,
                  alpha: attributes.alpha,
                  depth: attributes.depth,
                  stencil: attributes.stencil,
                  antialias: attributes.antialias,
                  premultipliedAlpha: attributes.premultipliedAlpha,
                }),
              ) as string,
            );
      stateOf.set(gl, {
        canvas,
        two,
        lost: false,
        attributes,
        enabled,
        params: initialState(canvas.width, canvas.height),
        drawingBufferColorSpace: 'srgb',
        unpackColorSpace: 'srgb',
        toneMapping: 'standard',
        live: opened?.id ?? 0,
        offscreen,
        extensions: opened?.extensions ?? [],
        queue: [],
        drew: false,
        read: null,
      });
      return gl;
    },
    /** A frame of the context kept where its pixels are taken from
     *  (`frame-store.ts`), and not read here: null where the host cannot. */
    snapshot(
      context: Any,
    ): { ctx: number; id: number; width: number; height: number } | null {
      const s = own(context);
      if (!s.live || !s.canvas.width || !s.canvas.height) return null;
      send(s);
      const kept = host.call('glSnapshot', s.live);
      if (typeof kept !== 'string' || !kept) return null;
      const [id, width, height] = kept.split(',').map(Number);
      return { ctx: s.live, id, width, height };
    },
    pixels(context: Any) {
      const s = own(context);
      const { width, height } = s.canvas;
      if (!s.live || !width || !height) return null;
      if (s.read) return s.read;
      const bound = s.params.FRAMEBUFFER_BINDING;
      const raw = new Uint8Array(width * height * 4);
      context.bindFramebuffer(0x8d40, null);
      context.readPixels(0, 0, width, height, 0x1908, 0x1401, raw);
      context.bindFramebuffer(0x8d40, bound);
      const data = new Uint8ClampedArray(raw.length);
      const straighten = s.attributes.premultipliedAlpha;
      const row = width * 4;
      // GL's rows go up the picture, and a canvas's down it
      for (let y = 0; y < height; y += 1) {
        const from = (height - 1 - y) * row;
        const to = y * row;
        for (let x = 0; x < row; x += 4) {
          const a = raw[from + x + 3];
          const k = straighten && a > 0 && a < 255 ? 255 / a : 1;
          data[to + x] = raw[from + x] * k;
          data[to + x + 1] = raw[from + x + 1] * k;
          data[to + x + 2] = raw[from + x + 2] * k;
          data[to + x + 3] = a;
        }
      }
      s.read = { width, height, data };
      return s.read;
    },
    xr,
    resized(context: Any): void {
      const s = own(context);
      s.read = null;
      s.params.VIEWPORT = [0, 0, s.canvas.width, s.canvas.height];
      s.params.SCISSOR_BOX = [0, 0, s.canvas.width, s.canvas.height];
      if (!s.live) return;
      send(s);
      host.call('glResize', s.live, s.canvas.width, s.canvas.height);
      s.drew = true;
      soon(s);
    },
  };
}
