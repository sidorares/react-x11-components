// The runner's fake headset (`scripts/conformance/webxr-fake.ts`): what a WebXR
// test sets on its page is what a session's next frame says.

import assert from 'node:assert/strict';
import nodeTest, { afterEach, test } from 'node:test';

import type { DrawnNode } from 'react-x11';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';

import {
  RunnerHeadsets,
  XR_TEST,
} from '../../scripts/conformance/webxr-fake.js';
import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

(FONTS ? test : nodeTest.skip)(
  'a test’s headset is what its page’s sessions are of',
  async () => {
    const lines: string[] = [];
    const headsets = new RunnerHeadsets();
    await renderX11(
      h(Html, {
        'data-testname': 'doc',
        source: `<!DOCTYPE html><body><script>
      // the runner presses it: here the test does, anywhere
      var test_driver = { click(button) { console.log('ready'); document.addEventListener('mouseup', () => button.onclick(), { once: true }); } };
      </script><script>${XR_TEST}</script><script>
      const at = (x, y, z) => ({ position: [x, y, z], orientation: [0, 0, 0, 1] });
      const place = (pose) => pose && [...pose.transform.matrix.slice(12, 15)].join() + (pose.emulatedPosition ? '!' : '');
      const view = (eye) => ({ eye, viewOffset: at(0, 0, 0), resolution: { width: 200, height: 200 },
        projectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 3, 2, -1, -1, 0, 0, -0.2, 0] });
      (async () => {
        const device = await navigator.xr.test.simulateDeviceConnection({
          supportedModes: ['inline', 'immersive-vr'], views: [view('left'), view('right')],
          viewerOrigin: at(0, 1, 0), supportedFeatures: ['local'], environmentBlendMode: 'opaque' });
        const gl = document.createElement('canvas').getContext('webgl');
        await gl.makeXRCompatible();
        const session = await new Promise((go) => navigator.xr.test.simulateUserActivation(() => go(navigator.xr.requestSession('immersive-vr'))));
        session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
        const space = await session.requestReferenceSpace('local');
        const said = [];
        session.addEventListener('select', () => said.push('select'));
        session.addEventListener('end', () => console.log('said ' + said.join(' ')));
        const frame = (inside) => new Promise((go) => session.requestAnimationFrame((t, f) => { inside(f); go(); }));
        const gaze = device.simulateInputSourceConnection({ handedness: 'none', targetRayMode: 'gaze', profiles: [], pointerOrigin: at(0, 1, -1), selectionClicked: true });
        await frame((f) => {
          said.push([...f.getViewerPose(space).views[0].projectionMatrix].map((n) => Math.round(n * 10) / 10 + 0).join());
          device.setViewerOrigin(at(5, 1, 0), true);
        });
        // set in a frame, and so in the next; a gaze's ray has gone with it
        await frame((f) => {
          const [source] = session.inputSources;
          said.push(place(f.getViewerPose(space)), place(f.getPose(source.targetRaySpace, space)), source.gripSpace);
          gaze.disconnect();
        });
        await frame(() => said.push(session.inputSources.length));
        device.disconnect();
      })().catch((e) => console.log('said ' + e.stack));
      </script>`,
        baseUrl: 'https://web-platform.test/webxr/a.https.html',
        scripts: {
          devices: { xr: headsets },
          log: (_level, text) => {
            if (!headsets.heard(text)) lines.push(text);
          },
        },
      }),
      { width: 300, height: 200, fonts: FONTS! },
    );
    const until = async (name: string): Promise<string> => {
      for (let turn = 0; turn < 4000; turn += 1) {
        const line = lines.find((l) => l.startsWith(name));
        if (line) return line;
        await act(() => new Promise((go) => setImmediate(go)));
      }
      throw new Error(`no '${name}' in ${JSON.stringify(lines)}`);
    };
    await until('ready');
    const doc = screen.getByTestName('doc') as DrawnNode;
    await act(async () => {
      fireEvent.mouseDown(doc, {});
      fireEvent.mouseUp(doc, {});
    });
    assert.equal(
      await until('said'),
      'said select 1,0,0,0,0,1,0,0,3,2,-1,-1,0,0,-0.2,0 5,1,0! 5,1,-1  0',
    );
  },
);
