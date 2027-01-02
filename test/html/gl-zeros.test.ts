// Storage a page's WebGL makes and never writes reads as zeros
// (`gl-zeros.ts`): over a GL whose new storage is full of something, so that
// it needs no GPU, and once more on one where there is one.
import assert from 'node:assert/strict';
import test from 'node:test';

import { GpuContext, gpuWebGL } from '../../src/html/webgl.js';
import type { HtmlGLCommand, HtmlGLOptions } from '../../src/html/webgl.js';

const [T2D, CUBE, T3D, ARRAY] = [0xde1, 0x8513, 0x806f, 0x8c1a];
const [RGBA, UBYTE, FLOAT] = [0x1908, 0x1401, 0x1406];
const [RENDERBUFFER, FRAMEBUFFER] = [0x8d41, 0x8d40];
const [INVALID_ENUM, INVALID_VALUE] = [0x500, 0x501];
const BINDINGS: Record<number, number> = {
  ...{ 0x8069: T2D, 0x8514: CUBE, 0x806a: T3D, 0x8c1d: ARRAY },
  ...{ 0x8ca7: RENDERBUFFER, 0x8ca6: 0x8ca9, 0x8caa: 0x8ca8, 0x88ef: 0x88ec },
};
const OPTIONS: HtmlGLOptions = {
  ...{ version: 2, width: 4, height: 4, alpha: true, depth: false },
  ...{ stencil: false, antialias: false, premultipliedAlpha: true },
};

/** An image: how many of its pixels nobody has written. */
interface Image {
  width: number;
  height: number;
  format: number;
  junk: Set<number>;
}
const image = (width: number, height: number, format: number): Image => ({
  ...{ width, height, format },
  junk: new Set(Array.from({ length: width * height }, (_, i) => i)),
});

/** A GL that keeps its images, and clears one only as its scissor, its masks
 *  and its rasterizer let it. `undrawn` are the formats it draws to none of. */
function context(undrawn: number[] = []) {
  const images = new Map<string, Image>();
  const bound = new Map<number, number>();
  const on = new Set<number>();
  const state = new Map<number, unknown>([
    [0xc23, [true, true, true, true]],
    [0xb72, true],
    [0xb98, 0xffffffff],
    [0x8ca5, 0xffffffff],
    [0xcf5, 4],
  ]);
  const errors: number[] = [];
  const calls: string[] = [];
  let names = 0;
  let attached: Image | undefined;
  const at = (target: number, level: number, layer = 0): string => {
    const face = target >= 0x8515 && target <= 0x851a;
    const kind = face ? CUBE : target;
    return `${kind} ${bound.get(kind) ?? 0} ${level} ${face ? target - 0x8515 : layer}`; // prettier-ignore
  };
  const store = (n: number[], layers: number, levels: number, from = 0) => {
    const [target, , internal, width, height] = n;
    for (let level = 0; level < levels; level += 1) {
      const deep = target === T3D ? Math.max(1, layers >> level) : layers;
      for (let z = 0; z < deep; z += 1) {
        const made = image(Math.max(1, width >> level), Math.max(1, height >> level), internal); // prettier-ignore
        if (target === CUBE) {
          for (let f = 0; f < 6; f += 1) images.set(at(0x8515 + f, level), { ...made, junk: new Set(made.junk) }); // prettier-ignore
        } else images.set(at(target, from + level, z), made);
      }
    }
  };
  const wipe = (kinds: string): void => {
    const [scissor, discard] = [on.has(0xc11), on.has(0x8c89)];
    const open = {
      color: (state.get(0xc23) as boolean[]).every(Boolean),
      depth: state.get(0xb72) as boolean,
      stencil: ((state.get(0xb98) as number) & 0xff) === 0xff,
    };
    if (scissor || discard) return;
    if (kinds.split(' ').every((kind) => open[kind as 'color'])) attached?.junk.clear(); // prettier-ignore
  };
  const takes = (n: number[]): boolean => {
    if (n.every((v) => typeof v !== 'number' || v >= 0)) return true;
    errors.push(INVALID_VALUE);
    return false;
  };
  const gl = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...a: unknown[]): unknown => {
          const n = a as number[];
          calls.push(name);
          switch (name) {
            case 'getError':
              return errors.shift() ?? 0;
            case 'getIntegerv':
              return BINDINGS[n[0]]
                ? (bound.get(BINDINGS[n[0]]) ?? 0)
                : Number(state.get(n[0])) | 0;
            case 'getParameter':
              return state.get(n[0]);
            case 'isEnabled':
              return on.has(n[0]);
            case 'enable':
            case 'disable':
              return void (name === 'enable' ? on.add(n[0]) : on.delete(n[0]));
            case 'colorMask':
              return void state.set(0xc23, a);
            case 'depthMask':
              return void state.set(0xb72, a[0]);
            case 'stencilMask':
              state.set(0xb98, n[0]);
              return void state.set(0x8ca5, n[0]);
            case 'stencilMaskSeparate':
              return void state.set(n[0] === 0x404 ? 0xb98 : 0x8ca5, n[1]);
            case 'pixelStorei':
              return void state.set(n[0], n[1]);
            case 'bindFramebuffer':
              if (n[0] !== 0x8ca9) bound.set(0x8ca8, n[1]);
              if (n[0] !== 0x8ca8) bound.set(0x8ca9, n[1]);
              return undefined;
            case 'bindTexture':
            case 'bindRenderbuffer':
            case 'bindBuffer':
              return void bound.set(n[0], n[1]);
            case 'renderbufferStorage':
            case 'renderbufferStorageMultisample': {
              if (!takes(n)) return undefined;
              const [format, width, height] = n.slice(-3);
              return void images.set(at(RENDERBUFFER, 0), image(width, height, format)); // prettier-ignore
            }
            case 'texImage2D':
              if (takes(n) && !undrawn.includes(-1)) store(n, 1, 1, n[1]);
              if (a[8]) images.get(at(n[0], n[1]))!.junk.clear();
              return undefined;
            case 'texImage3D':
              if (takes(n)) store(n, n[5], 1, n[1]);
              return undefined;
            case 'texStorage2D':
            case 'texStorage3D':
              if (takes(n)) store(n, n[5] ?? 1, n[1]);
              return undefined;
            case 'texSubImage2D':
            case 'texSubImage3D': {
              const deep = name === 'texSubImage3D';
              const [x, y] = [n[2], n[3]];
              const [w, h] = deep ? [n[5], n[6]] : [n[4], n[5]];
              const data = a[a.length - 1] as Uint8Array;
              assert.equal(bound.get(0x88ec) ?? 0, 0, 'from no buffer');
              assert.equal(state.get(0xcf2) ?? 0, 0, 'of packed rows');
              assert.ok(data.every((v) => v === 0));
              const into = images.get(at(n[0], n[1], deep ? n[4] : 0))!;
              for (let j = y; j < y + h; j += 1) {
                for (let i = x; i < x + w; i += 1) into.junk.delete(j * into.width + i); // prettier-ignore
              }
              return undefined;
            }
            case 'framebufferRenderbuffer':
              attached = n[3] ? images.get(at(RENDERBUFFER, 0)) : undefined;
              return undefined;
            case 'framebufferTexture2D':
              attached = n[3] ? images.get(at(n[2], n[4])) : undefined;
              return undefined;
            case 'framebufferTextureLayer': {
              const target = [T3D, ARRAY].find((t) => bound.get(t) === n[2]);
              attached = target ? images.get(at(target, n[3], n[4])) : undefined; // prettier-ignore
              return undefined;
            }
            case 'checkFramebufferStatus':
              return attached && !undrawn.includes(attached.format) ? 0x8cd5 : 0; // prettier-ignore
            case 'clearBufferfv':
              return wipe(n[0] === 0x1801 ? 'depth' : 'color');
            case 'clearBufferuiv':
              return wipe('color');
            case 'clearBufferiv':
              return wipe(n[0] === 0x1802 ? 'stencil' : 'color');
            case 'clearBufferfi':
              return wipe('depth stencil');
          }
          return name.startsWith('create') ? (names += 1) : 0;
        },
    },
  );
  const made = new GpuContext(gl, () => {}, () => {}, false, OPTIONS); // prettier-ignore
  images.clear();
  return {
    ...{ made, images, state, on, bound, calls, errors },
    run: (...commands: HtmlGLCommand[]): unknown => made.run([...commands, ['getError']]), // prettier-ignore
    /** How many images there are, and how many pixels nobody wrote. */
    left: (): [number, number] => [
      images.size,
      [...images.values()].reduce((sum, { junk }) => sum + junk.size, 0),
    ],
  };
}
const texture = (target: number): HtmlGLCommand[] => [
  ['createTexture', 1],
  ['bindTexture', target, ['o', 1]],
];
const RENDER: HtmlGLCommand[] = [
  ['createRenderbuffer', 1],
  ['bindRenderbuffer', RENDERBUFFER, ['o', 1]],
];

test('every texture and renderbuffer made with nothing in it is cleared', () => {
  const none: [HtmlGLCommand[], number][] = [
    [[...texture(T2D), ['texImage2D', T2D, 0, RGBA, 5, 3, 0, RGBA, UBYTE, null]], 1], // prettier-ignore
    [[...texture(T2D), ['texImage2D', T2D, 2, 0x1902, 4, 4, 0, 0x1902, 0x1405, null]], 1], // prettier-ignore
    [[...texture(CUBE), ['texImage2D', 0x8517, 0, RGBA, 4, 4, 0, RGBA, UBYTE, null]], 1], // prettier-ignore
    [[...texture(T3D), ['texImage3D', T3D, 0, RGBA, 4, 4, 3, 0, RGBA, UBYTE, null]], 3], // prettier-ignore
    [[...texture(T2D), ['texStorage2D', T2D, 3, 0x8058, 8, 8]], 3],
    [[...texture(CUBE), ['texStorage2D', CUBE, 2, 0x8058, 8, 8]], 12],
    [[...texture(T3D), ['texStorage3D', T3D, 3, 0x8058, 8, 8, 4]], 4 + 2 + 1],
    [[...texture(ARRAY), ['texStorage3D', ARRAY, 2, 0x8d7c, 8, 8, 4]], 8],
    [[...RENDER, ['renderbufferStorage', RENDERBUFFER, 0x8d82, 6, 5]], 1],
    [[...RENDER, ['renderbufferStorageMultisample', RENDERBUFFER, 4, 0x88f0, 6, 5]], 1], // prettier-ignore
    [[...RENDER, ['renderbufferStorage', RENDERBUFFER, 0x8d48, 6, 5]], 1],
    [[...RENDER, ['renderbufferStorage', RENDERBUFFER, 0x81a5, 6, 5]], 1],
  ];
  for (const [commands, count] of none) {
    const why = JSON.stringify(commands.at(-1));
    const { run, left, calls } = context();
    assert.equal(run(...commands), 0, why);
    assert.deepEqual(left(), [count, 0], why);
    assert.ok(!calls.includes('texSubImage2D'), `on the GPU: ${why}`);
  }
});

test('one no framebuffer draws to is given zeros a piece at a time, whatever the page’s layout', () => {
  for (const [target, call, images] of [
    [T2D, ['texStorage2D', T2D, 2, 0x8c3d, 700, 500], 2],
    [T3D, ['texStorage3D', T3D, 2, 0x8c3d, 300, 400, 2], 3],
    [CUBE, ['texStorage2D', CUBE, 1, 0x8c3d, 8, 8], 6],
    [T2D, ['texImage2D', T2D, 0, 0x8c3d, 9, 9, 0, 0x1907, FLOAT, null], 1],
  ] as [number, HtmlGLCommand, number][]) {
    const { run, left, state, bound } = context([0x8c3d]);
    const layout: HtmlGLCommand[] = [
      ['pixelStorei', 0xcf2, 1000],
      ['pixelStorei', 0xcf5, 8],
    ];
    // storage takes nothing from a buffer bound for uploads, and nor do these
    const stores = call[0] !== 'texImage2D';
    if (stores) layout.push(['createBuffer', 9], ['bindBuffer', 0x88ec, ['o', 9]]); // prettier-ignore
    assert.equal(run(...texture(target), ...layout, call), 0);
    assert.deepEqual(left(), [images, 0], `${call}`);
    assert.equal(state.get(0xcf2), 1000);
    assert.equal(state.get(0xcf5), 8);
    assert.equal(!!bound.get(0x88ec), stores, 'bound again');
  }
});

test('a clear is of the whole of it whatever the page has set, all of which it has back', () => {
  for (const call of [
    ['renderbufferStorage', RENDERBUFFER, 0x8058, 4, 4],
    ['renderbufferStorage', RENDERBUFFER, 0x88f0, 4, 4],
    ['renderbufferStorage', RENDERBUFFER, 0x8d48, 4, 4],
  ] as HtmlGLCommand[]) {
    const { run, left, state, on, bound } = context();
    run(
      ...RENDER,
      ['createFramebuffer', 2],
      ['createFramebuffer', 3],
      ['bindFramebuffer', 0x8ca8, ['o', 2]],
      ['bindFramebuffer', 0x8ca9, ['o', 3]],
      ['enable', 0xc11],
      ['enable', 0x8c89],
      ['colorMask', true, false, true, false],
      ['depthMask', false],
      ['stencilMaskSeparate', 0x404, 3],
      ['stencilMaskSeparate', 0x405, 5],
    );
    const before = JSON.stringify([[...state], [...on].sort(), [...bound]]);
    assert.equal(run(call), 0);
    assert.deepEqual(left(), [1, 0], `${call}`);
    assert.equal(JSON.stringify([[...state], [...on].sort(), [...bound]]), before); // prettier-ignore
  }
});

test('storage a page gives its pixels to is not cleared, nor is what a driver did not make', () => {
  const { run, calls, images, left } = context();
  const pixels = ['b', 'Uint8Array', Buffer.alloc(64).toString('base64')];
  calls.length = 0;
  run(...texture(T2D), ['texImage2D', T2D, 0, RGBA, 4, 4, 0, RGBA, UBYTE, pixels]); // prettier-ignore
  assert.ok(!calls.includes('checkFramebufferStatus'));
  // null is where in it they start, with a buffer bound for uploads
  run(['createBuffer', 9], ['bindBuffer', 0x88ec, ['o', 9]]);
  calls.length = 0;
  run(['texImage2D', T2D, 1, RGBA, 4, 4, 0, RGBA, UBYTE, null]);
  assert.ok(!calls.includes('checkFramebufferStatus'));
  // but storage takes none from it
  run(...RENDER, ['renderbufferStorage', RENDERBUFFER, 0x8058, 4, 4]);
  assert.ok(calls.includes('checkFramebufferStatus'));
  // one turned down leaves the page's own as it was, and the page its error
  const kept = [...images.values()][0];
  kept.junk.add(5);
  run(['bindBuffer', 0x88ec, null]);
  calls.length = 0;
  const wrong: HtmlGLCommand = ['texImage2D', T2D, 0, RGBA, 4, 4, -1, RGBA, UBYTE, null]; // prettier-ignore
  assert.equal(run(wrong), INVALID_VALUE);
  assert.ok(!calls.includes('checkFramebufferStatus'));
  assert.ok(kept.junk.has(5));
  assert.equal(run(), 0, 'told once');
  assert.ok(left()[0] > 0);
});

test('an error the page had before its storage is still the page’s', () => {
  const { run, errors } = context();
  errors.push(INVALID_VALUE);
  assert.equal(run(...RENDER, ['renderbufferStorage', RENDERBUFFER, 0x8058, 4, 4]), INVALID_VALUE); // prettier-ignore
});

test('storage of a format this side does not clear is none', () => {
  const { run, calls } = context();
  assert.equal(run(...texture(T2D), ['texStorage2D', T2D, 1, 0x8e8c, 4, 4]), INVALID_ENUM); // prettier-ignore
  assert.ok(!calls.includes('texStorage2D'));
  // S3TC's is its blocks, given zeros
  assert.equal(run(...texture(T2D), ['texStorage2D', T2D, 1, 0x83f1, 4, 4]), 0); // prettier-ignore
  assert.ok(calls.includes('compressedTexSubImage2D'));
});

const context2 = (await gpuWebGL())?.open({ ...OPTIONS }) as unknown as {
  run(commands: HtmlGLCommand[]): unknown;
  dispose(): void;
} | null;

test('a GPU makes storage of each format and reads it back as zeros', (t) => {
  if (!context2) return t.skip('no GPU here');
  t.after(() => context2.dispose());
  const run = (...commands: HtmlGLCommand[]): unknown => context2.run([...commands, ['getError']]); // prettier-ignore
  for (const format of [
    ...[0x8058, 0x8051, 0x8d7c, 0x8d8e, 0x881a, 0x8814, 0x8c3a, 0x8c3d],
    ...[0x8f97, 0x881b, 0x8d7d, 0x81a6, 0x8cac, 0x88f0, 0x8056, 0x822d],
  ]) {
    const why = format.toString(16);
    assert.equal(run(...texture(T2D), ['texStorage2D', T2D, 3, format, 9, 7]), 0, why); // prettier-ignore
    assert.equal(run(...texture(CUBE), ['texStorage2D', CUBE, 2, format, 8, 8]), 0, why); // prettier-ignore
    assert.equal(run(...texture(ARRAY), ['texStorage3D', ARRAY, 2, format, 9, 7, 3]), 0, why); // prettier-ignore
  }
  // a clear that is the driver's own doing would show nothing: one over what
  // a page wrote does, so the same storage is made over it again
  const full = ['b', 'Uint8Array', Buffer.alloc(16 * 16 * 4, 0xab).toString('base64')]; // prettier-ignore
  const read = (): Buffer =>
    Buffer.from(context2.run([['readPixels', 0, 0, 16, 16, RGBA, UBYTE, 1024]]) as string, 'base64'); // prettier-ignore
  run(
    ...texture(T2D),
    ['texImage2D', T2D, 0, RGBA, 16, 16, 0, RGBA, UBYTE, full],
    ['createFramebuffer', 7],
    ['bindFramebuffer', FRAMEBUFFER, ['o', 7]],
    ['framebufferTexture2D', FRAMEBUFFER, 0x8ce0, T2D, ['o', 1], 0],
    ['enable', 0xc11],
    ['scissor', 0, 0, 1, 1],
  );
  assert.ok(read().every((v) => v === 0xab));
  assert.equal(run(['texImage2D', T2D, 0, RGBA, 16, 16, 0, RGBA, UBYTE, null]), 0); // prettier-ignore
  assert.ok(read().every((v) => v === 0));
});
