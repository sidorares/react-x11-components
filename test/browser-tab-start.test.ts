// The example browser's restored tabs, started the shown one first: a
// session of six tabs forked six page processes at once, and the tab shown
// asked for its page behind the ones nobody could see.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  START_MOST_MS,
  WAKE_GAP_MS,
  nextHeld,
  shown,
  started,
  wakeAfter,
  wakeNext,
} from '../examples/browser/tab-start.js';
import type { PageStart, Startable } from '../examples/browser/tab-start.js';

/** Tabs `a` to `f`, all held but `shownId`, as a session is restored. */
function restored(shownId: string): Startable[] {
  return shown(
    ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
      id,
      page: 'held' as PageStart,
    })),
    shownId,
  );
}

const pages = (tabs: readonly Startable[]) =>
  tabs.map((t) => `${t.id}:${t.page}`).join(' ');

/** The tab `id` past its first load. */
const finish = (tabs: Startable[], id: string) =>
  tabs.map((t) => (t.id === id ? started(t) : t));

test('only the tab shown starts as a session comes back', () => {
  const tabs = restored('d');
  assert.equal(pages(tabs), 'a:held b:held c:held d:starting e:held f:held');
  // the rest wait for it, as long as it takes, up to a point
  assert.equal(wakeAfter(tabs), START_MOST_MS);
});

test('the rest start one at a time, nearest the shown tab first', () => {
  let tabs = restored('d');
  const order: string[] = [];
  for (let n = 0; n < 5; n++) {
    const starting = tabs.find((t) => t.page === 'starting')!;
    tabs = finish(tabs, starting.id);
    // nothing starting: the next after a gap
    assert.equal(wakeAfter(tabs), WAKE_GAP_MS);
    tabs = wakeNext(tabs, 'd');
    const now = tabs.filter((t) => t.page === 'starting');
    assert.equal(now.length, 1, 'one at a time');
    order.push(now[0].id);
    assert.equal(wakeAfter(tabs), n < 4 ? START_MOST_MS : null);
  }
  assert.deepEqual(order, ['e', 'c', 'f', 'b', 'a']);
  tabs = finish(tabs, 'a');
  assert.equal(
    pages(tabs),
    'a:running b:running c:running d:running e:running f:running',
  );
  assert.equal(wakeAfter(tabs), null);
});

test('a tab that never loads holds the rest no longer than the most', () => {
  let tabs = restored('d');
  // `d` is still loading when the time is up: `e` starts beside it
  tabs = wakeNext(tabs, 'd');
  assert.equal(
    pages(tabs),
    'a:held b:held c:held d:starting e:starting f:held',
  );
  assert.equal(wakeAfter(tabs), START_MOST_MS);
});

test('a held tab shown starts at once, and the queue goes on from it', () => {
  let tabs = restored('d');
  tabs = shown(tabs, 'a');
  assert.equal(
    pages(tabs),
    'a:starting b:held c:held d:starting e:held f:held',
  );
  assert.equal(nextHeld(tabs, 'a'), 'b');
  // and one shown that has started is left as it is
  assert.equal(shown(tabs, 'd'), tabs);
});

test('the nearest held tab: the one after the shown tab before the one before it', () => {
  const tabs = restored('f');
  assert.equal(nextHeld(tabs, 'f'), 'e');
  assert.equal(nextHeld(restored('a'), 'a'), 'b');
  // a shown tab that is gone counts from the first
  assert.equal(nextHeld(tabs, 'gone'), 'a');
  assert.equal(nextHeld([], 'a'), null);
});

test('started moves a tab on only from its first load', () => {
  const held: Startable = { id: 'a', page: 'held' };
  const running: Startable = { id: 'a', page: 'running' };
  assert.equal(started(held), held);
  assert.equal(started(running), running);
  assert.deepEqual(started({ id: 'a', page: 'starting' }), running);
});
