// `<Html scripts>` and the screen: `navigator.wakeLock` (Screen Wake Lock)
// over the `wakeLock` seam, which keeps the screen on for as long as a
// document holds a sentinel, and the checks before it: the permission, the
// seam itself, a document hidden, a context that is not secure.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Document, Element } from 'domhandler';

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
import { DomHost } from '../../src/html/scripts/host.js';
import type { HostSeams } from '../../src/html/scripts/host.js';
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
  assert.equal(await hidden.until('hidden'), 'refused InvalidStateError');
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

// --- what a realm talked round reaches ---------------------------------------------
//
// A page can replace whatever the facade reads, so the host asks again on
// every `acquire`: these call its op straight, as a realm whose checks a page
// got past would, beside a control the host lets through.

/** A document's host at an address, its top elsewhere where a frame's. */
function hostOf(
  url: string,
  seams: Partial<HostSeams>,
  top: string | null = null,
): DomHost {
  return new DomHost(
    new Document([]),
    {
      handle: {},
      log() {},
      fetch: async () => {
        throw new Error('no network');
      },
      ...seams,
    } as unknown as HostSeams,
    url,
    undefined,
    top,
  );
}

/** A frame of the top's document showing the host's, its `allow` as given. */
function framed(host: DomHost, allow: string | null): void {
  // a frame of the page, whose `src` is where the frame's document is from:
  // `allow` with no allowlist is `'src'`
  const frame = new Element(
    'iframe',
    allow === null ? { src: host.url } : { src: host.url, allow },
  );
  const top = new DomHost(
    new Document([frame]),
    { handle: {}, log() {} } as unknown as HostSeams,
    PAGE,
    host.shared,
  );
  frame.parent = top.document;
  host.shared.frames.set(frame, host.document);
  host.shared.frameOf.set(host.document, frame);
}

test('the host keeps the screen on for no realm talked round, beside one it lets through', async () => {
  const granted = () => permissions({ 'screen-wake-lock': 'granted' });
  const shown = { hidden: () => false, watch: () => () => {} };

  // the control: a secure page, shown, granted
  const kept = screenLock();
  const control = hostOf(PAGE, {
    wakeLock: kept,
    permissions: granted(),
    visibility: shown,
  });
  assert.equal(control.bridge('wakeLock', 'acquire', 1), true);
  // and a frame of another origin whose `allow` names the feature
  const allowed = hostOf(
    'https://other.test/frame.html',
    { wakeLock: kept, permissions: granted(), visibility: shown },
    PAGE,
  );
  framed(allowed, 'screen-wake-lock');
  assert.equal(allowed.bridge('wakeLock', 'acquire', 1), true);

  const refused = screenLock();
  const seams = {
    wakeLock: refused,
    permissions: granted(),
    visibility: shown,
  };
  // a page that is not a secure context
  const insecure = hostOf('http://example.test/page.html', seams);
  assert.equal(insecure.bridge('wakeLock', 'acquire', 1), false);
  // a hidden page
  const hidden = hostOf(PAGE, {
    ...seams,
    visibility: { hidden: () => true, watch: () => () => {} },
  });
  assert.equal(hidden.bridge('wakeLock', 'acquire', 1), false);
  // a frame of another origin the policy does not reach
  const outside = hostOf('https://other.test/frame.html', seams, PAGE);
  framed(outside, null);
  assert.equal(outside.bridge('wakeLock', 'acquire', 1), false);
  // a frame taken out of its document: not fully active
  const gone = hostOf(PAGE, seams, PAGE);
  const frame = new Element('iframe', {});
  gone.shared.frames.set(frame, gone.document);
  gone.shared.frameOf.set(gone.document, frame);
  assert.equal(gone.bridge('wakeLock', 'acquire', 1), false);
  // a permission not granted, or not decided
  const denied = hostOf(PAGE, {
    ...seams,
    permissions: permissions({ 'screen-wake-lock': 'denied' }),
  });
  assert.equal(denied.bridge('wakeLock', 'acquire', 1), false);
  const undecided = hostOf(PAGE, { ...seams, permissions: permissions() });
  assert.equal(undecided.bridge('wakeLock', 'acquire', 1), false);
  // a worker's
  const worker = hostOf(PAGE, seams);
  worker.workerScope = {} as DomHost['workerScope'];
  assert.equal(worker.bridge('wakeLock', 'acquire', 1), false);

  // what is asked of the seam is asked a microtask on
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(kept.taken, 2);
  assert.equal(refused.taken, 0, 'the screen was kept on past the host');
  worker.workerScope = null;
  for (const host of [control, allowed, insecure, hidden, outside, gone]) {
    host.dispose();
  }
  for (const host of [denied, undecided, worker]) host.dispose();
});

test('the host lets the screen go as the page is hidden, whatever its realm does', async () => {
  const lock = screenLock();
  let hidden = false;
  const heard = new Set<() => void>();
  const host = hostOf(PAGE, {
    wakeLock: lock,
    permissions: permissions({ 'screen-wake-lock': 'granted' }),
    visibility: {
      hidden: () => hidden,
      watch: (listener: () => void) => {
        heard.add(listener);
        return () => heard.delete(listener);
      },
    },
  });
  assert.equal(host.bridge('wakeLock', 'acquire', 1), true);
  assert.equal(host.bridge('wakeLock', 'acquire', 1), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lock.taken, 1);
  // the realm never releases either: the host does, as the page is hidden
  hidden = true;
  for (const listener of [...heard]) listener();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lock.given, 1);
  assert.equal(heard.size, 0, 'nothing left watching');
  // and a hidden page takes none again
  assert.equal(host.bridge('wakeLock', 'acquire', 1), false);
  // a page that goes into the cache lets its screen go too
  hidden = false;
  assert.equal(host.bridge('wakeLock', 'acquire', 1), true);
  await new Promise((r) => setTimeout(r, 0));
  host.contextCleanup();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lock.taken, 2);
  assert.equal(lock.given, 2);
  host.dispose();
});

test('a page not shown, or a document no longer active, is refused with an InvalidStateError', async () => {
  // Screen Wake Lock 1, 5.1.1 (WPT's wakelock-document-hidden and
  // wakelock-onrelease of November 2026): it was a NotAllowedError
  const shown = await page(
    `<script>
    const gone = document.createElement('iframe');
    document.documentElement.append(gone);
    const lock = gone.contentWindow.navigator.wakeLock;
    gone.remove();
    Promise.all([navigator.wakeLock.request('screen'), lock.request('screen')]
      .map((p) => p.then(() => 'held', (e) => e.name)))
      .then((r) => console.log('refused', r.join(' ')));
  </script>`,
    {
      wakeLock: screenLock(),
      permissions: permissions({ 'screen-wake-lock': 'granted' }),
      hidden: () => true,
    },
  );
  assert.equal(
    await shown.until('refused'),
    'InvalidStateError InvalidStateError',
  );
});
