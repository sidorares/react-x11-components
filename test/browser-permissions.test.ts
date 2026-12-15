// The example browser's permissions (`examples/browser/permissions.tsx`): where
// one stands before its user has said anything. A permission the browser does
// not ask about is refused there with no bar, so what the Emulation panel
// emulates reaches a page only where its permission is a question or granted.
import { test } from 'node:test';
import assert from 'node:assert';

import { QUESTIONS, unanswered } from '../examples/browser/permissions.js';

const SITE = 'https://example.com';

test('a page asking for its location is asked of its user', () => {
  assert.ok('geolocation' in QUESTIONS);
  assert.strictEqual(unanswered('geolocation', SITE), 'prompt');
});

test('the motion sensors are granted unasked, as Chrome has them', () => {
  for (const name of ['accelerometer', 'gyroscope', 'magnetometer']) {
    assert.strictEqual(unanswered(name, SITE), 'granted', name);
  }
});

test('an opaque origin is refused everything, and an unknown name too', () => {
  assert.strictEqual(unanswered('geolocation', 'null'), 'denied');
  assert.strictEqual(unanswered('accelerometer', 'null'), 'denied');
  assert.strictEqual(unanswered('midi', SITE), 'denied');
});
