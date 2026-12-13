// `<Html scripts>` and the screen: `navigator.wakeLock` (Screen Wake Lock)
// over the `wakeLock` seam, which keeps the screen on for as long as a
// document holds a sentinel, and the checks before it: the permission, the
// seam itself, a document hidden, a context that is not secure.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import {
  Html,
  preloadHtmlScripts,
  useHtmlHandle,
} from '../../src/html/index.js';
import type {
  HtmlPermissions,
  HtmlPermissionState,
  HtmlWakeLock,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/page.html';

/** A page's permissions, each as a test sets it. */
function permissions(
  held: Record<string, HtmlPermissionState> = {},
  answer: HtmlPermissionState = 'granted',
): HtmlPermissions & { asked: string[] } {
  const out = {
    asked: [] as string[],
    state: (name: string) => held[name] ?? 'prompt',
    request(name: string) {
      out.asked.push(name);
      held[name] = answer;
      return Promise.resolve(answer);
    },
    watch: () => () => {},
  };
  return out;
}

/** A screen kept on, and how often it was asked and let go. */
function screenLock(): HtmlWakeLock & { taken: number; given: number } {
  const lock = Object.assign(
    async () => {
      lock.taken += 1;
      return () => {
        lock.given += 1;
      };
    },
    { taken: 0, given: 0 },
  );
  return lock;
}

/** A page whose scripts run, and what they log. */
async function page(
  markup: string,
  options: {
    wakeLock?: HtmlWakeLock;
    permissions?: HtmlPermissions;
    hidden?: () => boolean;
    url?: string;
  } = {},
) {
  const logs: string[] = [];
  const watchers = new Set<() => void>();
  function Doc() {
    const own = useHtmlHandle();
    return h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: options.url ?? PAGE,
      ref: own.ref,
      'data-testname': 'doc',
      scripts: {
        ...(options.wakeLock && { wakeLock: options.wakeLock }),
        ...(options.permissions && { permissions: options.permissions }),
        ...(options.hidden && {
          visibility: {
            hidden: options.hidden,
            watch: (listener: () => void) => {
              watchers.add(listener);
              return () => watchers.delete(listener);
            },
          },
        }),
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    });
  }
  await renderX11(
    h(Doc),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) {
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
  };
  await settle();
  return {
    logs,
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix}`));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix}`.length).trim();
    },
    async press() {
      await act(async () => {
        fireEvent.mouseDown(node, {});
        fireEvent.mouseUp(node, {});
      });
      await settle();
    },
    /** Tells the page its visibility moved. */
    async moved() {
      await act(async () => {
        for (const listener of watchers) listener();
      });
      await settle();
    },
  };
}

/** What a request comes to, as one line. */
const REQUEST = `
  const outcome = (label) => navigator.wakeLock.request('screen').then(
    (s) => console.log(label, 'sentinel', s instanceof WakeLockSentinel, s.type, s.released),
    (e) => console.log(label, 'refused', e.name),
  );
`;

test('a sentinel keeps the screen on until the last one a document holds goes', async () => {
  const lock = screenLock();
  const shown = await page(
    `<script>
    (async () => {
      const a = await navigator.wakeLock.request('screen');
      const b = await navigator.wakeLock.request();
      console.log('held', a.type, b.type, a.released, a === b);
      a.onrelease = (e) =>
        console.log('released a', e.type, e.isTrusted, a.released);
      await a.release();
      console.log('after a', a.released, b.released);
      await a.release();
      await b.release();
      console.log('after b', b.released);
    })();
  </script>`,
    {
      wakeLock: lock,
      permissions: permissions({ 'screen-wake-lock': 'granted' }),
    },
  );
  assert.equal(await shown.until('held'), 'screen screen false false');
  assert.equal(await shown.until('released a'), 'release true true');
  assert.equal(await shown.until('after a'), 'true false');
  assert.equal(await shown.until('after b'), 'true');
  // asked once for two sentinels, and let go once
  assert.equal(lock.taken, 1);
  assert.equal(lock.given, 1);
});

test('the screen is kept on for no page that may not have it, beside one that may', async () => {
  // the control: granted, with a screen to keep on
  const lock = screenLock();
  const allowed = await page(
    `<script>${REQUEST} outcome('allowed');</script>`,
    {
      wakeLock: lock,
      permissions: permissions({ 'screen-wake-lock': 'granted' }),
    },
  );
  assert.equal(await allowed.until('allowed'), 'sentinel true screen false');
  assert.equal(lock.taken, 1);
  cleanup();

  // no seam: whatever the permission says, nothing keeps a screen on
  const bare = await page(`<script>${REQUEST} outcome('bare');</script>`, {
    permissions: permissions({ 'screen-wake-lock': 'granted' }),
  });
  assert.equal(await bare.until('bare'), 'refused NotAllowedError');
  cleanup();

  // a seam, and no host to ask: the host has decided, as it has for its
  // notifications
  const decided = screenLock();
  const noHost = await page(`<script>${REQUEST} outcome('no host');</script>`, {
    wakeLock: decided,
  });
  assert.equal(await noHost.until('no host'), 'sentinel true screen false');
  assert.equal(decided.taken, 1);
  cleanup();

  const unasked = screenLock();
  // denied by the host
  const denied = await page(`<script>${REQUEST} outcome('denied');</script>`, {
    wakeLock: unasked,
    permissions: permissions({ 'screen-wake-lock': 'denied' }),
  });
  assert.equal(await denied.until('denied'), 'refused NotAllowedError');
  cleanup();

  // not decided, and no press of the user's to ask on: never asked
  const host = permissions();
  const prompt = await page(`<script>${REQUEST} outcome('prompt');</script>`, {
    wakeLock: unasked,
    permissions: host,
  });
  assert.equal(await prompt.until('prompt'), 'refused NotAllowedError');
  assert.deepEqual(host.asked, []);
  cleanup();

  // a hidden page, granted all the same
  const hidden = await page(`<script>${REQUEST} outcome('hidden');</script>`, {
    wakeLock: unasked,
    permissions: permissions({ 'screen-wake-lock': 'granted' }),
    hidden: () => true,
  });
  assert.equal(await hidden.until('hidden'), 'refused NotAllowedError');
  cleanup();

  // a page made the interfaces itself: nothing to construct
  const made = await page(
    `<script>
    for (const Kind of [WakeLock, WakeLockSentinel]) {
      try { new Kind(); console.log('made', Kind.name); }
      catch (e) { console.log('made', Kind.name, e.name); }
    }
    const fake = Object.create(WakeLockSentinel.prototype);
    fake.release().then(() => console.log('fake released'),
      (e) => console.log('fake', e.name));
    WakeLock.prototype.request.call({}, 'screen').then(
      () => console.log('borrowed held'), (e) => console.log('borrowed', e.name));
  </script>`,
    {
      wakeLock: unasked,
      permissions: permissions({ 'screen-wake-lock': 'granted' }),
    },
  );
  assert.equal(await made.until('made WakeLock'), 'TypeError');
  assert.equal(await made.until('made WakeLockSentinel'), 'TypeError');
  assert.equal(await made.until('fake'), 'TypeError');
  assert.equal(await made.until('borrowed'), 'TypeError');

  assert.equal(unasked.taken, 0, 'the screen was kept on for a refused page');
});

test('a press asks the host for a permission no one decided', async () => {
  const lock = screenLock();
  const host = permissions({}, 'granted');
  const shown = await page(
    `<script>${REQUEST}
    document.documentElement.addEventListener('mousedown', () => outcome('pressed'));
  </script>`,
    { wakeLock: lock, permissions: host },
  );
  await shown.press();
  assert.equal(await shown.until('pressed'), 'sentinel true screen false');
  assert.deepEqual(host.asked, ['screen-wake-lock']);
  assert.equal(lock.taken, 1);
});

test('a page hidden lets its locks go before it hears so', async () => {
  const lock = screenLock();
  let hidden = false;
  const shown = await page(
    `<script>
    navigator.wakeLock.request('screen').then((s) => {
      console.log('held');
      s.onrelease = () => console.log('released', document.visibilityState);
      document.onvisibilitychange = () =>
        console.log('visibility', document.visibilityState, s.released);
    });
  </script>`,
    {
      wakeLock: lock,
      permissions: permissions({ 'screen-wake-lock': 'granted' }),
      hidden: () => hidden,
    },
  );
  await shown.until('held');
  hidden = true;
  await shown.moved();
  assert.equal(await shown.until('released'), 'hidden');
  assert.equal(await shown.until('visibility'), 'hidden true');
  assert.ok(
    shown.logs.indexOf('log: released hidden') <
      shown.logs.indexOf('log: visibility hidden true'),
  );
  assert.equal(lock.given, 1);
});

test('a page not in a secure context has no wake lock', async () => {
  const shown = await page(
    `<script>
    console.log('reach', 'wakeLock' in navigator, typeof WakeLock,
      typeof WakeLockSentinel);
  </script>`,
    {
      wakeLock: screenLock(),
      permissions: permissions({ 'screen-wake-lock': 'granted' }),
      url: 'http://example.test/page.html',
    },
  );
  assert.equal(await shown.until('reach'), 'false undefined undefined');
});
