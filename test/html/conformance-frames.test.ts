// The WPT runner steps a page with `act()`, whose every call draws a frame of
// its own (`scripts/conformance/one-frame.ts`).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { oneFrameAtATime } from '../../scripts/conformance/one-frame.js';
import type { FrameNode } from '../../scripts/conformance/one-frame.js';
import { FONTS } from './harness.js';

afterEach(cleanup);

test('a page that animates for ever is drawn a frame at a time however often act() steps it', async () => {
  // a `<progress>` of no value never comes to rest: each step left one more
  // run of frames, all of them asking for the next
  const result = await renderX11(
    React.createElement(Html, {
      source: '<!doctype html><progress></progress>',
      partial: false,
    }),
    { width: 200, height: 100, fonts: FONTS! },
  );
  const node = (result as unknown as { windowNode: FrameNode }).windowNode;
  oneFrameAtATime(node);
  const win = node.window!;
  const ask = win.requestAnimationFrame!.bind(win);
  let coming = 0;
  let drawn = 0;
  win.requestAnimationFrame = (run) => {
    coming += 1;
    return ask(() => {
      coming -= 1;
      drawn += 1;
      run();
    });
  };
  for (let i = 0; i < 8; i += 1) await act();
  // those the steps left behind are over a frame later, and one goes on
  const before = drawn;
  for (let i = 0; i < 100 && (coming > 1 || drawn < before + 12); i += 1) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(drawn > before, 'it goes on animating');
  assert.equal(coming, 1);
});
