// `<Html foldingScreen>`: a folding screen's posture and the folds across
// the viewport, which `device-posture`, the viewport segment media
// features, the `viewport-segment-*` environment variables,
// `viewport.segments` and `navigator.devicePosture` are answered from.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import React, { useState } from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlDisplay } from '../../src/html/index.js';
import { displayShape, segmentEnvironment } from '../../src/html/display.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('a fold cuts the viewport into segments, and one outside it cuts nothing', () => {
  const across = displayShape(
    { features: [{ orientation: 'vertical', offset: 100, maskLength: 20 }] },
    300,
    200,
  );
  assert.equal(across.columns, 2);
  assert.equal(across.rows, 1);
  assert.deepEqual(across.segments, [
    { x: 0, y: 0, width: 100, height: 200 },
    { x: 120, y: 0, width: 180, height: 200 },
  ]);
  assert.equal(
    segmentEnvironment(across, 'viewport-segment-left', [1, 0]),
    '120px',
  );
  assert.equal(
    segmentEnvironment(across, 'viewport-segment-bottom', [0, 0]),
    '200px',
  );
  assert.equal(
    segmentEnvironment(across, 'viewport-segment-left', [0, 1]),
    undefined,
  );
  const outside = displayShape(
    { features: [{ orientation: 'horizontal', offset: 250, maskLength: 10 }] },
    300,
    200,
  );
  assert.equal(outside.segments.length, 1);
  assert.equal(
    segmentEnvironment(outside, 'viewport-segment-top', [0, 0]),
    undefined,
  );
});

test('the media features, the variables, the segments and the posture follow the screen', async () => {
  const logs: string[] = [];
  let set: (d: HtmlDisplay | undefined) => void = () => {};
  function Shown() {
    const [display, setDisplay] = useState<HtmlDisplay | undefined>();
    set = setDisplay;
    return h(Html, {
      source: `<!doctype html><style>
        div { width: 5px }
        @media (horizontal-viewport-segments: 2) and (device-posture: folded) {
          div { width: env(viewport-segment-width 1 0, 1px) }
        }
        @media (vertical-viewport-segments > 1) { div { width: 7px } }
      </style><div id=d></div><script>
        const d = document.getElementById('d');
        const two = matchMedia('(horizontal-viewport-segments: 2)');
        two.onchange = () => console.log('two', two.matches,
          getComputedStyle(d).width, viewport.segments.length,
          viewport.segments[1]?.x);
        navigator.devicePosture.onchange = () =>
          console.log('posture', navigator.devicePosture.type);
        console.log('first', getComputedStyle(d).width,
          viewport.segments.length, navigator.devicePosture.type);
      </script>`,
      partial: false,
      baseUrl: 'https://example.test/',
      foldingScreen: display,
      scripts: { log: (_level: string, text: string) => void logs.push(text) },
    });
  }
  await renderX11(
    React.createElement(Shown),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const until = async (prefix: string): Promise<string> => {
    const end = Date.now() + 5000;
    const found = () => logs.find((l) => l.startsWith(`${prefix} `));
    while (!found() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
    const line = found();
    assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
    logs.splice(logs.indexOf(line), 1);
    return line.slice(prefix.length + 1);
  };
  assert.equal(await until('first'), '5px 1 continuous');
  await act(async () =>
    set({
      posture: 'folded',
      features: [{ orientation: 'vertical', offset: 100, maskLength: 20 }],
    }),
  );
  assert.equal(await until('posture'), 'folded');
  assert.equal(await until('two'), 'true 180px 2 120');
  await act(async () => set(undefined));
  assert.equal(await until('posture'), 'continuous');
  assert.equal(await until('two'), 'false 5px 1 undefined');
});
