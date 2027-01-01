// WebXR over a headset a host hands in (`HtmlDevices.xr`): what a page is told
// and when, in the order it is told it, and what it draws in and where that
// goes.

import assert from 'node:assert/strict';
import nodeTest, { afterEach, test } from 'node:test';

import type { DrawnNode } from 'react-x11';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlScripts } from '../../src/html/index.js';
import { gpuWebGL } from '../../src/html/webgl.js';
import { FakeHeadset, at } from '../fake-xr.js';
import { FONTS, h } from './harness.js';

const pressing = FONTS ? test : nodeTest.skip;

afterEach(cleanup);
await preloadHtmlScripts();

async function page(markup: string, scripts: Partial<HtmlScripts> = {}) {
  const lines: string[] = [];
  await renderX11(
    h(Html, {
      'data-testname': 'doc',
      source: `<!DOCTYPE html><body>${markup}`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: { log: (_level, text) => lines.push(text), ...scripts },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  return {
    lines,
    async until(name: string): Promise<string> {
      for (let turn = 0; turn < 2000; turn += 1) {
        const line = lines.find((l) => l.startsWith(`${name} `));
        if (line) return line.slice(name.length + 1);
        await act(() => new Promise((go) => setImmediate(go)));
      }
      throw new Error(`no '${name}' in ${JSON.stringify(lines)}`);
    },
    press: () =>
      act(async () => {
        const doc = screen.getByTestName('doc') as DrawnNode;
        fireEvent.mouseDown(doc, {});
        fireEvent.mouseUp(doc, {});
      }),
  };
}

/** A session entered by a press, with a layer and a `log` of what it fires. */
const ENTER = `
  const press = new Promise((go) => document.addEventListener('mouseup', go, { once: true }));
  const gl = document.createElement('canvas').getContext('webgl2');
  const enter = async (init) => {
    await gl.makeXRCompatible();
    console.log('ready', '');
    await press;
    const session = await navigator.xr.requestSession('immersive-vr', init);
    session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
    return session;
  };
  const frame = (session) => new Promise((go) => session.requestAnimationFrame((time, f) => go(f)));
  const near = (list) => Array.from(list, (n) => Math.round(n * 1000) / 1000 + 0).join(',');
  const fail = (e) => console.log('failed', e.name, e.message);
`;

test('a page whose host has no headset has no navigator.xr, and nothing of it', async () => {
  const { until } = await page(`<script>
    const gl = document.createElement('canvas').getContext('webgl', { xrCompatible: true });
    console.log('has', 'xr' in navigator, 'XRSession' in window, 'makeXRCompatible' in gl,
      gl.getContextAttributes().xrCompatible);
  </script>`);
  assert.equal(await until('has'), 'false false false false');
});

test('a realm is handed the source of it only as a page first touches it', async () => {
  const { until } = await page(
    `<script>
    const kind = () => 'value' in Object.getOwnPropertyDescriptor(window, 'XRSession');
    console.log('before', 'xr' in navigator, kind());
    const { xr } = navigator;
    console.log('after', kind(), xr === navigator.xr, xr instanceof XRSystem,
      Object.prototype.toString.call(xr), String(XRSession));
  </script>`,
    { devices: { xr: new FakeHeadset() } },
  );
  assert.equal(await until('before'), 'true false');
  assert.equal(
    await until('after'),
    'true true true [object XRSystem] function XRSession() { [native code] }',
  );
});

test('an immersive session wants a press, a mode the device has, and the document’s policy', async () => {
  const xr = new FakeHeadset();
  const { until } = await page(
    `<script>
    const said = (p) => p.then((v) => v, (e) => e.name);
    Promise.all([
      navigator.xr.isSessionSupported('inline'),
      navigator.xr.isSessionSupported('immersive-vr'),
      navigator.xr.isSessionSupported('immersive-ar'),
      said(navigator.xr.requestSession('immersive-vr')),
      said(navigator.xr.requestSession('nowhere')),
      said(navigator.xr.requestSession('inline', { requiredFeatures: ['local'] })),
    ]).then((all) => console.log('said', all.join(' ')));
  </script>`,
    { devices: { xr } },
  );
  assert.equal(
    await until('said'),
    'true true false SecurityError TypeError SecurityError',
  );
  assert.equal(xr.opened.length, 0);
  const refused = await page(
    `<script>
    const said = (p) => p.then((v) => v, (e) => e.name);
    Promise.all([
      navigator.xr.isSessionSupported('inline'),
      said(navigator.xr.isSessionSupported('immersive-vr')),
      said(document.createElement('canvas').getContext('webgl').makeXRCompatible()),
    ]).then((all) => console.log('policy', all.join(' ')));
  </script>`,
    {
      devices: { xr },
      headers: [['Permissions-Policy', 'xr-spatial-tracking=()']],
    },
  );
  assert.equal(
    await refused.until('policy'),
    'true SecurityError SecurityError',
  );
});

test('an inline session with no feature shows the canvas, and asks the device nothing', async () => {
  const xr = new FakeHeadset();
  xr.frame = { ...xr.frame, viewer: at(1, 2, 3) };
  const { until } = await page(
    `<canvas width=200 height=100></canvas><script>${ENTER}
    navigator.xr.requestSession('inline').then(async (session) => {
      const gl = document.querySelector('canvas').getContext('webgl');
      const layer = new XRWebGLLayer(session, gl);
      session.updateRenderState({ baseLayer: layer, inlineVerticalFieldOfView: Math.PI / 2 });
      const space = await session.requestReferenceSpace('viewer');
      session.requestAnimationFrame((time, f) => {
        const { views, transform } = f.getViewerPose(space);
        const v = layer.getViewport(views[0]);
        console.log('inline', layer.framebuffer, views.length, views[0].eye,
          [v.x, v.y, v.width, v.height].join(), near(transform.matrix), near(views[0].projectionMatrix).slice(0, 14));
      });
      console.log('features', session.enabledFeatures.join(), await session.requestReferenceSpace('local').catch((e) => e.name));
    }).catch(fail);
  </script>`,
    { devices: { xr } },
  );
  assert.equal(await until('features'), 'viewer NotSupportedError');
  assert.equal(
    await until('inline'),
    'null 1 none 0,0,200,100 1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1 0.5,0,0,0,0,1,',
  );
  assert.equal(xr.opened.length, 0);
});

test('an inline session shows as its page does', async () => {
  let hidden = false;
  let changed = () => {};
  const { until } = await page(
    `<script>${ENTER}
    // a page hidden before it is shown hears nothing of it
    new Promise((go) => (onpageshow = () => setTimeout(go))).then(() =>
      navigator.xr.requestSession('inline')).then((session) => {
      session.onvisibilitychange = (e) =>
        console.log('now-' + session.visibilityState, e.session === session, document.visibilityState);
      console.log('began', session.visibilityState);
      const turned = (...q) => { try { return new XRRigidTransform({}, new DOMPoint(...q)).orientation.w; } catch (e) { return e.name; } };
      console.log('turned', turned(0, 0, 0, 2), turned(0, 0, 0, 0), turned(-Number.MAX_VALUE, 0, 0, 0), turned(NaN));
    }).catch(fail);
  </script>`,
    {
      devices: { xr: new FakeHeadset() },
      visibility: {
        hidden: () => hidden,
        watch: (fn) => {
          changed = fn;
          return () => {};
        },
      },
    },
  );
  assert.equal(await until('began'), 'visible');
  assert.equal(
    await until('turned'),
    '1 InvalidStateError InvalidStateError TypeError',
  );
  hidden = true;
  changed();
  assert.equal(await until('now-hidden'), 'true hidden');
  hidden = false;
  changed();
  assert.equal(await until('now-visible'), 'true visible');
});

pressing(
  'a frame says where the viewer and its eyes are in each space, and its picture goes to the device',
  async () => {
    const xr = new FakeHeadset();
    xr.frame = {
      ...xr.frame,
      viewer: { ...at(1, 1.5, 2), linearVelocity: [1, 0, 0] },
      floor: at(0, -0.5, 0),
      bounds: [
        [1, 1],
        [1, -1],
        [-1.02, 0],
      ],
    };
    const { until, press } = await page(
      `<script>${ENTER}
      enter({ requiredFeatures: ['local-floor'], optionalFeatures: ['bounded-floor', 'hand-tracking'] }).then(async (session) => {
        const spaces = await Promise.all(['viewer', 'local', 'local-floor', 'bounded-floor'].map((t) => session.requestReferenceSpace(t)));
        const moved = spaces[1].getOffsetReferenceSpace(new XRRigidTransform({ x: 1 }, { y: Math.SQRT1_2, w: Math.SQRT1_2 }));
        const f = await new Promise((go) => session.requestAnimationFrame((time, f) => {
          const layer = session.renderState.baseLayer;
          console.log('spaces', [...spaces, moved].map((s) => near(f.getViewerPose(s).transform.matrix.slice(12, 15))).join(' '));
          const pose = f.getViewerPose(moved);
          console.log('eyes', pose.views.map((v) => v.eye + ' ' + near(v.transform.matrix.slice(12, 15))).join(' '));
          console.log('speed', near([pose.linearVelocity.x, pose.linearVelocity.y, pose.linearVelocity.z]), pose.angularVelocity);
          console.log('left', near(pose.views[0].projectionMatrix));
          const ports = pose.views.map((v) => layer.getViewport(v)).map((p) => [p.x, p.y, p.width, p.height]);
          console.log('ports', layer.framebufferWidth, layer.framebufferHeight, JSON.stringify(ports));
          console.log('room', spaces[3].boundsGeometry.map((p) => near([p.x, p.y, p.z])).join(' '));
          go(f);
        }));
        let after;
        try { f.getViewerPose(spaces[0]); } catch (e) { after = e.name; }
        console.log('after', after, session.enabledFeatures.join());
      }).catch(fail);
    </script>`,
      { devices: { xr } },
    );
    await until('ready');
    await press();
    assert.equal(
      await until('spaces'),
      '0,0,0 1,1.5,2 1,2,2 1,2,2 -2,1.5,0',
      'each space, the viewer in it',
    );
    assert.equal(await until('eyes'), 'left -2,1.5,-0.03 right -2,1.5,0.03');
    assert.equal(await until('speed'), '0,0,1 null');
    assert.equal(
      await until('left'),
      '0.667,0,0,0,0,1,0,0,-0.333,0,-1,-1,0,0,-0.2,0',
    );
    // half the device's own pixels, as it says a frame is drawn at
    assert.equal(await until('ports'), '100 40 [[0,0,50,40],[50,0,50,40]]');
    // and the room to five centimetres
    assert.equal(await until('room'), '1,0,1 1,0,-1 -1,0,0');
    assert.equal(
      await until('after'),
      'InvalidStateError viewer,local,local-floor,bounded-floor',
    );
    assert.deepEqual(xr.opened, [
      {
        mode: 'immersive-vr',
        features: ['viewer', 'local', 'local-floor', 'bounded-floor'],
        origin: 'https://example.test',
      },
    ]);
    const [picture] = xr.pictures;
    assert.deepEqual([picture.width, picture.height], [100, 40]);
    assert.deepEqual(picture.views, [
      { eye: 'left', x: 0, y: 0, width: 50, height: 40 },
      { eye: 'right', x: 50, y: 0, width: 50, height: 40 },
    ]);
    // a page whose host draws no WebGL has nothing to hand over
    assert.equal(picture.surface, null);
    assert.equal(picture.read(), null);
  },
);

/** Every event of a session and every frame, in order, on one line. */
const LOGGED = `
  const log = [];
  const listen = (session) => {
    for (const type of ['inputsourceschange', 'selectstart', 'select', 'selectend', 'squeezestart', 'squeeze', 'squeezeend', 'visibilitychange', 'visibilitymaskchange', 'end']) {
      session.addEventListener(type, (e) => {
        if (e.session && e.session !== session) log.push('another session');
        log.push(type === 'inputsourceschange' ? '+' + e.added.length + '-' + e.removed.length : type);
      });
    }
  };
  const frames = async (session, n, inside = () => {}) => {
    for (let i = 0; i < n; i += 1) {
      await new Promise((go) => session.requestAnimationFrame((time, f) => { log.push('|'); inside(f, i); go(); }));
    }
  };
`;
const HAND = {
  id: 7,
  handedness: 'right' as const,
  targetRayMode: 'tracked-pointer' as const,
  profiles: ['generic-trigger'],
  targetRay: { ...at(0, 1, 0), emulated: true },
  grip: at(0, 1, 0.1),
  gamepad: {
    buttons: [{ pressed: true, touched: true, value: 1 }],
    axes: [0, 0.5],
  },
};

pressing(
  'controllers come, press and go in order, each before its frame’s callbacks',
  async () => {
    const xr = new FakeHeadset();
    const steps = [
      { inputs: [HAND] },
      { inputs: [{ ...HAND, select: true }] },
      { inputs: [{ ...HAND, select: true, squeezed: true }] },
      { inputs: [{ ...HAND, selected: true }] },
      // another hand's is another source, though the device calls it one
      { inputs: [{ ...HAND, select: true, handedness: 'left' as const }] },
      { inputs: [] },
    ];
    xr.onSubmit = () => {
      xr.frame = { ...xr.frame, ...steps.shift() };
    };
    const { until, press } = await page(
      `<script>${ENTER}${LOGGED}
      enter({}).then(async (session) => {
        listen(session);
        const space = await session.requestReferenceSpace('local');
        const { inputSources } = session;
        const seen = [];
        await frames(session, 7, (f, i) => {
          const [hand] = inputSources;
          if (!seen.includes(hand)) seen.push(hand);
          if (i !== 1) return;
          console.log('hand', hand.handedness, hand.targetRayMode, hand.profiles.join(),
            near(f.getPose(hand.gripSpace, space).transform.matrix.slice(12, 15)),
            f.getPose(hand.targetRaySpace, space).emulatedPosition,
            hand.gamepad instanceof Gamepad, hand.gamepad.mapping, hand.gamepad.buttons[0].pressed, hand.gamepad.axes.join());
        });
        console.log('log', log.join(' '));
        console.log('seen', seen.length, [...inputSources].length, 0 in inputSources, seen[1].gamepad.connected);
      }).catch(fail);
    </script>`,
      { devices: { xr } },
    );
    await until('ready');
    await press();
    assert.equal(
      await until('hand'),
      'right tracked-pointer generic-trigger 0,1,0.1 true true xr-standard true 0,0.5',
    );
    assert.equal(
      await until('log'),
      [
        '|',
        '+1-0 |',
        'selectstart |',
        'squeezestart squeeze squeezeend |',
        'select selectend |',
        '+1-1 selectstart |',
        // taken away while it was held: let go of, and nothing chosen
        'selectend +0-1 |',
      ].join(' '),
    );
    assert.equal(await until('seen'), '3 0 false false');
  },
);

pressing(
  'a session ended from a press lets it go, and says it is over last',
  async () => {
    const xr = new FakeHeadset();
    xr.onSubmit = () => {
      xr.frame = { ...xr.frame, inputs: [{ ...HAND, selected: true }] };
    };
    const { until, press } = await page(
      `<script>${ENTER}${LOGGED}
      enter({}).then(async (session) => {
        listen(session);
        await frames(session, 1);
        session.addEventListener('selectstart', () => {
          session.end().then(() => console.log('log', log.join(' '),
            session.requestAnimationFrame(() => {})));
          session.end().catch((e) => log.push(e.name));
        });
        session.requestAnimationFrame(() => log.push('never'));
      }).catch(fail);
    </script>`,
      { devices: { xr } },
    );
    await until('ready');
    await press();
    assert.equal(
      await until('log'),
      '| +1-0 selectstart selectend InvalidStateError end 0',
    );
    assert.equal(xr.ended, 1);
    assert.equal(xr.pictures.length, 1);
  },
);

pressing(
  'what the device tells of itself reaches the page: hidden, recentred, a lens’s shape, gone',
  async () => {
    const xr = new FakeHeadset();
    const { until, press } = await page(
      `<script>${ENTER}${LOGGED}
      navigator.xr.addEventListener('devicechange', () => log.push('devicechange'));
      enter({ requiredFeatures: ['local-floor'] }).then(async (session) => {
        listen(session);
        const space = await session.requestReferenceSpace('local');
        const viewer = await session.requestReferenceSpace('viewer');
        for (const s of [space, viewer]) s.onreset = (e) => log.push('reset', e.referenceSpace === space, e.transform);
        session.addEventListener('visibilitymaskchange', (e) => log.push(e.eye, e.index, near(e.vertices)));
        await frames(session, 2);
        session.addEventListener('visibilitychange', () => {
          console.log(session.visibilityState, log.splice(0).join(' '));
        });
        console.log('running', log.splice(0).join(' '));
        await frames(session, 1);
        session.requestAnimationFrame(() => log.push('drawn'));
        session.addEventListener('end', () => setTimeout(() => console.log('log', log.join(' '))));
      }).catch(fail);
    </script>`,
      { devices: { xr } },
    );
    xr.onSubmit = () => {
      if (xr.pictures.length !== 1) return;
      const [left, right] = xr.frame.views;
      const mask = { vertices: [0, 0, 1, 0, 0, 1], indices: [0, 1, 2] };
      xr.frame = {
        ...xr.frame,
        reset: true,
        views: [left, { ...right, mask }],
      };
    };
    await until('ready');
    await press();
    assert.equal(
      await until('running'),
      '| reset true  visibilitymaskchange right 1 0,0,1,0,0,1 |',
    );
    await act(async () => xr.events!.visibility('hidden'));
    // the frame asked for waits until the page shows
    assert.match(await until('hidden'), /visibilitychange$/);
    const drawn = xr.pictures.length;
    await act(async () => xr.events!.visibility('visible-blurred'));
    await until('visible-blurred');
    assert.ok(xr.pictures.length >= drawn);
    await act(async () => xr.unplug());
    assert.match(await until('log'), /devicechange.*end|end.*devicechange/);
  },
);

pressing(
  'a device whose user says no is a mode that is not supported',
  async () => {
    const xr = new FakeHeadset();
    xr.refuses = true;
    const { until, press } = await page(
      `<script>${ENTER} enter({}).catch(fail);</script>`,
      { devices: { xr } },
    );
    await until('ready');
    await press();
    assert.match(await until('failed'), /^NotSupportedError /);
  },
);

const webgl = await gpuWebGL();
// whether there is a GPU is an open's to say: a machine with none has x11-dri
const probe = webgl?.open({
  version: 2,
  width: 1,
  height: 1,
  alpha: true,
  depth: false,
  stencil: false,
  antialias: false,
  premultipliedAlpha: true,
});
probe?.dispose();
const drawing = FONTS && probe ? test : nodeTest.skip;

drawing(
  'a layer is drawn in only inside its frame, starts clear, and is handed over off the GPU or on it',
  async () => {
    const xr = new FakeHeadset();
    const read: number[][] = [];
    xr.onSubmit = (picture) => {
      const pixels = picture.read()!;
      const pixel = (x: number, y: number) => [
        ...pixels.subarray(
          (y * picture.width + x) * 4,
          (y * picture.width + x) * 4 + 4,
        ),
      ];
      read.push(pixel(10, 5), pixel(60, 5), pixel(10, 35));
    };
    const { until, press } = await page(
      `<script>${ENTER}${LOGGED}
      enter({}).then(async (session) => {
        const { framebuffer } = await new Promise((go) => session.requestAnimationFrame(() => go(session.renderState.baseLayer)));
        const errors = [];
        const does = (name, ...args) => { gl[name](...args); errors.push(gl.getError().toString(16)); };
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        does('clear', gl.COLOR_BUFFER_BIT);
        does('framebufferRenderbuffer', gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, null);
        does('deleteFramebuffer', framebuffer);
        does('invalidateFramebuffer', gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
        errors.push(gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_UNSUPPORTED);
        await frames(session, 1, () => {
          errors.push(gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE);
          // the left eye's lower half, and nothing the page set is lost
          gl.clearColor(1, 0, 0, 1);
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(0, 0, 50, 20);
          does('clear', gl.COLOR_BUFFER_BIT);
        });
        await frames(session, 1, () => {
          gl.scissor(50, 20, 50, 20);
          does('clear', gl.COLOR_BUFFER_BIT);
        });
        console.log('errors', errors.join(' '), xrLayer(session));
      }).catch(fail);
      const xrLayer = (session) => session.renderState.baseLayer.antialias;
    </script>`,
      { devices: { xr }, webgl: webgl! },
    );
    await until('ready');
    await press();
    assert.equal(await until('errors'), '506 502 502 506 true true 0 0 true');
    const clear = [0, 0, 0, 0];
    const red = [255, 0, 0, 255];
    // three pixels a frame: up left, up right, down left
    assert.deepEqual(read, [
      clear,
      clear,
      clear,
      clear,
      clear,
      red,
      clear,
      red,
      clear,
    ]);
    if (process.platform === 'darwin') {
      const ids = xr.pictures.map((p) => p.surface!.id);
      assert.equal(new Set(ids).size, 3);
    }
    // and nothing is read once the frame has been taken
    assert.equal(xr.pictures[0].read(), null);
  },
);
