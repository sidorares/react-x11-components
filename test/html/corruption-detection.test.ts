import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CorruptionJudge,
  CorruptionSampler,
  corruptionOf,
  readCorruption,
} from '../../src/html/corruption-detection.js';
import type { MediaVideoFrame } from '../../src/html/media-devices.js';

/** A frame whose every sample says where it is, `off` brighter. */
function frame(off = 0, width = 64, height = 48): MediaVideoFrame {
  const plane = (w: number, h: number, base: number): Uint8Array =>
    Uint8Array.from({ length: w * h }, (_, i) =>
      Math.min(255, base + (i % w) + Math.floor(i / w) + off),
    );
  const cw = width / 2;
  const ch = height / 2;
  return {
    width,
    height,
    planes: [plane(width, height, 20), plane(cw, ch, 90), plane(cw, ch, 140)],
    strides: [width, cw, cw],
    timestamp: 0,
  };
}

test('a receiver compares the samples a sender took of a frame', () => {
  const sender = new CorruptionSampler();
  const judge = new CorruptionJudge();
  const kept = sender.keep(frame(), true)!;
  const first = readCorruption(sender.message(kept, true, 'vp8', 10))!;
  assert.equal(first.top, true);
  assert.equal(first.samples.length, 13);
  const at = judge.take(first)!;
  assert.equal(at, 0);
  assert.equal(corruptionOf(frame(), first, at), 0);
  const slight = corruptionOf(frame(12), first, at);
  assert.ok(slight > 0 && slight < 1, String(slight));
  assert.equal(corruptionOf(frame(80), first, at), 1);
  // not again within the second, but for a key frame
  assert.equal(sender.keep(frame(), false), null);
  assert.ok(sender.keep(frame(), true));

  // the low bits alone, after one message was lost
  sender.message(kept, false, 'vp8', 10);
  const third = readCorruption(sender.message(kept, false, 'vp8', 10))!;
  assert.equal(third.top, false);
  const index = judge.take(third)!;
  assert.equal(index, 26);
  assert.equal(corruptionOf(frame(), third, index), 0);
  // a key frame starts at the next whole 128
  const key = readCorruption(sender.message(kept, true, 'vp8', 10))!;
  assert.equal(judge.take(key), 128);
});

test('what starts in the middle has no place, and a bad length is no message', () => {
  const sender = new CorruptionSampler();
  const kept = sender.keep(frame(), true)!;
  const low = readCorruption(sender.message(kept, false, 'vp9', undefined))!;
  assert.equal(new CorruptionJudge().take(low), null);
  assert.equal(readCorruption(new Uint8Array(3)), null);
  assert.equal(readCorruption(new Uint8Array(17)), null);
  // one byte alone keeps the two in step and has nothing to compare
  const sync = readCorruption(Uint8Array.of(0x81))!;
  const judge = new CorruptionJudge();
  assert.equal(judge.take(sync), null);
  assert.equal(judge.take({ ...low, index: 5 }), 133);
});
