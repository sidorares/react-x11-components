// A session's back-forward cache (`HtmlSessionOptions.backForwardCache`,
// `src/html/scripts/session.ts`): a document left is kept, frozen, and a step
// back or forward to it shows it again as it was — its scripts' state, its
// DOM — told `pageshow` with `persisted` true, where without the cache it
// would unload and load again. These run a tab as a host that keeps one
// does: an `<Html>` a document, the documents the session keeps mounted and
// hidden, and the one the current entry is of shown.
import { afterEach, test as nodeTest } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  Html,
  HtmlSessionHistory,
  useHtmlHandle,
} from '../../src/html/index.js';
import { preloadHtmlScripts, useScripts } from '../../src/html/scripts/hook.js';
import { FrameHolder, embeddedMounts } from '../../src/html/scripts/frames.js';
import type { FrameContext } from '../../src/html/scripts/frames.js';
import type { ScriptRunner } from '../../src/html/scripts/runner.js';
import type { ScriptsOptions } from '../../src/html/scripts/runner.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { HtmlWebTransport } from '../../src/html/transport.js';
import type { HtmlWebSocket } from '../../src/html/socket.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import { HtmlServiceWorkers } from '../../src/html/service-workers.js';
import { FakeTransport } from '../fake-transport.js';
import { FakeSockets } from '../fake-socket.js';
import { FONTS, h } from './harness.js';

/** The wait a test is in (`whenever`). A test's timeout ends it in the middle
 *  of an `act`, and the next test's `act` begun over that one leaves React's
 *  act scope open for good: nothing rendered after it commits, and every test
 *  left fails of that. So a test's end waits for its wait, which ends with it. */
let waiting: Promise<void> = Promise.resolve();

afterEach(async () => {
  await waiting.catch(() => {});
  await cleanup();
});

await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const SITE = 'https://example.test/';

interface Tab {
  session: HtmlSessionHistory;
  /** What the pages wrote to their consoles, in order. */
  logs: string[];
  /** The `<Html>`s mounted now, by the address each shows. */
  mounted(): string[];
  /** Run a script in the document shown, as a task of its own. */
  run(code: string): void;
  runner(): ScriptRunner | null;
  /** The runner of the document mounted at an address, shown or kept. */
  runnerAt(url: string): ScriptRunner | null;
}

interface Doc {
  n: number;
  url: string;
  /** Its number in the session, where that is known. */
  number?: number;
}

/**
 * A tab with a back-forward cache of `cache` documents: each document an
 * `<Html>` of its own, loaded from `pages` by its file; the next whenever a
 * page navigates, the same address again for a reload — under the current
 * entry's number — and the entry `session.go` answers for a step to a
 * document the session does not keep. A document the session keeps stays
 * mounted, `display: none`; one it lets go is unmounted.
 */
async function tab(
  pages: Record<string, string>,
  first: string,
  cache: number,
  webTransport?: HtmlWebTransport,
  webSocket?: HtmlWebSocket,
  fetch: (request: FetchRequest) => Promise<FetchResponse> = async () => {
    throw new Error('no network');
  },
  /** What else a document's scripts are handed, by its address. */
  more: (url: string) => Partial<ScriptsOptions> = () => ({}),
): Promise<Tab> {
  const session = new HtmlSessionHistory(undefined, {
    backForwardCache: cache,
  });
  const out = { session, logs: [] } as unknown as Tab;
  const runners = new Map<number, () => ScriptRunner | null>();
  let shownNow = 0;
  let load: (url: string, number?: number) => void = () => {};

  function Page(props: { doc: Doc; visible: boolean }) {
    const { doc } = props;
    const handle = useHtmlHandle();
    const seams: ScriptsOptions = {
      userAgent: 'test',
      language: 'en-US',
      viewport: () => ({
        width: 400,
        height: 300,
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        dpr: 1,
        left: 0,
        top: 0,
      }),
      scrollTo: () => {},
      navigate: (url, how) => {
        if (how !== 'tab') load(url);
      },
      reload: () => {
        const entry = session.current;
        load(entry?.url ?? doc.url, entry?.document);
      },
      go: (delta) => {
        const to = session.go(delta);
        if (to) load(to.url, to.document);
      },
      log: (_level, text) => void out.logs.push(text),
      title: () => {},
      fetch: (request) => fetch(request),
      load: async () => null,
      onTimeout: () => {},
      drawsFrames: true,
      session,
      ...(webTransport && { webTransport }),
      ...(webSocket && { webSocket }),
      ...more(doc.url),
    };
    const scripts = useScripts(true, handle, doc.url, seams);
    runners.set(doc.n, () => scripts.runner?.() ?? null);
    useEffect(() => () => void runners.delete(doc.n), []);
    const file = new URL(doc.url).pathname.slice(1);
    const frames = (): FrameContext | null => {
      const parent = scripts.runner?.();
      return parent
        ? { parent, seams, look: { onResource: () => null } }
        : null;
    };
    const holder = frames();
    return h(
      Fragment,
      null,
      h(Html, {
        source: `${pages[file] ?? '<p>missing</p>'}<!--${doc.n}-->`,
        partial: false,
        ref: handle.ref,
        baseUrl: doc.url,
        style: props.visible ? { flexGrow: 1 } : { display: 'none' },
        ...scripts,
        renderEmbedded: embeddedMounts(frames),
      }),
      holder ? h(FrameHolder, { context: holder }) : null,
    );
  }

  function Shown() {
    const [win, setWin] = useState<{ docs: Doc[]; shown: number }>({
      docs: [{ n: 0, url: first }],
      shown: 0,
    });
    const { docs, shown } = win;
    shownNow = shown;
    const mounted = useRef(new Set<number>());
    useLayoutEffect(() => {
      mounted.current = new Set(docs.map((d) => d.n));
    });
    const seq = useRef(0);
    load = (url, number) => {
      const n = ++seq.current;
      setWin((w) => ({ docs: [...w.docs, { n, url, number }], shown: n }));
    };
    const now = useRef(docs);
    now.current = docs;
    out.mounted = () => now.current.map((d) => d.url);
    // as the runner's `Tab` follows its session
    useEffect(() => {
      // the first document came in before this listened
      setWin((w) => follow(w, session, mounted.current));
      return session.onChange(() =>
        setWin((w) => follow(w, session, mounted.current)),
      );
    }, []);
    return h(
      'box',
      { style: { width: 400, height: 300, flexDirection: 'column' } },
      ...docs.map((doc) =>
        h(Page, { key: doc.n, doc, visible: doc.n === shown }),
      ),
    );
  }

  out.runner = () => runners.get(shownNow)?.() ?? null;
  out.runnerAt = (url) => {
    for (const get of runners.values()) {
      const runner = get();
      if (runner?.host.url === url) return runner;
    }
    return null;
  };
  out.run = (code) => out.runner()?.engine.exec(code, 'test', 0);
  await renderX11(
    h(Shown),
    FONTS ? { width: 440, height: 400, fonts: FONTS } : { backend: 'mock' },
  );
  await settle();
  return out;
}

/**
 * What a tab shows once its session changed, as the runner's `follow`
 * has it: the document shown came
 * into the session under a number of its own, once its `<Html>` is in (as
 * its scripts start); a step to a document the session keeps shows that
 * one again; and a document neither shown, current nor kept goes. One on
 * its way in stays shown, and the one it will take the place of stays
 * mounted until it is in, so that it is told where it goes — and kept,
 * where it may be — as it goes.
 */
function follow(
  win: { docs: Doc[]; shown: number },
  session: HtmlSessionHistory,
  mounted: ReadonlySet<number>,
): { docs: Doc[]; shown: number } {
  const entry = session.current;
  if (!entry) return win;
  let docs = win.docs;
  const arriving = (d: Doc) => !mounted.has(d.n) || d.number === undefined;
  // the current entry's document, where none has its number, is the one
  // in last that has none
  if (!docs.some((d) => d.number === entry.document)) {
    const fresh = [...docs]
      .reverse()
      .find((d) => d.number === undefined && mounted.has(d.n));
    if (fresh) {
      docs = docs.map((d) =>
        d === fresh ? { ...d, number: entry.document } : d,
      );
    }
  }
  const newest = (number: number | undefined) =>
    [...docs].reverse().find((d) => d.number === number && mounted.has(d.n))?.n;
  const shownDoc = docs.find((d) => d.n === win.shown);
  const showing =
    shownDoc && arriving(shownDoc)
      ? win.shown
      : (newest(entry.document) ?? win.shown);
  const kept = new Set(session.kept);
  docs = docs.filter(
    (d) =>
      d.n === showing ||
      arriving(d) ||
      ((d.number === entry.document || kept.has(d.number!)) &&
        d.n === newest(d.number)),
  );
  const same =
    docs.length === win.docs.length && docs.every((d, i) => d === win.docs[i]);
  return same && showing === win.shown
    ? win
    : { docs: same ? win.docs : docs, shown: showing };
}

/** Let the pages' turns run: timers at no delay, frames, and the render
 *  after. */
async function settle(ms = 40) {
  for (let i = 0; i < 4; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, ms / 4)));
  }
}

/** Wait until a line has been logged `times` times, and every line logged
 *  by then. */
async function until(
  doc: Tab,
  line: string,
  times = 1,
  ms = 3000,
): Promise<string[]> {
  const count = () => doc.logs.filter((l) => l === line).length;
  const end = Date.now() + ms;
  while (count() < times && Date.now() < end) await settle(20);
  assert.ok(
    count() >= times,
    `no "${line}" ${times}× in:\n${doc.logs.join('\n')}`,
  );
  return doc.logs;
}

/** Wait for what a worker's thread comes to, a count or what it asked of a
 *  seam. The thread has the whole engine to load, however long the machine
 *  takes over that, so this waits for what it does and not for a time; the
 *  test's `timeout` is what ends it if it never comes. It ends with the test
 *  (`t.signal`): a loop that outlived its test held the file's process open
 *  for good, so a regression here hung the run where it should fail it. */
function whenever(t: TestContext, done: () => boolean): Promise<void> {
  waiting = (async () => {
    while (!done()) {
      t.signal.throwIfAborted();
      await settle(20);
    }
  })();
  return waiting;
}

/**
 * A network with `files` on it, each answered at once but the one `held`,
 * which is answered once the test says: a worker asking for it stops there,
 * its thread waiting on the seam, not yet running a script `held` is, or in
 * the `importScripts` of one that is.
 */
function network(files: Record<string, string>, held: string) {
  let heard = false;
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const fetch = async (request: FetchRequest): Promise<FetchResponse> => {
    const file = new URL(request.url).pathname.slice(1);
    if (file === held) {
      heard = true;
      await answered;
    }
    return {
      url: request.url,
      status: 200,
      statusText: 'OK',
      redirected: false,
      // a worker's script is one only where its response says so (HTML
      // 8.1.5.1, "fetch a classic worker script")
      headers: [
        [
          'content-type',
          file.endsWith('.js') ? 'text/javascript' : 'text/html',
        ],
      ],
      body: files[file] ?? '',
    };
  };
  return { fetch, asked: () => heard, answer };
}

/** How many of the workers of the document at an address have stopped. */
const stopped = (doc: Tab, url: string): number | undefined =>
  doc.runnerAt(url)?.host.workers?.stopped;

/** A worker that connects, and tells its page; and the page that hears it. */
const CONNECTS = 'var ws = new WebSocket("wss://ws.test/w");';
const SAYS_CONNECTED = 'ws.onopen = function () { postMessage("connected"); };';
const HEARS =
  'var w = new Worker("w.js"); w.onmessage = function (e) { say("worker " + e.data); };';

/** A page that says what becomes of it: its loads, its page lifecycle, its
 *  visibility and its unload, each line starting with its name. */
function page(name: string, extra = ''): string {
  return (
    '<script>' +
    `var say = function (s) { console.log("${name} " + s); };` +
    'window.mark = (window.mark || 0) + 1;' +
    'say("loaded");' +
    'addEventListener("pageshow", function (e) { say("pageshow " + e.persisted + " " + window.mark); });' +
    'addEventListener("pagehide", function (e) { say("pagehide " + e.persisted); });' +
    'document.addEventListener("visibilitychange", function () { say("visibility " + document.visibilityState); });' +
    extra +
    '</script>'
  );
}

test('what a document deferred with fetchLater is sent as it is kept, and once', async () => {
  const sent: string[] = [];
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'fetchLater("/left"); fetchLater("/long", { activateAfter: 1e7 });' +
          'addEventListener("pagehide", function () { fetchLater("/hiding"); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
    undefined,
    undefined,
    async (request) => {
      sent.push(new URL(request.url).pathname);
      throw new Error('no network');
    },
  );
  await until(doc, 'a pageshow false 1');
  assert.deepEqual(sent, []);
  doc.run('window.mark = 41; location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.deepEqual(sent, ['/left', '/long', '/hiding']);
  doc.run('history.back();');
  await until(doc, 'a pageshow true 41');
  assert.equal(sent.length, 3);
});

test('a document left is kept, and a step back shows it again as it was, told pageshow with persisted true, and never unloads, though it listens for it', async () => {
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'addEventListener("unload", function () { say("unload"); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  doc.run('window.mark = 41; location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  // the first document went into the cache, hidden and kept mounted
  assert.deepEqual(doc.session.kept, [doc.session.entries[0].document]);
  assert.deepEqual(doc.mounted(), [`${SITE}a.html`, `${SITE}b.html`]);
  doc.run('history.back();');
  const logs = await until(doc, 'a pageshow true 41');
  assert.deepEqual(
    logs.filter((l) => l.startsWith('a ')),
    [
      'a loaded',
      'a pageshow false 1',
      'a pagehide true',
      'a visibility hidden',
      'a visibility visible',
      'a pageshow true 41',
    ],
  );
  // the one it left is kept in its turn, and nothing unloaded
  assert.equal(doc.session.index, 0);
  assert.deepEqual(doc.session.kept, [doc.session.entries[1].document]);
  assert.ok(logs.includes('b pagehide true'), logs.join('\n'));
  // and forward again by the host's own step
  assert.equal(doc.session.go(1), null);
  await until(doc, 'b pageshow true 1');
  assert.equal(logs.filter((l) => l.endsWith(' loaded')).length, 2);
});

test('a kept document keeps its focus: no blur as it goes, no focus as it is shown, and its activeElement is what it was', async () => {
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'addEventListener("load", function () {' +
          '  var i = document.createElement("input"); i.id = "t";' +
          '  i.onfocus = function () { say("input focus"); };' +
          '  i.onblur = function () { say("input blur"); };' +
          '  document.body.appendChild(i); i.focus();' +
          '});' +
          'addEventListener("pagehide", function () { say("active " + document.activeElement.id); });' +
          'addEventListener("pageshow", function (e) { if (e.persisted) setTimeout(function () { say("shown active " + document.activeElement.id); }, 50); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a input focus');
  await settle(60);
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
  await until(doc, 'a shown active t');
  const said = doc.logs.filter((l) => /^a (input|active)/.test(l));
  assert.deepEqual(said, ['a input focus', 'a active t'], doc.logs.join('\n'));
});

test('what a session keeps goes as its window leaves its group, since a slot in that group is nothing to come back to', async () => {
  for (const [policy, kept] of [
    ['unsafe-none', 1],
    ['same-origin', 0],
  ] as [string, number][]) {
    const doc = await tab(
      { 'a.html': page('a'), 'b.html': page('b') },
      `${SITE}a.html`,
      3,
      undefined,
      undefined,
      undefined,
      (url) => ({
        popups: { unblocked: true, open: () => true },
        headers: url.endsWith('b.html')
          ? [['cross-origin-opener-policy', policy]]
          : [],
      }),
    );
    await until(doc, 'a pageshow false 1');
    // a slot, and no window left in its group to keep it from the cache
    doc.run('window.open("about:blank").close();');
    await settle();
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    await settle();
    assert.equal(doc.session.kept.length, kept, policy);
    assert.equal(doc.mounted().length, kept + 1, policy);
    await cleanup();
  }
});

test('a document kept from before its window opened another goes, and one loaded again at its entry finds that window by its name', async () => {
  // WPT's rel-opener-prevents-browsing-context-group-change
  const doc = await tab(
    { 'a.html': page('a'), 'b.html': page('b') },
    `${SITE}a.html`,
    3,
    undefined,
    undefined,
    undefined,
    () => ({ popups: { unblocked: true, open: () => true } }),
  );
  await until(doc, 'a pageshow false 1');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.equal(doc.session.kept.length, 1);
  doc.run('window.open("", "side").mark = "found";');
  assert.equal(doc.session.kept.length, 0);
  doc.logs.length = 0;
  doc.run('history.back();');
  await until(doc, 'a pageshow false 1');
  doc.run('console.log("side " + window.open("", "side").mark);');
  await until(doc, 'side found');
});

test('what a kept document plays is paused, in its tree and out of it, and told so as it is shown again', async () => {
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'window.inTree = document.createElement("audio");' +
          'document.documentElement.appendChild(inTree);' +
          'window.outOfTree = new Audio();' +
          'inTree.play(); outOfTree.play();' +
          'addEventListener("pageshow", function (e) {' +
          '  say("playing " + !inTree.paused + " " + !outOfTree.paused); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a playing true true');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
  await until(doc, 'a playing false false');
});

test('a kept document runs nothing: its timers stop where they are, and an interval goes on from where it was once it is shown', async () => {
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'window.ticks = 0; setInterval(function () { window.ticks += 1; }, 5);' +
          'addEventListener("pagehide", function () { say("ticks " + window.ticks); });' +
          'addEventListener("pageshow", function (e) {' +
          '  if (!e.persisted) return;' +
          '  say("ticks " + window.ticks);' +
          '  setTimeout(function () { say("ticks " + window.ticks); }, 30);' +
          '});',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  await settle(60);
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  // kept for some forty of its intervals, none of which comes due
  await settle(200);
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
  const end = Date.now() + 3000;
  const ticks = () =>
    doc.logs
      .filter((l) => l.startsWith('a ticks '))
      .map((l) => Number(l.slice(8)))
      .slice(0, 3);
  while (ticks().length < 3 && Date.now() < end) await settle(20);
  const [left, shown, after] = ticks();
  // none ran while it was kept, and none was owed for the time it was: the
  // interval went on ticking once it was shown
  assert.ok(left > 0, doc.logs.join('\n'));
  assert.equal(shown, left, doc.logs.join('\n'));
  assert.ok(after > left && after < left + 20, doc.logs.join('\n'));
});

test('a timeout a kept document armed waits what it had left once it is shown, and not what it had when it was armed', async () => {
  // what it had left is what the page's own clock says: a loaded machine
  // spends some of it before the document is kept, which no fixed wait
  // after it is shown can allow for
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'window.leave = function () {' +
          '  window.t = { armed: performance.now() };' +
          '  setTimeout(function () { t.fired = performance.now(); say("fired"); }, 400);' +
          '  location.href = "b.html";' +
          '};' +
          'addEventListener("pagehide", function () { if (window.t) t.hidden = performance.now(); });' +
          'addEventListener("pageshow", function (e) { if (e.persisted) t.shown = performance.now(); });' +
          'window.times = function () {' +
          '  say("times " + [t.armed, t.hidden, t.shown, t.fired].map(Math.round).join(" "));' +
          '};',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  doc.run('leave();');
  await until(doc, 'b pageshow false 1');
  // kept for longer than the timeout
  await settle(600);
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
  await until(doc, 'a fired');
  doc.run('times();');
  const logs = await until(doc, 'a pageshow true 1');
  const line = logs.find((l) => l.startsWith('a times '));
  assert.ok(line, logs.join('\n'));
  const [armed, hidden, shown, fired] = line.split(' ').slice(2).map(Number);
  const before = hidden - armed;
  if (fired < hidden) {
    // it ran out while the document was still shown, as it may where
    // leaving took longer than it had
    assert.ok(before >= 400 - 25, line);
  } else {
    // it waited nothing while kept, and what it had left once shown
    assert.ok(fired > shown, line);
    assert.ok(fired - shown >= 400 - before - 25, line);
  }
});

test('a document with a WebTransport session open is kept, the session ended as it goes, and hears that it failed once it is shown again', async () => {
  const transport = new FakeTransport((server) => server.accept());
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'window.wt = new WebTransport("https://wt.test/");' +
          'wt.ready.then(function () { say("connected"); });' +
          'wt.closed.then(function () { say("closed"); }, function (e) { say("failed " + e.name + " " + e.source); });' +
          'addEventListener("unload", function () { say("unload"); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
    transport,
  );
  await until(doc, 'a connected');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.ok(doc.logs.includes('a pagehide true'), doc.logs.join('\n'));
  assert.ok(!doc.logs.includes('a unload'), doc.logs.join('\n'));
  assert.deepEqual(doc.session.kept, [doc.session.entries[0].document]);
  // its server sees it go now, and the page, stopped, hears nothing of it
  assert.deepEqual(transport.servers[0].closedWith, {
    closeCode: 0,
    reason: '',
  });
  await settle();
  assert.ok(
    !doc.logs.some((l) => l.startsWith('a failed')),
    doc.logs.join('\n'),
  );
  doc.run('history.back();');
  const logs = await until(doc, 'a failed WebTransportError session');
  assert.ok(
    logs.indexOf('a pageshow true 1') <
      logs.indexOf('a failed WebTransportError session'),
    logs.join('\n'),
  );
  assert.equal(logs.filter((l) => l === 'a loaded').length, 1);
  assert.equal(transport.servers.length, 1);
});

test('a document that closes its WebSocket in pagehide is kept, and hears of the close once it is shown again', async () => {
  // WPT's back-forward-cache-with-open-websocket-connection-and-close-it-in-pagehide:
  // it was asked whether it had a socket open before its `pagehide`
  const sockets = new FakeSockets((c) => {
    setTimeout(() => c.open(), 0);
  });
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'var ws = new WebSocket("wss://ws.test/");' +
          'ws.onopen = function () { say("connected"); };' +
          'ws.onclose = function (e) { say("closed " + e.code); };' +
          'addEventListener("pagehide", function () { ws.close(); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
    undefined,
    sockets,
  );
  await until(doc, 'a connected');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.equal(doc.session.kept.length, 1, doc.logs.join('\n'));
  await settle(30);
  assert.ok(!doc.logs.some((l) => l.startsWith('a closed')));
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
  await until(doc, 'a closed 1005');
});

test('a session still opening as its document is kept is ended, its ready rejected once it is shown again', async () => {
  // a server that never answers
  const transport = new FakeTransport(() => {});
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'window.wt = new WebTransport("https://wt.test/");' +
          'wt.ready.then(null, function (e) { say("not ready " + e.source); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
    transport,
  );
  await until(doc, 'a pageshow false 1');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.ok(doc.logs.includes('a pagehide true'), doc.logs.join('\n'));
  assert.deepEqual(transport.servers[0].closedWith, {
    closeCode: 0,
    reason: '',
  });
  doc.run('history.back();');
  await until(doc, 'a not ready session');
});

test('a session the page closes as it is hidden closes as it asked, since the steps that end one come after pagehide', async () => {
  const transport = new FakeTransport((server) => server.accept());
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'window.wt = new WebTransport("https://wt.test/");' +
          'wt.ready.then(function () { say("connected"); });' +
          'wt.closed.then(function (i) { say("closed " + i.closeCode + " " + i.reason); });' +
          'addEventListener("pagehide", function () { wt.close({ closeCode: 7, reason: "bye" }); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
    transport,
  );
  await until(doc, 'a connected');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.deepEqual(transport.servers[0].closedWith, {
    closeCode: 7,
    reason: 'bye',
  });
  assert.equal(doc.session.kept.length, 1);
  await until(doc, 'a closed 7 bye');
});

test("a frame's session ends with the page the frame is in, which is kept", async () => {
  const transport = new FakeTransport((server) => server.accept());
  const net = network(
    {
      'f.html':
        '<script>window.wt = new WebTransport("https://wt.test/");</script>',
    },
    '',
  );
  const doc = await tab(
    {
      'a.html': page('a') + '<iframe src="f.html"></iframe>',
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
    transport,
    undefined,
    net.fetch,
  );
  await until(doc, 'a pageshow false 1');
  const end = Date.now() + 3000;
  while (!transport.servers.length && Date.now() < end) await settle(20);
  assert.equal(transport.servers.length, 1);
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.ok(doc.logs.includes('a pagehide true'), doc.logs.join('\n'));
  assert.equal(doc.session.kept.length, 1);
  assert.deepEqual(transport.servers[0].closedWith, {
    closeCode: 0,
    reason: '',
  });
});

test("a frame's document in a realm of its own is hidden and shown with the page it is in: pagehide frames first, pageshow the page first", async () => {
  const net = network({ 'f.html': page('f') }, '');
  const doc = await tab(
    {
      'a.html': page('a') + '<iframe src="f.html"></iframe>',
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
    undefined,
    undefined,
    net.fetch,
  );
  // a frame's realm says what it logs under its address
  const f = `[frame ${SITE}f.html] f`;
  await until(doc, `${f} pageshow false 1`);
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  doc.run('history.back();');
  await until(doc, `${f} pageshow true 1`);
  const order = doc.logs
    .map((l) => l.replace(`[frame ${SITE}f.html] `, ''))
    .filter((l) => /^[af] page(hide|show) true/.test(l));
  assert.deepEqual(
    order,
    [
      'f pagehide true',
      'a pagehide true',
      'a pageshow true 1',
      'f pageshow true 1',
    ],
    doc.logs.join('\n'),
  );
});

test(
  'a document with a WebSocket open past its pagehide, or a worker of its with one, is not kept; once the socket is closed it is',
  { timeout: 120_000 },
  async (t) => {
    let workerAsked = false;
    const sockets = new FakeSockets((c) => {
      if (c.request.url === 'wss://ws.test/w') workerAsked = true;
      setTimeout(() => c.open(), 0);
    });
    const ws =
      'window.ws = new WebSocket("wss://ws.test/");' +
      'ws.onopen = function () { say("connected"); };' +
      'ws.onclose = function (e) { say("closed " + e.code); };';
    const worker =
      'var ws = new WebSocket("wss://ws.test/w"); ws.onopen = function () { postMessage("connected"); };';
    const doc = await tab(
      {
        'a.html': page(
          'a',
          ws + 'addEventListener("unload", function () { say("unload"); });',
        ),
        'b.html': page('b', ws),
        'c.html': page(
          'c',
          `var w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" })));` +
            'w.onmessage = function (e) { say("worker " + e.data); };',
        ),
      },
      `${SITE}a.html`,
      3,
      undefined,
      sockets,
    );
    await until(doc, 'a connected');
    doc.run('location.href = "b.html";');
    await until(doc, 'b connected');
    // a socket open keeps it out: its `pagehide` may have closed it, and as
    // it did not, the document goes and the socket with it, going away. Told
    // it was salvageable, it hears no `unload` (HTML 7.4.2.4)
    assert.ok(doc.logs.includes('a pagehide true'), doc.logs.join('\n'));
    assert.ok(!doc.logs.includes('a unload'), doc.logs.join('\n'));
    assert.deepEqual(doc.session.kept, []);
    assert.deepEqual(sockets.connections[0].closes, [[1001, '']]);
    // closed, it is kept
    doc.run('ws.close();');
    await until(doc, 'b closed 1005');
    doc.run('location.href = "c.html";');
    await until(doc, 'c pageshow false 1');
    // a worker's thread has the whole engine to load before its script runs,
    // however long the machine takes over that, so this waits for what the
    // worker asks of the seam and not for a time; the test's `timeout` is
    // only what ends it if the worker never asks
    await whenever(t, () => workerAsked);
    await until(doc, 'c worker connected');
    assert.ok(doc.logs.includes('b pagehide true'), doc.logs.join('\n'));
    // a worker's socket keeps its page out as one of its own does
    doc.run('history.back();');
    await until(doc, 'b pageshow true 1');
    assert.ok(doc.logs.includes('c pagehide false'), doc.logs.join('\n'));
  },
);

test(
  'a worker whose thread is still starting as its document is kept runs nothing until it is shown again, and the document stays kept',
  { timeout: 120_000 },
  async (t) => {
    const sockets = new FakeSockets((c) => setTimeout(() => c.open(), 0));
    const net = network({ 'w.js': CONNECTS + SAYS_CONNECTED }, 'w.js');
    const doc = await tab(
      { 'a.html': page('a', HEARS), 'b.html': page('b') },
      `${SITE}a.html`,
      3,
      undefined,
      sockets,
      net.fetch,
    );
    await until(doc, 'a pageshow false 1');
    // its thread is up as far as its script, and the page leaves
    await whenever(t, net.asked);
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    assert.equal(doc.session.kept.length, 1);
    net.answer();
    await whenever(
      t,
      () =>
        stopped(doc, `${SITE}a.html`) === 1 || sockets.connections.length > 0,
    );
    // HTML 10.2.4: a worker whose owners are all in the cache is suspendable,
    // and its script does not run
    assert.equal(sockets.connections.length, 0);
    assert.equal(doc.session.kept.length, 1);
    doc.run('history.back();');
    await until(doc, 'a pageshow true 1');
    await whenever(t, () => doc.logs.includes('a worker connected'));
    // the same document, its worker having gone on from where it stopped
    assert.equal(doc.logs.filter((l) => l === 'a loaded').length, 1);
    assert.equal(sockets.connections.length, 1);
  },
);

test(
  'what a page posted to a worker still starting as its document was kept reaches the script that waited, once it is shown again',
  { timeout: 120_000 },
  async (t) => {
    const net = network(
      {
        'w.js': 'onmessage = function (e) { postMessage("heard " + e.data); };',
      },
      'w.js',
    );
    const doc = await tab(
      {
        'a.html': page('a', HEARS + 'w.postMessage("hello");'),
        'b.html': page('b'),
      },
      `${SITE}a.html`,
      3,
      undefined,
      undefined,
      net.fetch,
    );
    await until(doc, 'a pageshow false 1');
    await whenever(t, net.asked);
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    net.answer();
    await whenever(t, () => stopped(doc, `${SITE}a.html`) === 1);
    doc.run('history.back();');
    await until(doc, 'a pageshow true 1');
    // run after the message, the script would have left it nobody to hear
    await whenever(t, () => doc.logs.includes('a worker heard hello'));
  },
);

test(
  'a timer of a worker whose document is kept waits until it is shown again, and what it does then is the page shown',
  { timeout: 120_000 },
  async (t) => {
    const sockets = new FakeSockets((c) => setTimeout(() => c.open(), 0));
    const net = network(
      {
        'w.js':
          'postMessage("up");' +
          'onmessage = function () { setTimeout(function () {' +
          CONNECTS +
          SAYS_CONNECTED +
          '}, 0); importScripts("hold.js"); };',
      },
      'hold.js',
    );
    const doc = await tab(
      { 'a.html': page('a', HEARS), 'b.html': page('b') },
      `${SITE}a.html`,
      3,
      undefined,
      sockets,
      net.fetch,
    );
    await whenever(t, () => doc.logs.includes('a worker up'));
    // The timer has to be armed before the freeze and come due after it, and
    // a thread runs what is due until it hears, so the thread is held in the
    // task that arms it until the page has gone. The thread then reads the
    // message that says so straight after that task, in the same turn of its
    // event loop, before any timer. Armed by a message `pagehide` posted, the
    // timer raced the rest of the freeze: where it won, its socket reached a
    // frozen document, which is let go, and nothing here was left to come.
    doc.run('w.postMessage("soon");');
    await whenever(t, net.asked);
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    assert.equal(doc.session.kept.length, 1);
    net.answer();
    await whenever(
      t,
      () =>
        stopped(doc, `${SITE}a.html`) === 1 ||
        sockets.connections.length > 0 ||
        doc.session.kept.length === 0,
    );
    // a timer that did not wait would be heard from by now
    await settle();
    assert.equal(sockets.connections.length, 0);
    assert.equal(doc.session.kept.length, 1);
    doc.run('history.back();');
    await until(doc, 'a pageshow true 1');
    await whenever(t, () => doc.logs.includes('a worker connected'));
    assert.equal(doc.logs.filter((l) => l === 'a loaded').length, 1);
    assert.equal(stopped(doc, `${SITE}a.html`), 0);
  },
);

test(
  "a WebSocket asked for by a task under way as its worker's document is kept lets the document go, and is never opened",
  { timeout: 120_000 },
  async (t) => {
    const sockets = new FakeSockets();
    const net = network(
      { 'w.js': `importScripts("hold.js");${CONNECTS}` },
      'hold.js',
    );
    const doc = await tab(
      {
        'a.html': page(
          'a',
          HEARS + 'addEventListener("unload", function () { say("unload"); });',
        ),
        'b.html': page('b'),
      },
      `${SITE}a.html`,
      3,
      undefined,
      sockets,
      net.fetch,
    );
    await until(doc, 'a pageshow false 1');
    // the task is in its `importScripts`, where no message reaches it
    await whenever(t, net.asked);
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    assert.equal(doc.session.kept.length, 1);
    net.answer();
    await whenever(
      t,
      () => doc.session.kept.length === 0 || sockets.connections.length > 0,
    );
    assert.equal(sockets.connections.length, 0);
    assert.deepEqual(doc.session.kept, []);
    await settle();
    assert.deepEqual(doc.mounted(), [`${SITE}b.html`]);
    // let go as it was, told nothing
    assert.ok(!doc.logs.includes('a unload'));
    doc.run('history.back();');
    await until(doc, 'a loaded', 2);
  },
);

test(
  "a WebTransport session asked for by a task under way as its worker's document is kept is never opened, and the worker hears that it failed once the document is shown again",
  { timeout: 120_000 },
  async (t) => {
    const transport = new FakeTransport((server) => server.accept());
    const net = network(
      {
        'w.js':
          'importScripts("hold.js");' +
          'var wt = new WebTransport("https://wt.test/");' +
          'wt.ready.catch(function (e) { postMessage("failed " + e.source); });' +
          // after the ask on the thread's one channel, and heard by the
          // host, where a message to the page waits for it
          'console.log("asked");',
      },
      'hold.js',
    );
    const doc = await tab(
      { 'a.html': page('a', HEARS), 'b.html': page('b') },
      `${SITE}a.html`,
      3,
      transport,
      undefined,
      net.fetch,
    );
    await until(doc, 'a pageshow false 1');
    // the task is in its `importScripts`, where no message reaches it
    await whenever(t, net.asked);
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    assert.equal(doc.session.kept.length, 1);
    net.answer();
    await whenever(t, () => doc.logs.some((l) => l.endsWith(' asked')));
    await settle();
    assert.equal(transport.servers.length, 0);
    assert.equal(doc.session.kept.length, 1);
    doc.run('history.back();');
    await until(doc, 'a pageshow true 1');
    await whenever(t, () => doc.logs.includes('a worker failed session'));
    assert.equal(doc.logs.filter((l) => l === 'a loaded').length, 1);
    assert.equal(transport.servers.length, 0);
  },
);

test(
  "a worker's connection a frame's document asks for lets go of the page the frame is in, not the frame alone",
  { timeout: 120_000 },
  async (t) => {
    const sockets = new FakeSockets();
    const net = network(
      {
        'f.html': '<script>new Worker("w.js");</script>',
        'w.js': `importScripts("hold.js");${CONNECTS}`,
      },
      'hold.js',
    );
    const doc = await tab(
      {
        'a.html': page('a') + '<iframe src="f.html"></iframe>',
        'b.html': page('b'),
      },
      `${SITE}a.html`,
      3,
      undefined,
      sockets,
      net.fetch,
    );
    await whenever(t, net.asked);
    await until(doc, 'a pageshow false 1');
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    assert.equal(doc.session.kept.length, 1);
    net.answer();
    await whenever(
      t,
      () => doc.session.kept.length === 0 || sockets.connections.length > 0,
    );
    assert.equal(sockets.connections.length, 0);
    await settle();
    assert.deepEqual(doc.mounted(), [`${SITE}b.html`]);
  },
);

test(
  "a worker's WebTransport session ends as its document is kept, and the worker hears that it failed once the document is shown again",
  { timeout: 120_000 },
  async (t) => {
    const transport = new FakeTransport((server) => server.accept());
    const net = network(
      {
        'w.js':
          'var wt = new WebTransport("https://wt.test/");' +
          'wt.ready.then(function () { postMessage("connected"); });' +
          'wt.closed.catch(function (e) { postMessage("failed " + e.source); });',
      },
      '',
    );
    const doc = await tab(
      { 'a.html': page('a', HEARS), 'b.html': page('b') },
      `${SITE}a.html`,
      3,
      transport,
      undefined,
      net.fetch,
    );
    await whenever(t, () => doc.logs.includes('a worker connected'));
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    assert.ok(doc.logs.includes('a pagehide true'), doc.logs.join('\n'));
    assert.equal(doc.session.kept.length, 1);
    assert.deepEqual(transport.servers[0].closedWith, {
      closeCode: 0,
      reason: '',
    });
    await whenever(t, () => stopped(doc, `${SITE}a.html`) === 1);
    doc.run('history.back();');
    await until(doc, 'a pageshow true 1');
    await whenever(t, () => doc.logs.includes('a worker failed session'));
    assert.equal(doc.logs.filter((l) => l === 'a loaded').length, 1);
    assert.equal(transport.servers.length, 1);
  },
);

test('the cache keeps as many documents as it is given, the one left longest ago going first, and one no entry is of any more goes', async () => {
  const pages = {
    'a.html': page('a'),
    'b.html': page('b'),
    'c.html': page('c'),
    'd.html': page('d'),
  };
  const doc = await tab(pages, `${SITE}a.html`, 1);
  await until(doc, 'a pageshow false 1');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  doc.run('location.href = "c.html";');
  await until(doc, 'c pageshow false 1');
  const [a, b] = doc.session.entries.map((e) => e.document);
  // one kept: the last left; the first was let go as it was, told nothing
  assert.deepEqual(doc.session.kept, [b]);
  await settle();
  assert.deepEqual(doc.mounted(), [`${SITE}b.html`, `${SITE}c.html`]);
  assert.ok(!doc.logs.includes('a unload'));
  assert.notEqual(a, b);
  // back to b, from the cache, and on to d from there: c's entry goes, and
  // c with it, and b is kept
  doc.run('history.back();');
  await until(doc, 'b pageshow true 1');
  doc.run('location.href = "d.html";');
  await until(doc, 'd pageshow false 1');
  await settle();
  assert.deepEqual(
    doc.session.entries.map((e) => e.url),
    [`${SITE}a.html`, `${SITE}b.html`, `${SITE}d.html`],
  );
  assert.deepEqual(doc.session.kept, [b]);
  assert.deepEqual(doc.mounted(), [`${SITE}b.html`, `${SITE}d.html`]);
});

test('the navigation that took a kept document away never settles, and a pushState once it is shown aborts nothing', async () => {
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'navigation.addEventListener("navigateerror", function () { say("navigateerror"); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  doc.run(
    'navigation.navigate("b.html").finished.then(function () { say("finished"); }, function () { say("rejected"); });',
  );
  await until(doc, 'b pageshow false 1');
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
  doc.run('history.pushState(null, "", "#dummy");');
  await settle(100);
  const said = doc.logs.filter((l) =>
    ['a navigateerror', 'a finished', 'a rejected'].includes(l),
  );
  assert.deepEqual(said, [], doc.logs.join('\n'));
});

test('a document shown again reads the session as it is now: its entries, how it was shown and from where, and its own entries that went are disposed after pageshow', async () => {
  const doc = await tab(
    {
      'a.html':
        page('a') +
        '<script>' +
        'window.first = navigation.entries()[0];' +
        'addEventListener("pageshow", function (e) {' +
        '  if (!e.persisted) return;' +
        '  say("entries " + navigation.entries().map(function (n) { return n.url.slice(n.url.lastIndexOf("/") + 1) + (n.sameDocument ? "*" : ""); }).join(","));' +
        '  say("activation " + navigation.activation.navigationType + " " + navigation.activation.from.url.slice(-6) + " " + (navigation.activation.entry === navigation.currentEntry) + " " + (navigation.currentEntry === window.first));' +
        '  say("length " + history.length);' +
        '});' +
        '</script>',
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  // an entry of its own ahead of it, which the navigation to b takes away
  doc.run(
    'history.pushState(null, "", "#x"); history.back();' +
      'addEventListener("popstate", function () {' +
      '  navigation.entries()[1].addEventListener("dispose", function () { say("disposed"); });' +
      '  location.href = "b.html";' +
      '}, { once: true });',
  );
  await until(doc, 'b pageshow false 1');
  doc.run('history.back();');
  const logs = await until(doc, 'a disposed');
  const after = logs.slice(logs.indexOf('a pageshow true 1'));
  assert.deepEqual(
    after.filter((l) => l.startsWith('a ')),
    [
      'a pageshow true 1',
      'a entries a.html*,b.html',
      'a activation traverse b.html true true',
      'a length 2',
      'a disposed',
    ],
  );
});

test('a kept document hears no storage event for a change made while it was kept, then or once it is shown', async () => {
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'addEventListener("storage", function (e) { say("storage " + e.key); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  doc.run('localStorage.setItem("k1", "v");');
  await settle();
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
  await settle(100);
  assert.ok(!doc.logs.includes('a storage k1'), doc.logs.join('\n'));
});

for (const contention of ['request', 'ifAvailable', 'query']) {
  test(`a kept document holding a lock is let go as another asks for it (${contention}), and what asked goes on as though it were never held`, async () => {
    const ask =
      contention === 'query'
        ? 'navigator.locks.query().then(function (q) { say("held " + q.held.length); });'
        : `navigator.locks.request("L", ${contention === 'ifAvailable' ? '{ ifAvailable: true }, ' : ''}function (lock) { say("got " + !!lock); });`;
    const doc = await tab(
      {
        'a.html': page(
          'a',
          'navigator.locks.request("L", function () { return new Promise(function () {}); });',
        ),
        'b.html': page('b'),
      },
      `${SITE}a.html`,
      3,
    );
    await until(doc, 'a pageshow false 1');
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    assert.ok(doc.runnerAt(`${SITE}a.html`)?.engine.frozen);
    doc.run(ask);
    await until(doc, contention === 'query' ? 'b held 0' : 'b got true');
    await settle();
    assert.deepEqual(doc.session.kept, []);
    assert.deepEqual(doc.mounted(), [`${SITE}b.html`]);
    doc.run('history.back();');
    await until(doc, 'a loaded', 2);
  });
}

test('a kept document whose worker holds a lock is let go as another asks for it', async (t) => {
  const worker =
    'navigator.locks.request("L", function () { postMessage("held"); return new Promise(function () {}); });';
  const doc = await tab(
    {
      'a.html': page(
        'a',
        `var w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" })));` +
          'w.onmessage = function (e) { say("worker " + e.data); };',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a worker held', 1, 15000);
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.ok(doc.runnerAt(`${SITE}a.html`)?.engine.frozen);
  doc.run(
    'navigator.locks.request("L", function (lock) { say("got " + !!lock); });',
  );
  await until(doc, 'b got true');
  await settle();
  assert.deepEqual(doc.session.kept, []);
});

test('a kept document with a BroadcastChannel is let go as another posts to it, and one of another name leaves it kept', async () => {
  // WPT's back-forward-cache/broadcastchannel/evict-on-message
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'window.c = new BroadcastChannel("news"); c.onmessage = function (e) { say("heard " + e.data); };',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.ok(doc.runnerAt(`${SITE}a.html`)?.engine.frozen);
  doc.run('new BroadcastChannel("other").postMessage(1);');
  await settle();
  assert.equal(doc.session.kept.length, 1);
  doc.run('new BroadcastChannel("news").postMessage(1);');
  await settle();
  assert.deepEqual(doc.session.kept, []);
  doc.run('history.back();');
  await until(doc, 'a loaded', 2);
  assert.ok(!doc.logs.includes('a heard 1'), doc.logs.join('\n'));
  // and its entry says so
  doc.run(
    'say(performance.getEntriesByType("navigation")[0].notRestoredReasons.reasons.map(function (r) { return r.reason; }).join());',
  );
  await until(doc, 'a broadcastchannel-message');
});

test(
  "what is posted to a kept document's worker keeps the document, and the worker hears it once the document is shown again",
  { timeout: 60_000 },
  async (t) => {
    // WPT's back-forward-cache/broadcastchannel/dedicatedworker
    const worker =
      'var c = new BroadcastChannel("news"); c.onmessage = function (e) { postMessage("heard " + e.data); }; postMessage("open");';
    const doc = await tab(
      {
        'a.html': page(
          'a',
          `var w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" })));` +
            'w.onmessage = function (e) { say("worker " + e.data); };',
        ),
        'b.html': page('b'),
      },
      `${SITE}a.html`,
      3,
    );
    await whenever(t, () => doc.logs.includes('a worker open'));
    doc.run('location.href = "b.html";');
    await until(doc, 'b pageshow false 1');
    doc.run('new BroadcastChannel("news").postMessage(1);');
    await settle();
    assert.equal(doc.session.kept.length, 1);
    assert.ok(!doc.logs.includes('a worker heard 1'), doc.logs.join('\n'));
    doc.run('history.back();');
    await until(doc, 'a pageshow true 1');
    await whenever(t, () => doc.logs.includes('a worker heard 1'));
  },
);

test('a kept document is let go as the service worker that controls it is unregistered', async (t) => {
  // WPT's back-forward-cache/service-worker-unregister: it came back with a
  // controller that was gone
  const keeper = new HtmlServiceWorkers();
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'var w = navigator.serviceWorker;' +
          'if (!w.controller) w.oncontrollerchange = function () { say("controlled"); };' +
          'w.register("/sw.js", { scope: "/a.html" }).catch(function (e) { say(e.name + e.message); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
    undefined,
    undefined,
    async (request) => ({
      url: request.url,
      status: 200,
      statusText: 'OK',
      redirected: false,
      headers: [['content-type', 'text/javascript']],
      body: 'onactivate = function (e) { e.waitUntil(clients.claim()); };',
    }),
    () => ({ serviceWorkers: keeper }),
  );
  await whenever(t, () => doc.logs.includes('a controlled'));
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.equal(doc.session.kept.length, 1);
  doc.run(
    'navigator.serviceWorker.getRegistration("/a.html").then(function (r) { return r.unregister(); }).then(function (did) { say("gone " + did); });',
  );
  await whenever(t, () => doc.logs.includes('b gone true'));
  await settle();
  assert.deepEqual(doc.session.kept, []);
});

test('a kept document holding a lock stays kept where another asks for a lock of another name', async () => {
  const doc = await tab(
    {
      'a.html': page(
        'a',
        'navigator.locks.request("L", function () { return new Promise(function () {}); });',
      ),
      'b.html': page('b'),
    },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  doc.run(
    'navigator.locks.request("M", function (lock) { say("got " + !!lock); });',
  );
  await until(doc, 'b got true');
  await settle();
  assert.equal(doc.session.kept.length, 1);
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
});

test('a kept document that too much is asked of while it waits is let go, and a step back loads it again', async () => {
  const doc = await tab(
    { 'a.html': page('a'), 'b.html': page('b') },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  const kept = doc.runnerAt(`${SITE}a.html`);
  assert.ok(kept?.engine.frozen);
  // what a worker that goes on talking to it would ask, past what is held
  for (let i = 0; i < 5000; i++) kept!.engine.call('__fire', [0, 'ping']);
  await settle();
  assert.deepEqual(doc.session.kept, []);
  assert.deepEqual(doc.mounted(), [`${SITE}b.html`]);
  // let go as it was, told nothing
  assert.ok(!doc.logs.includes('a unload'));
  doc.run('history.back();');
  await until(doc, 'a loaded', 2);
});

const WHY =
  'say("why " + JSON.stringify(performance.getEntriesByType("navigation")[0].notRestoredReasons));';

test('the navigation entry of a document a step back loaded again says what kept it from being shown as it was, its frames’ too', async () => {
  const sockets = new FakeSockets((c) => setTimeout(() => c.open(), 0));
  const frame =
    '<iframe id="f" name="" srcdoc="<script>parent.say(\'frame\')</script>"></iframe>';
  const doc = await tab(
    {
      'a.html':
        page(
          'a',
          WHY +
            'if (!sessionStorage.again) {' +
            '  sessionStorage.again = 1;' +
            '  var ws = new WebSocket("wss://ws.test/");' +
            '  ws.onopen = function () { say("connected"); };' +
            '}',
        ) + frame,
      'b.html': page('b', WHY),
    },
    `${SITE}a.html#at`,
    3,
    undefined,
    sockets,
  );
  await until(doc, 'a connected');
  await until(doc, 'a pageshow false 1');
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  doc.run('history.back();');
  await until(doc, 'a pageshow false 1', 2);
  const why = doc.logs
    .filter((l) => / why /.test(l))
    .map((l) => [l[0], JSON.parse(l.slice(6))]);
  assert.deepEqual(why, [
    ['a', null],
    ['b', null],
    [
      'a',
      {
        src: null,
        id: null,
        name: null,
        url: `${SITE}a.html#at`,
        reasons: [{ reason: 'websocket' }],
        children: [
          {
            src: null,
            id: 'f',
            name: '',
            url: 'about:srcdoc',
            reasons: [],
            children: [],
          },
        ],
      },
    ],
  ]);
  // a reload is no step back to it
  doc.run('location.reload();');
  await until(doc, 'a pageshow false 1', 3);
  assert.equal(doc.logs.filter((l) => l === 'a why null').length, 2);
});

test('a document whose parse a script stopped, or that came in an error, is not kept, and the one loaded again says so', async () => {
  const doc = await tab(
    {
      'a.html': page('a', WHY) + '<script>window.stop();</script>',
      'b.html': page('b', WHY),
      'c.html': page('c'),
    },
    `${SITE}a.html`,
    3,
    undefined,
    undefined,
    undefined,
    (url) =>
      url.endsWith('b.html')
        ? {
            navigationTiming: {
              start: 1,
              hops: [{ url, sent: 1, answered: 2, status: 404, headers: [] }],
              end: 3,
            },
          }
        : {},
  );
  await until(doc, 'a loaded');
  await settle();
  doc.run('location.href = "b.html";');
  await until(doc, 'b pageshow false 1');
  assert.deepEqual(doc.session.kept, []);
  doc.run('location.href = "c.html";');
  await until(doc, 'c pageshow false 1');
  assert.deepEqual(doc.session.kept, []);
  doc.run('history.back();');
  await until(doc, 'b pageshow false 1', 2);
  doc.run('history.back();');
  await until(doc, 'a loaded', 2);
  const reasons = doc.logs
    .filter((l) => / why \{/.test(l))
    .map((l) => JSON.parse(l.slice(6)).reasons);
  assert.deepEqual(reasons, [
    [{ reason: 'response-status-not-ok' }],
    [{ reason: 'parser-aborted' }],
  ]);
});

test('a document shown again has an entry of it, with an id of its own navigation', async () => {
  const doc = await tab(
    { 'a.html': page('a'), 'b.html': page('b') },
    `${SITE}a.html`,
    3,
  );
  await until(doc, 'a pageshow false 1');
  doc.run(
    'window.was = performance.mark("x").navigationId; say("none " + performance.getEntriesByType("back-forward-cache-restoration").length); location.href = "b.html";',
  );
  await until(doc, 'b pageshow false 1');
  doc.run('history.back();');
  await until(doc, 'a pageshow true 1');
  await settle();
  doc.run(
    'var e = performance.getEntriesByType("back-forward-cache-restoration"); say("entry " + [e.length, e[0] instanceof BackForwardCacheRestoration, e[0].name === "", e[0].navigationId !== was, e[0].startTime <= e[0].pageshowEventStart, e[0].pageshowEventStart <= e[0].pageshowEventEnd, "pageshowEventEnd" in e[0].toJSON()]);',
  );
  await until(doc, 'a entry 1,true,true,true,true,true,true');
  assert.ok(doc.logs.includes('a none 0'));
});
