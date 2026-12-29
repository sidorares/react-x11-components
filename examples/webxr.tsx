// Run with: npm run examples:webxr -- [url]   (needs a display, a network and
// a GPU x11-dri can reach)
//
// A WebXR page as it was written, three.js's own by default, in a headset that
// is the lower half of the window: `HtmlDevices.xr` is `SimulatedHeadset`
// (`webxr-headset.ts`). Press the page's own button, then drag in the
// headset to look about, W A S D to walk, a click for the controller's
// trigger, and Escape to take it off.
import React, { useMemo, useRef, useState } from 'react';
import { createRoot, useVideoFrames } from 'react-x11';

import { gpuWebGL, Html, HtmlNetwork } from '../src/html/index.js';
import { SimulatedHeadset } from './webxr-headset.js';

const URL_ =
  process.argv[2] ?? 'https://threejs.org/examples/webxr_xr_cubes.html';
const EYE = { width: 480, height: 480 };
/** How far a step is, in metres, and a pixel of a drag, in radians. */
const STEP = 0.15;
const TURN = 0.005;
const WALKS: Record<string, [number, number]> = {
  w: [0, STEP],
  s: [0, -STEP],
  a: [-STEP, 0],
  d: [STEP, 0],
};

const network = new HtmlNetwork();
const source = await (await fetch(URL_)).text();
const webgl = (await gpuWebGL()) ?? undefined;
const headset = new SimulatedHeadset(EYE.width, EYE.height);

function App(): React.ReactElement {
  const frames = useVideoFrames({
    width: EYE.width * 2,
    height: EYE.height,
    format: 'BGRA',
    range: 'full',
  });
  const [on, setOn] = useState(false);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  headset.onSession = setOn;
  headset.show = (picture) => {
    const pixels = picture.read();
    if (!pixels) return;
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i];
      pixels[i] = pixels[i + 2];
      pixels[i + 2] = red;
    }
    frames.push(pixels);
  };
  const scripts = useMemo(
    () => ({
      fetch: network.fetcher(URL_),
      devices: { xr: headset },
      webgl,
    }),
    [],
  );
  return (
    <window title="react-x11 — WebXR" width={960} height={960}>
      <box style={{ height: EYE.height, overflow: 'scroll' }}>
        <Html
          source={source}
          partial={false}
          baseUrl={URL_}
          onResource={network.resources(URL_)}
          scripts={scripts}
        />
      </box>
      <box
        focusable
        style={{ height: EYE.height, backgroundColor: '#111' }}
        onMouseDown={(e) => {
          e.capturePointer?.();
          drag.current = { x: e.x, y: e.y, moved: false };
          headset.trigger(true);
        }}
        onMouseMove={(e) => {
          const from = drag.current;
          if (!from) return;
          headset.look((e.x - from.x) * TURN, (from.y - e.y) * TURN);
          drag.current = { x: e.x, y: e.y, moved: true };
        }}
        onMouseUp={() => {
          drag.current = null;
          headset.trigger(false);
        }}
        onKeyDown={(e) => {
          const walk = WALKS[(e.key ?? '').toLowerCase()];
          if (walk) headset.walk(...walk);
          else if (e.key === 'Escape') headset.takeOff();
        }}
      >
        {on ? (
          <video frames={frames} style={EYE_BOTH} />
        ) : (
          <text style={{ color: '#aaa', padding: 24 }}>
            The headset is off: press the page's button above.
          </text>
        )}
      </box>
    </window>
  );
}
const EYE_BOTH = { width: EYE.width * 2, height: EYE.height };

const root = await createRoot();
root.render(<App />);
