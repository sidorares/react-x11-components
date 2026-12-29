// `BounceTracking`: which sites only passed a window on to another, and what
// is let go of for them.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BounceTracking, CookieJar } from '../../src/html/index.js';

const A = 'https://a.test/page';
const B = 'https://go.bounce.test/r';
const C = 'https://c.test/';

/** A tracking whose clock is held, over a jar with a cookie of each site. */
function made() {
  const cookies = new CookieJar();
  for (const url of [A, B, C]) {
    cookies.store(url, ['id=1; Secure'], {
      http: true,
      sameSite: true,
      top: url,
    });
  }
  const at = { now: 1_000_000 };
  const cleared: string[] = [];
  const bounces = new BounceTracking({
    cookies,
    onClear: (domain) => void cleared.push(domain),
    now: () => at.now,
  });
  const domains = () => cookies.all().map((c) => c.domain);
  return { bounces, at, cleared, domains, window: {} };
}

test('a site a window only passed through is let go of, once its time to be used is over', () => {
  const { bounces, at, cleared, domains, window } = made();
  bounces.navigated(window, A, [], false);
  bounces.activated(window);
  bounces.navigated(window, B);
  at.now += 500;
  bounces.navigated(window, C);
  assert.deepEqual(bounces.run(true), [], 'its way is not over');
  at.now += 11_000;
  assert.deepEqual(bounces.run(), [], 'nor its hour');
  at.now += 3_600_000;
  assert.deepEqual(bounces.run(), ['bounce.test']);
  assert.deepEqual(cleared, ['bounce.test']);
  assert.deepEqual(domains(), ['a.test', 'c.test']);
  assert.deepEqual(bounces.run(true), []);
});

test('a window that closed is over at once, and a redirect of a response counts as one a page made', () => {
  const { bounces, window } = made();
  const other = {};
  bounces.navigated(window, A, [], false);
  const gone = bounces.navigated(window, C, [B]);
  bounces.navigated(other, A, [], false);
  gone();
  assert.deepEqual(bounces.run(true), ['bounce.test']);
});

test('a site that was used, or where the way began or ended, bounced nothing', () => {
  const used = made();
  used.bounces.navigated(used.window, A, [], false);
  used.bounces.navigated(used.window, B);
  used.bounces.activated(used.window);
  used.bounces.navigated(used.window, C)();
  assert.deepEqual(used.bounces.run(true), []);

  // used once, long before it passed another window on
  const before = made();
  before.bounces.navigated(before.window, B, [], false);
  before.bounces.activated(before.window);
  before.at.now += 44 * 24 * 3_600_000;
  before.bounces.navigated(before.window, A, [], false);
  before.bounces.navigated(before.window, C, [B])();
  // nobody used A, which passed it on
  assert.deepEqual(before.bounces.run(true), ['a.test']);

  const back = made();
  back.bounces.navigated(back.window, B, [], false);
  back.bounces.navigated(back.window, A);
  back.bounces.navigated(back.window, B)();
  // A passed it on, and B is where it set out from and ended
  assert.deepEqual(back.bounces.run(true), ['a.test']);
});

test('a page its reader stayed on is passed through by nobody', () => {
  const { bounces, at, window } = made();
  bounces.navigated(window, A, [], false);
  bounces.navigated(window, B);
  at.now += 15_000;
  bounces.navigated(window, C)();
  assert.deepEqual(bounces.run(true), []);
});

test('a document that goes once another is in its place closes no window', () => {
  const { bounces, window } = made();
  bounces.navigated(window, A, [], false);
  const gone = bounces.navigated(window, B);
  bounces.navigated(window, C);
  gone();
  assert.deepEqual(bounces.run(true), []);
});
