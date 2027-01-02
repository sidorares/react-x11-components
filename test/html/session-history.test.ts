// A tab's session history across the documents one `<Html>` shows
// (`src/html/scripts/session.ts`): a host hands every document it shows in
// a place the same `HtmlSessionHistory`, and each is the next of one
// history — `history.length`, `navigation.entries()`, `back()`,
// `forward()` and `traverseTo()` reach the documents before and after it,
// a document hears how it was shown (`navigation.activation`,
// `pagereveal`), and the one it replaces hears where it goes
// (`pageswap`). These run a tab as a browser's is: one `<Html>`, given the
// document of whatever address the page or the host goes to.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, cleanup, fireEvent, renderX11 } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import {
  Html,
  HtmlSessionHistory,
  useHtmlHandle,
} from '../../src/html/index.js';
import { preloadHtmlScripts, useScripts } from '../../src/html/scripts/hook.js';
import type { ScriptRunner } from '../../src/html/scripts/runner.js';
import type { ScriptsOptions } from '../../src/html/scripts/runner.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h, scriptedPage } from './harness.js';

afterEach(cleanup);

await preloadHtmlScripts();

/** Tests that run a page's scripts, skipped where this runtime runs none
 *  (`SCRIPTS_CONTAINED`). */
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const SITE = 'https://example.test/';

/** What each page says of itself as it starts, and of what it hears: its
 *  address, `history.length`, the entries the API shows (each the file
 *  and fragment it is at, `*` for one of its own), the current one's
 *  index, how it was shown, the entry it came from, and its
 *  `history.state`. */
const VIEW =
  '<script>' +
  'var fileOf = function (u) { return u ? u.slice(u.lastIndexOf("/") + 1) : "null"; };' +
  'var view = function () { return [' +
  '  fileOf(location.href), history.length,' +
  '  navigation.entries().map(function (e) { return fileOf(e.url) + (e.sameDocument ? "*" : ""); }).join(","),' +
  '  navigation.currentEntry.index, navigation.activation.navigationType,' +
  '  fileOf(navigation.activation.from && navigation.activation.from.url),' +
  '  JSON.stringify(history.state)].join(" "); };' +
  'console.log("view " + view());' +
  'addEventListener("popstate", function (e) { console.log("popstate " + view()); });' +
  '</script>';

interface Tab {
  session: HtmlSessionHistory;
  /** What the pages wrote to their consoles, in order. */
  logs: string[];
  /** What the seams were asked: `navigate <how> <url>`, `reload`,
   *  `go <delta>`. */
  asked: string[];
  /** The address shown now. */
  url(): string;
  /** Run a script in the document shown, as a task of its own. */
  run(code: string): void;
  runner(): ScriptRunner | null;
  /** The host shows another address itself: a typed one, its own Back. */
  show(url: string): Promise<void>;
}

/**
 * A tab: one `<Html>` showing the document at an address — `pages`' source
 * for its file — and the next whenever the page asks to go somewhere: an
 * address it navigates to, the same one again for a reload, and the entry
 * `session.go` answers for a step. Every document is shown with the same
 * session. `remount` gives each document an `<Html>` of its own, as a host
 * that keys the element on its document does.
 */
async function tab(
  pages: Record<string, string>,
  first: string,
  options: {
    session?: boolean | HtmlSessionHistory;
    remount?: boolean;
    /** The responses that redirected a navigation to each address. */
    redirects?: Record<string, string[]>;
    /** Whether the window is hidden, where a test minimizes it. */
    visibility?: ScriptsOptions['visibility'];
    /** A script's source, where a test holds one back. */
    load?: ScriptsOptions['load'];
    /** The page's requests, a frame's documents among them. */
    fetch?: ScriptsOptions['fetch'];
    /** The document that sent the window to each address. */
    sentBy?: Record<string, ScriptsOptions['sentBy']>;
    /** The documents' responses' headers. */
    headers?: ScriptsOptions['headers'];
  } = {},
): Promise<Tab> {
  const session =
    options.session instanceof HtmlSessionHistory
      ? options.session
      : new HtmlSessionHistory();
  const out = { session, logs: [], asked: [] } as unknown as Tab;
  let load: (url: string) => void = () => {};
  let shownUrl = first;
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
      out.asked.push(`navigate ${how} ${url}`);
      if (how !== 'tab') load(url);
    },
    reload: () => {
      out.asked.push('reload');
      load(shownUrl);
    },
    go: (delta) => {
      out.asked.push(`go ${delta}`);
      const to = session.go(delta);
      if (to) load(to.url);
    },
    log: (_level, text) => void out.logs.push(text),
    title: () => {},
    fetch:
      options.fetch ??
      (async () => {
        throw new Error('no network');
      }),
    load: options.load ?? (async () => null),
    onTimeout: () => {},
    session: options.session === false ? null : session,
    visibility: options.visibility,
    headers: options.headers,
    sentBy: options.sentBy?.[first],
  };
  function Page(props: { url: string; n: number }) {
    const handle = useHtmlHandle();
    const scripts = useScripts(true, handle, props.url, seams);
    out.run = (code) => scripts.runner?.()?.engine.exec(code, 'test', 0);
    out.runner = () => scripts.runner?.() ?? null;
    const file = new URL(props.url).pathname.slice(1);
    return h(Html, {
      // a document of its own each time, as a browser makes one
      source: `${pages[file] ?? '<p>missing</p>'}<!--${props.n}-->`,
      partial: false,
      ref: handle.ref,
      baseUrl: props.url,
      onLink: (href: string) => {
        out.asked.push(`link ${href}`);
        load(href);
      },
      ...scripts,
    });
  }
  function Shown() {
    const [at, setAt] = useState({ url: first, n: 0 });
    load = (url) => {
      shownUrl = url;
      seams.sentBy = options.sentBy?.[url];
      seams.redirects = options.redirects?.[url]?.map((hop) => ({
        url: hop,
        headers: [],
      }));
      setAt((was) => ({ url, n: was.n + 1 }));
    };
    out.url = () => at.url;
    return h(
      'box',
      { style: { width: 400, height: 300, flexDirection: 'column' } },
      h(Page, {
        ...(options.remount ? { key: at.n } : {}),
        url: at.url,
        n: at.n,
      }),
    );
  }
  out.show = async (url) => {
    await act(async () => load(url));
    await settle();
  };
  await renderX11(
    h(Shown),
    FONTS ? { width: 440, height: 400, fonts: FONTS } : { backend: 'mock' },
  );
  await settle();
  return out;
}

/** Let the pages' turns run: timers at no delay, frames, and the render
 *  after. */
async function settle(ms = 40) {
  for (let i = 0; i < 4; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, ms / 4)));
  }
}

/** Wait until `count` lines start with `prefix`, and those lines. */
async function logged(
  doc: Tab,
  prefix: string,
  count: number,
  ms = 3000,
): Promise<string[]> {
  const lines = () =>
    doc.logs
      .filter((l) => l.startsWith(prefix))
      .map((l) => l.slice(prefix.length));
  const end = Date.now() + ms;
  while (lines().length < count && Date.now() < end) await settle(20);
  return lines();
}

test('a page reaches the entries of the documents the tab showed before and after it, and goes back and forward among them', async () => {
  const doc = await tab(
    { 'a.html': `<p>a</p>${VIEW}`, 'b.html': `<p>b</p>${VIEW}` },
    `${SITE}a.html`,
  );
  assert.deepEqual(await logged(doc, 'view ', 1), [
    'a.html 1 a.html* 0 push null null',
  ]);
  // an entry of its own, and then another document
  doc.run('history.pushState({ n: 1 }, "", "#one"); location.href = "b.html";');
  assert.equal(
    (await logged(doc, 'view ', 2))[1],
    'b.html 3 a.html,a.html#one,b.html* 2 push a.html#one null',
  );
  assert.equal(doc.url(), `${SITE}b.html`);
  const keys = doc.session.entries.map((e) => e.key);
  assert.equal(new Set(keys).size, 3);
  assert.equal(doc.session.index, 2);
  // back is the entry the first document made: that document again, at
  // that entry, its state and its own entries with it
  doc.run('history.back()');
  assert.equal(
    (await logged(doc, 'view ', 3))[2],
    'a.html#one 3 a.html*,a.html#one*,b.html 1 traverse b.html {"n":1}',
  );
  assert.equal(doc.url(), `${SITE}a.html#one`);
  assert.deepEqual(
    doc.session.entries.map((e) => e.key),
    keys,
    'a traversal keeps every entry',
  );
  // and back again inside it is its own: a popstate, no document
  doc.run('history.back()');
  assert.deepEqual(await logged(doc, 'popstate ', 1), [
    'a.html 3 a.html*,a.html#one*,b.html 0 traverse b.html null',
  ]);
  assert.equal(doc.logs.filter((l) => l.startsWith('view ')).length, 3);
  // the API's methods reach another document's entry by its key
  doc.run(
    'console.log("keys " + navigation.entries().map(function (e) { return e.key; }).join(","));' +
      'console.log("can " + navigation.canGoBack + " " + navigation.canGoForward);' +
      'navigation.traverseTo(navigation.entries()[2].key);',
  );
  assert.deepEqual(await logged(doc, 'keys ', 1), [keys.join(',')]);
  assert.deepEqual(await logged(doc, 'can ', 1), ['false true']);
  assert.equal(
    (await logged(doc, 'view ', 4))[3],
    'b.html 3 a.html,a.html#one,b.html* 2 traverse a.html null',
  );
  assert.deepEqual(
    doc.asked.filter((a) => a.startsWith('go')),
    ['go -1', 'go 2'],
  );
  // a push from the middle drops what was ahead
  doc.run('navigation.back();');
  await logged(doc, 'view ', 5);
  doc.run('location.href = "b.html?again";');
  assert.equal(
    (await logged(doc, 'view ', 6))[5],
    'b.html?again 3 a.html,a.html#one,b.html?again* 2 push a.html#one null',
  );
  assert.equal(doc.session.entries.length, 3);
});

test('a step back to a document made again puts back what its controls held as it was left, telling no input and no change', async () => {
  // HTML 7.4.1, "persisted user state" (WPT's range-restore-oninput-
  // onchange-event): the range and the text came back as their markup
  // had them. A password, a field whose autocomplete is off and one never
  // touched are not kept, and a radio's and a select's choice are
  const form =
    '<input id="r" type="range" min="0" max="10" value="5">' +
    '<input id="t" value="initial"><input id="u" value="untouched">' +
    '<input id="p" type="password" value="secret">' +
    '<input id="o" autocomplete="off" value="off">' +
    '<input id="c" type="checkbox"><input id="x" type="radio" name="g" checked>' +
    '<input id="y" type="radio" name="g">' +
    '<select id="s"><option>one</option><option>two</option></select>' +
    '<textarea id="a">area</textarea>' +
    '<script>var seen = [];' +
    'document.querySelectorAll("input, select, textarea").forEach(function (el) {' +
    '  el.oninput = function () { seen.push("input " + el.id); };' +
    '  el.onchange = function () { seen.push("change " + el.id); };' +
    '});' +
    'var $ = function (id) { return document.getElementById(id); };' +
    'addEventListener("load", function () { setTimeout(function () {' +
    '  console.log("form " + [$("r").value, $("t").value, $("u").value,' +
    '    $("p").value, $("o").value, $("c").checked, $("y").checked,' +
    '    $("s").selectedIndex, $("a").value, seen.join("+")].join(" "));' +
    '}, 0); });</script>';
  const doc = await tab(
    { 'a.html': form, 'b.html': '<p>b</p>' },
    `${SITE}a.html`,
  );
  assert.deepEqual(await logged(doc, 'form ', 1), [
    '5 initial untouched secret off false false 0 area ',
  ]);
  doc.run(
    '$("r").value = "8"; $("t").value = "foo"; $("p").value = "typed";' +
      '$("o").value = "kept?"; $("c").checked = true; $("y").checked = true;' +
      '$("s").selectedIndex = 1; $("a").value = "typed area";' +
      'location.href = "b.html";',
  );
  await settle();
  assert.equal(doc.url(), `${SITE}b.html`);
  doc.run('history.back()');
  assert.equal(
    (await logged(doc, 'form ', 2))[1],
    '8 foo untouched secret off true true 1 typed area ',
  );
});

test("a step back to a document made again puts its frames where they were left, and a reload where their src says, each counting the frames' steps", async () => {
  // HTML 7.4.1, "nested histories" (WPT's iframe-history-restore-on-
  // container-traversal): every frame was loaded from its src again, and
  // the steps its navigations took were forgotten once the page was left
  const fetched: string[] = [];
  const doc = await tab(
    {
      'a.html':
        '<p>a</p><script>["other", "one"].forEach(function (file, i) {' +
        '  var el = document.createElement("iframe"); el.src = file + ".html";' +
        '  if (i) el.name = "f"; document.body.append(el); });' +
        'onload = function () { setTimeout(function () {' +
        '  console.log("a " + frames.f.location.pathname + " " + history.length); }, 0); };' +
        '</script>',
      'b.html': '<script>console.log("b " + history.length)</script>',
    },
    `${SITE}a.html`,
    {
      fetch: async (request) => {
        const file = new URL(request.url).pathname.slice(1);
        fetched.push(file);
        return {
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html']],
          body: `<p>${file}`,
        };
      },
    },
  );
  assert.deepEqual(await logged(doc, 'a ', 1), ['/one.html 1']);
  const goFrame = async (to: string) => {
    doc.run(
      // not `f`, which would stand before the frame of that name
      `var el = document.querySelectorAll('iframe')[1];` +
        `el.onload = function () { console.log('went ' + frames.f.location.pathname + ' ' + history.length); };` +
        `frames.f.location.href = '${to}';`,
    );
  };
  await goFrame('two.html');
  assert.deepEqual(await logged(doc, 'went ', 1), ['/two.html 2']);
  doc.run('location.href = "b.html"');
  assert.deepEqual(await logged(doc, 'b ', 1), ['3'], "the frame's step");
  fetched.length = 0;
  doc.run('history.back()');
  assert.equal((await logged(doc, 'a ', 2))[1], '/two.html 3');
  assert.deepEqual(fetched, ['other.html', 'two.html'], 'and never its src');
  // the frame's own step before it, with the page staying
  doc.run(
    `document.querySelectorAll('iframe')[1].onload = function () {` +
      ` console.log('went ' + frames.f.location.pathname + ' ' + history.length); };` +
      `history.back()`,
  );
  assert.equal((await logged(doc, 'went ', 2))[1], '/one.html 3');
  doc.run('history.forward()');
  assert.equal((await logged(doc, 'went ', 3))[2], '/two.html 3');
  doc.run('location.reload()');
  assert.equal(
    (await logged(doc, 'a ', 3))[2],
    '/one.html 3',
    'a reload loads what the markup names, and keeps the steps',
  );
});

test('a step the host takes by itself keeps what the controls of the document it leaves hold, for a step back to it', async () => {
  // HTML 7.4.1, "persisted user state", by the host's Back and Forward
  // (`HtmlSessionHistory.go`), which ask the page nothing: the session
  // tells the document shown as it goes (`leaving`). The field came back
  // empty
  const page =
    '<input id="t"><script>' +
    'addEventListener("load", function () { setTimeout(function () {' +
    '  console.log("field " + location.pathname + " " + document.getElementById("t").value);' +
    '}, 0); });</script>';
  const doc = await tab({ 'a.html': page, 'b.html': page }, `${SITE}a.html`);
  await logged(doc, 'field ', 1);
  doc.run('location.href = "b.html";');
  await logged(doc, 'field ', 2);
  doc.run('document.getElementById("t").value = "typed in b";');
  const back = doc.session.go(-1)!;
  await doc.show(back.url);
  assert.equal((await logged(doc, 'field ', 3))[2], '/a.html ');
  const forward = doc.session.go(1)!;
  await doc.show(forward.url);
  assert.equal((await logged(doc, 'field ', 4))[3], '/b.html typed in b');
});

test("a reload puts back what the document's controls held, whether the page or the host reloads it", async () => {
  // HTML 7.4.1, "persisted user state", as Chrome and Firefox put a
  // reloaded page's fields back: the field came back empty
  const page =
    '<input id="t"><script>' +
    'addEventListener("load", function () { setTimeout(function () {' +
    '  console.log("field " + document.getElementById("t").value);' +
    '}, 0); });</script>';
  const doc = await tab({ 'a.html': page }, `${SITE}a.html`);
  await logged(doc, 'field ', 1);
  doc.run('document.getElementById("t").value = "typed"; location.reload();');
  assert.equal((await logged(doc, 'field ', 2))[1], 'typed');
  // and by the host's own Reload, which asks the page nothing
  doc.run('document.getElementById("t").value = "again";');
  doc.session.reload();
  await doc.show(doc.url());
  assert.equal((await logged(doc, 'field ', 3))[2], 'again');
});

test('the Navigation API shows the entries of its own origin, history.length all of them, and a step to another origin hears no navigate', async () => {
  const doc = await tab(
    {
      'a.html':
        `<p>a</p>${VIEW}<script>` +
        'navigation.onnavigate = function (e) {' +
        '  console.log("navigate " + e.navigationType + " " + e.destination.sameDocument + " " + e.cancelable + " " + e.canIntercept + " " + fileOf(e.destination.url));' +
        '};</script>',
    },
    `${SITE}a.html`,
  );
  await logged(doc, 'view ', 1);
  // an address the host goes to itself is a push
  await doc.show(`${SITE}a.html?2`);
  await doc.show('https://other.test/a.html');
  const views = await logged(doc, 'view ', 3);
  assert.deepEqual(views.slice(1), [
    'a.html?2 2 a.html,a.html?2* 1 push a.html null',
    // the entries before are another origin's: in the history, and not
    // the API's, and not where it came from
    'a.html 3 a.html* 0 push null null',
  ]);
  // a step back to another origin's entry tells no navigate, and one
  // within the origin tells a traversal neither cancelable nor one a
  // handler can take
  doc.run('history.back()');
  assert.equal(
    (await logged(doc, 'view ', 4))[3],
    'a.html?2 3 a.html,a.html?2* 1 traverse null null',
  );
  doc.run('history.go(-1)');
  assert.equal(
    (await logged(doc, 'view ', 5))[4],
    'a.html 3 a.html*,a.html?2 0 traverse a.html?2 null',
  );
  assert.deepEqual(await logged(doc, 'navigate ', 1), [
    'traverse false false false a.html',
  ]);
  assert.equal(doc.url(), `${SITE}a.html`);
  assert.equal(doc.session.index, 0);
  // and nothing is past the ends
  doc.run('history.go(-5); history.go(9);');
  await settle();
  assert.equal(doc.logs.filter((l) => l.startsWith('view ')).length, 5);
});

test('the document a navigation leaves hears where it goes in pageswap, after its frames and before its pagehide, and each one shown hears pagereveal before its first frame', async () => {
  const doc = await tab(
    {
      'a.html':
        `<p>a</p>${VIEW}<script>` +
        'addEventListener("pageswap", function (e) {' +
        '  var a = e.activation;' +
        '  console.log("pageswap " + (e instanceof PageSwapEvent) + " " + e.viewTransition + " " +' +
        '    (a ? [a.navigationType, fileOf(a.from.url), fileOf(a.entry.url), a.from === navigation.currentEntry,' +
        '      a.entry.key === (navigation.entries()[a.entry.index] || {}).key, a.entry.sameDocument, a.entry.index].join(" ") : "null"));' +
        // what it starts as it hears it goes nowhere
        '  location.href = "elsewhere.html";' +
        '});' +
        'addEventListener("pagehide", function () { console.log("pagehide"); });' +
        'addEventListener("unload", function () { console.log("unload"); });' +
        'requestAnimationFrame(function () { console.log("frame"); });' +
        'onpagereveal = function (e) { console.log("pagereveal " + (e instanceof PageRevealEvent) + " " + e.viewTransition); };' +
        // a frame of its own origin's, whose document goes before it
        'var f = document.createElement("iframe"); f.srcdoc = "<p>f</p>";' +
        'f.onload = function () {' +
        '  f.contentWindow.onpagehide = function () { console.log("frame pagehide"); };' +
        '  console.log("frame loaded");' +
        '};' +
        'document.body.appendChild(f);' +
        '</script>',
      'b.html': `<p>b</p>${VIEW}`,
    },
    `${SITE}a.html`,
  );
  await logged(doc, 'view ', 1);
  await logged(doc, 'frame', 2);
  const at = (prefix: string) =>
    doc.logs.findIndex((l) => l.startsWith(prefix));
  assert.ok(at('pagereveal') >= 0, doc.logs.join('\n'));
  assert.ok(at('pagereveal') < doc.logs.indexOf('frame'), doc.logs.join('\n'));
  assert.equal(doc.logs[at('pagereveal')], 'pagereveal true null');
  // a push to another document: the new entry is none of its entries yet
  doc.run('location.href = "b.html";');
  await logged(doc, 'view ', 2);
  assert.deepEqual(doc.logs.slice(at('frame pagehide'), at('unload') + 1), [
    'frame pagehide',
    'pageswap true null push a.html b.html true false false -1',
    'pagehide',
    'unload',
  ]);
  assert.ok(
    !doc.asked.some((a) => a.includes('elsewhere')),
    doc.asked.join('\n'),
  );
  // a traversal back, and forward: the entry among its own, and the
  // document shown again revealed again
  doc.run('history.back()');
  await logged(doc, 'view ', 3);
  assert.equal((await logged(doc, 'pagereveal ', 2))[1], 'true null');
  await logged(doc, 'frame loaded', 2);
  doc.run('navigation.forward()');
  await logged(doc, 'view ', 4);
  const swaps = await logged(doc, 'pageswap ', 2);
  assert.equal(swaps[1], 'true null traverse a.html b.html true true false 1');
});

test('a cross-document view transition reaches the next document only where the one it left opted in, captured and was not skipped, and never on a reload', async () => {
  const OPT = '<style>@view-transition { navigation: auto; types: t1 }</style>';
  const REVEAL =
    '<script>onpagereveal = function (e) {' +
    '  var vt = e.viewTransition;' +
    '  console.log("reveal " + fileOf(location.href) + " " + (vt ? [...vt.types].join(",") || "vt" : "null"));' +
    '};</script>';
  const doc = await tab(
    {
      // opted in: the next document has a transition
      'a.html': `${OPT}<p>a</p>${VIEW}${REVEAL}`,
      // opted in, but its own is skipped as it goes
      'b.html':
        `${OPT}<p>b</p>${VIEW}${REVEAL}<script>` +
        'onpageswap = function (e) { if (e.viewTransition) e.viewTransition.skipTransition(); };' +
        '</script>',
      // opted in, but its opt-in is taken out before it goes
      'c.html': `${OPT.replace('<style>', '<style id="o">')}<p>c</p>${VIEW}${REVEAL}`,
      // not opted in itself
      'd.html': `<p>d</p>${VIEW}${REVEAL}`,
    },
    `${SITE}a.html`,
  );
  await logged(doc, 'reveal ', 1);
  doc.run('location.href = "b.html";');
  await logged(doc, 'reveal ', 2);
  doc.run('location.href = "c.html";');
  await logged(doc, 'reveal ', 3);
  // a reload is no transition, opted in or not
  doc.run('location.reload();');
  await logged(doc, 'reveal ', 4);
  doc.run('document.getElementById("o").remove(); location.href = "a.html";');
  await logged(doc, 'reveal ', 5);
  doc.run('location.href = "d.html";');
  const reveals = await logged(doc, 'reveal ', 6);
  assert.deepEqual(
    reveals,
    [
      'a.html null',
      'b.html t1',
      'c.html null',
      'c.html null',
      'a.html null',
      'd.html null',
    ],
    doc.logs.join('\n'),
  );
});

test('a document hidden before it is revealed has no cross-document view transition, though it is shown again by then', async () => {
  // WPT css-view-transitions/navigation/hide-before-reveal: the window is
  // minimized and restored while the new document's rendering is blocked,
  // and its reveal came with a transition, since it was visible again then
  const OPT = '<style>@view-transition { navigation: auto; types: t1 }</style>';
  const HELD =
    '<script type="module" blocking="render" src="wait.js"></script>';
  const REVEAL =
    '<script>onpagereveal = function (e) {' +
    '  console.log("reveal " + fileOf(location.href) + " " + (e.viewTransition ? "vt" : "null"));' +
    '};</script>';
  let hidden = false;
  const watchers = new Set<() => void>();
  const setHidden = (to: boolean) => {
    hidden = to;
    for (const w of watchers) w();
  };
  const held: Array<() => void> = [];
  const doc = await tab(
    {
      'a.html': `${OPT}<p>a</p>${VIEW}${REVEAL}`,
      // the same, whose first rendering waits for a script the test holds
      'b.html': `${OPT}${HELD}<p>b</p>${VIEW}${REVEAL}`,
      'c.html': `${OPT}${HELD}<p>c</p>${VIEW}${REVEAL}`,
    },
    `${SITE}a.html`,
    {
      visibility: {
        hidden: () => hidden,
        watch: (listener) => {
          watchers.add(listener);
          return () => watchers.delete(listener);
        },
      },
      load: (url) =>
        url.endsWith('wait.js')
          ? new Promise((resolve) => held.push(() => resolve('')))
          : Promise.resolve(null),
    },
  );
  await logged(doc, 'reveal ', 1);
  const release = async () => {
    for (let i = 0; i < 150 && !held.length; i++) await settle(20);
    held.shift()?.();
  };
  // hidden and shown again while its rendering is held
  doc.run('location.href = "b.html";');
  for (let i = 0; i < 150 && !held.length; i++) await settle(20);
  await act(async () => setHidden(true));
  await settle(30);
  await act(async () => setHidden(false));
  await settle(30);
  await release();
  await logged(doc, 'reveal ', 2);
  // held the same, and never hidden: its transition stands
  doc.run('location.href = "c.html";');
  await release();
  const reveals = await logged(doc, 'reveal ', 3);
  assert.deepEqual(
    reveals,
    ['a.html null', 'b.html null', 'c.html vt'],
    doc.logs.join('\n'),
  );
});

test('an @view-transition in a layer ranks by where `@layer a, b;` first named the layer, ahead of where its block stands', async () => {
  // `@layer off, on;` puts `on` last, so its opt-in wins over `off`'s
  // later block; ranked by the blocks alone, `off` came last and won
  const LAYERED =
    '<style>@layer off, on;' +
    '@layer on { @view-transition { navigation: auto } }' +
    '@layer off { @view-transition { navigation: none } }</style>';
  const REVEAL =
    '<script>onpagereveal = function (e) {' +
    '  console.log("reveal " + fileOf(location.href) + " " + !!e.viewTransition);' +
    '};</script>';
  const doc = await tab(
    {
      'a.html': `${LAYERED}<p>a</p>${VIEW}${REVEAL}`,
      'b.html': `${LAYERED}<p>b</p>${VIEW}${REVEAL}`,
    },
    `${SITE}a.html`,
  );
  await logged(doc, 'reveal ', 1);
  doc.run('location.href = "b.html";');
  const reveals = await logged(doc, 'reveal ', 2);
  assert.deepEqual(
    reveals,
    ['a.html false', 'b.html true'],
    doc.logs.join('\n'),
  );
});

test('a navigation that went by another origin on its way starts no cross-document view transition, and its document hears no activation', async () => {
  const OPT = '<style>@view-transition { navigation: auto }</style>';
  const PAGE =
    `${OPT}${VIEW}<script>` +
    'onpagereveal = function (e) { console.log("reveal " + fileOf(location.href) + " " + !!e.viewTransition); };' +
    'onpageswap = function (e) { console.log("swap " + !!e.activation + " " + !!e.viewTransition); };' +
    '</script>';
  const doc = await tab(
    { 'a.html': PAGE, 'b.html': PAGE, 'c.html': PAGE },
    `${SITE}a.html`,
    {
      redirects: {
        // by a redirect of its own origin's
        [`${SITE}b.html`]: [`${SITE}a.html?to=b`],
        // and by another's, which lands at its own again
        [`${SITE}c.html`]: ['https://other.test/r?to=c'],
      },
    },
  );
  await logged(doc, 'reveal ', 1);
  doc.run('location.href = "b.html";');
  await logged(doc, 'reveal ', 2);
  doc.run('location.href = "c.html";');
  await logged(doc, 'reveal ', 3);
  assert.deepEqual(
    doc.logs.filter((l) => /^(reveal|swap) /.test(l)),
    [
      'reveal a.html false',
      'swap true true',
      'reveal b.html true',
      'swap false false',
      'reveal c.html false',
    ],
    doc.logs.join('\n'),
  );
});

test('a reload keeps the entry, its key and its state, and a replace takes the entry’s place with its key', async () => {
  const doc = await tab(
    {
      'a.html':
        `<p>a</p>${VIEW}<script>` +
        'console.log("state " + JSON.stringify(navigation.currentEntry.getState()) + " " + navigation.currentEntry.key +' +
        '  " " + (navigation.activation.from === navigation.currentEntry) + " " + (navigation.activation.entry === navigation.currentEntry));' +
        'addEventListener("pageswap", function (e) {' +
        '  console.log("pageswap " + e.activation.navigationType + " " + (e.activation.entry === navigation.currentEntry) +' +
        '    " " + JSON.stringify(e.activation.entry.getState()));' +
        '});</script>',
      'c.html':
        `<p>c</p>${VIEW}<script>` +
        'var from = navigation.activation.from;' +
        'console.log("replaced " + from.key + " " + navigation.currentEntry.key + " " + from.index + " " + from.sameDocument +' +
        '  " " + JSON.stringify(navigation.currentEntry.getState()));' +
        '</script>',
    },
    `${SITE}a.html`,
  );
  await logged(doc, 'view ', 1);
  doc.run('history.replaceState({ kept: true }, "");');
  doc.run('navigation.reload({ state: "s" });');
  const views = await logged(doc, 'view ', 2);
  assert.equal(views[1], 'a.html 1 a.html* 0 reload a.html {"kept":true}');
  const states = await logged(doc, 'state ', 2);
  const key = doc.session.entries[0].key;
  assert.deepEqual(states, [
    `undefined ${key} false true`,
    `"s" ${key} true true`,
  ]);
  // the entry it goes to is the one it is at, with the state it has
  assert.deepEqual(await logged(doc, 'pageswap ', 1), [
    'reload true undefined',
  ]);
  assert.ok(doc.asked.includes('reload'));
  // a replace: the same key, a new id, and the state the page gave it
  const id = doc.session.entries[0].id;
  doc.run(
    'navigation.navigate("c.html", { history: "replace", state: { c: 1 } });',
  );
  assert.equal(
    (await logged(doc, 'view ', 3))[2],
    'c.html 1 c.html* 0 replace a.html null',
  );
  assert.deepEqual(await logged(doc, 'replaced ', 1), [
    `${key} ${key} -1 false {"c":1}`,
  ]);
  assert.equal(doc.session.entries.length, 1);
  assert.equal(doc.session.entries[0].key, key);
  assert.notEqual(doc.session.entries[0].id, id);
});

test('the host steps the session itself: among the document’s own entries the document goes, and to another document the entry to load', async () => {
  const doc = await tab(
    { 'a.html': `<p>a</p>${VIEW}`, 'b.html': `<p>b</p>${VIEW}` },
    `${SITE}a.html`,
  );
  await logged(doc, 'view ', 1);
  doc.run('history.pushState(null, "", "#x")');
  await settle();
  await doc.show(`${SITE}b.html`);
  await logged(doc, 'view ', 2);
  assert.deepEqual(
    doc.session.entries.map((e) => [e.url.slice(SITE.length), e.document]),
    [
      ['a.html', 1],
      ['a.html#x', 1],
      ['b.html', 2],
    ],
  );
  // to another document's: the entry, which the host loads
  const to = doc.session.go(-1);
  assert.equal(to?.url, `${SITE}a.html#x`);
  await doc.show(to!.url);
  assert.equal(
    (await logged(doc, 'view ', 3))[2],
    'a.html#x 3 a.html*,a.html#x*,b.html 1 traverse b.html null',
  );
  // to one of its own: the document goes there itself, and nothing loads
  assert.equal(doc.session.go(-1), null);
  assert.deepEqual(await logged(doc, 'popstate ', 1), [
    'a.html 3 a.html*,a.html#x*,b.html 0 traverse b.html null',
  ]);
  assert.equal(doc.session.index, 0);
  assert.equal(doc.session.go(-1), null, 'nothing before the first');
  // a reload the host plans keeps the entry
  doc.session.reload();
  await doc.show(`${SITE}a.html`);
  assert.equal(
    (await logged(doc, 'view ', 4))[3],
    'a.html 3 a.html*,a.html#x*,b.html 0 reload a.html null',
  );
});

test('an entry keeps the document that sent the window to it, for a step back to it to be asked for as from that one, with no press behind it', async () => {
  const other = 'https://other.test';
  const doc = await tab(
    { 'a.html': `<p>a</p>${VIEW}`, 'b.html': `<p>b</p>${VIEW}` },
    `${SITE}a.html`,
    {
      sentBy: {
        [`${SITE}a.html`]: {
          origin: other,
          user: true,
          referrer: `${other}/`,
          prefetched: [3],
        },
        [`${SITE}b.html`]: { origin: 'https://example.test', user: false },
      },
    },
  );
  await logged(doc, 'view ', 1);
  doc.run('history.pushState(null, "", "#x")');
  await settle();
  await doc.show(`${SITE}b.html`);
  await logged(doc, 'view ', 2);
  assert.deepEqual(
    doc.session.entries.map((e) => [e.url.slice(SITE.length), e.source]),
    [
      ['a.html', { origin: other, user: false, referrer: `${other}/` }],
      ['a.html#x', { origin: other, user: false, referrer: `${other}/` }],
      ['b.html', { origin: 'https://example.test', user: false }],
    ],
  );
  // a step back answers it, and the document shown again keeps the first
  const to = doc.session.go(-1);
  assert.equal(to?.source?.origin, other);
  await doc.show(to!.url);
  await logged(doc, 'view ', 3);
  assert.equal(doc.session.current?.source?.origin, other);
});

test("the focus reset of a navigation a user started is the user's however long its handler takes, in a document that may not move the focus by itself", async (t) => {
  const doc = await tab(
    {
      'a.html':
        '<input id="first"><input id="auto" autofocus><a href="#user">go</a>' +
        '<script>' +
        'navigation.onnavigate = function (e) {' +
        '  e.intercept({ handler: function () { return new Promise(function (go) { window.go = go; }); } });' +
        '  console.log("held " + e.userInitiated);' +
        '};' +
        'navigation.onnavigatesuccess = function () { console.log("focus " + document.activeElement.id); };' +
        '</script>',
    },
    `${SITE}a.html`,
    { headers: [['permissions-policy', 'focus-without-user-activation=()']] },
  );
  await settle();
  const { host } = doc.runner()!;
  doc.run('navigation.navigate("#page")');
  await logged(doc, 'held ', 1);
  doc.run('document.activeElement.blur(); go()');
  assert.deepEqual(await logged(doc, 'focus ', 1), ['']);
  const link = ((): unknown => {
    const all: { name?: string; children?: never[] }[] = [
      host.document as never,
    ];
    for (const node of all) {
      if (node.name === 'a') return node;
      all.push(...(node.children ?? []));
    }
    return null;
  })();
  const now = Date.now();
  host.dispatch({ type: 'mousedown', target: link } as never);
  host.dispatch({ type: 'click', target: link } as never);
  assert.equal((await logged(doc, 'held ', 2))[1], 'true');
  // its activation is over by the time the handler is
  t.mock.method(Date, 'now', () => now + 60_000);
  // and the focus is in another document of the page, as a frame's is not
  (host as unknown as { _s: { focused: unknown } })._s.focused = {};
  doc.run('go()');
  assert.equal((await logged(doc, 'focus ', 2))[1], 'auto');
});

test('a document shown in place of one of its origin that was used has its sticky activation, where nothing of another origin sent the window there or redirected it', async () => {
  // HTML 7.4.6.1, "apply the history step", stickyActivationToCarryOver, and
  // WPT's html/user-activation
  const other = 'https://other.test';
  const says =
    '<script>console.log("used " + navigator.userActivation.hasBeenActive' +
    ' + "," + navigator.userActivation.isActive);</script>';
  const names = ['a', 'b', 'c', 'd', 'e'];
  const doc = await tab(
    Object.fromEntries(names.map((n) => [`${n}.html`, `<p>${n}</p>${says}`])),
    `${SITE}a.html`,
    {
      redirects: { [`${SITE}c.html`]: [`${SITE}c`, `${other}/c`] },
      sentBy: { [`${SITE}e.html`]: { origin: other, user: true } },
    },
  );
  let seen = 0;
  const next = async (): Promise<string> =>
    (await logged(doc, 'used ', (seen += 1)))[seen - 1];
  const press = (): void => {
    const { host } = doc.runner()!;
    host.dispatch({ type: 'mousedown', target: host.document } as never);
  };
  const go = (file: string): Promise<string> => {
    doc.run(`location.href = "${file}.html"`);
    return next();
  };
  assert.equal(await next(), 'false,false');
  assert.equal(await go('b'), 'false,false', 'nobody used it');
  press();
  assert.equal(await go('a'), 'true,false', 'the sticky half alone');
  assert.equal(await go('b'), 'true,false', 'and on from there');
  doc.run('location.reload()');
  assert.equal(await next(), 'true,false', 'a reload');
  doc.run('history.back()');
  assert.equal(await next(), 'true,false', 'a step');
  assert.equal(await go('c'), 'false,false', 'a redirect across origins');
  press();
  assert.equal(await go('d'), 'true,false');
  doc.run('history.back()');
  assert.equal(
    await next(),
    'false,false',
    'an entry a redirect across origins once took the window to',
  );
  press();
  await doc.show(`${SITE}e.html`);
  assert.equal(await next(), 'false,false', 'sent there by another origin');
  press();
  doc.run('location.reload()');
  assert.equal(await next(), 'true,false', 'whose reload is its own');
});

test('a document a reload or a step makes again is referred by what first sent the window to it, and not by what stepped', async () => {
  // HTML 7.4.1.2: an entry's document state keeps the request's referrer
  // (WPT's history-traversal/document-state)
  const other = 'https://other.test/page';
  const says = '<script>console.log("referred " + document.referrer)</script>';
  const sentBy: Record<string, ScriptsOptions['sentBy']> = {
    [`${SITE}a.html`]: {
      origin: 'https://other.test',
      user: false,
      referrer: other,
      referrerPolicy: 'unsafe-url',
    },
    [`${SITE}b.html`]: {
      origin: new URL(SITE).origin,
      user: false,
      referrer: `${SITE}a.html`,
    },
  };
  const doc = await tab(
    { 'a.html': `<p>a</p>${says}`, 'b.html': `<p>b</p>${says}` },
    `${SITE}a.html`,
    { sentBy },
  );
  assert.deepEqual(await logged(doc, 'referred ', 1), [other]);
  // as a host has them that says who asked: the document itself, for a
  // reload, and the one that stepped
  sentBy[`${SITE}a.html`] = {
    origin: new URL(SITE).origin,
    user: false,
    referrer: `${SITE}b.html`,
  };
  doc.run('location.reload()');
  assert.equal((await logged(doc, 'referred ', 2))[1], other);
  await doc.show(`${SITE}b.html`);
  assert.equal((await logged(doc, 'referred ', 3))[2], `${SITE}a.html`);
  const to = doc.session.go(-1);
  await doc.show(to!.url);
  assert.equal((await logged(doc, 'referred ', 4))[3], other);
});

test('the host hears each change of the history a microtask after it, once for the changes in between', async () => {
  const doc = await tab(
    { 'a.html': `<p>a</p>${VIEW}`, 'b.html': `<p>b</p>${VIEW}` },
    `${SITE}a.html`,
  );
  await logged(doc, 'view ', 1);
  const heard: string[] = [];
  const stop = doc.session.onChange(() =>
    heard.push(
      `${doc.session.index} ${doc.session.current?.url.slice(SITE.length)}`,
    ),
  );
  // the page's own entries: two in one task are one change heard
  doc.run(
    'history.pushState(null, "", "#one"); history.pushState(null, "", "#two");',
  );
  assert.deepEqual(heard, [], 'never inside the page’s script');
  await settle();
  assert.deepEqual(heard, ['2 a.html#two']);
  // a traversal among them, which the document makes as a task
  doc.run('history.back();');
  await logged(doc, 'popstate ', 1);
  await settle();
  assert.equal(heard.at(-1), '1 a.html#one');
  // and the next document shown
  heard.length = 0;
  doc.run('location.href = "b.html";');
  await logged(doc, 'view ', 2);
  await settle();
  assert.equal(heard.at(-1), '2 b.html');
  stop();
  doc.run('history.pushState(null, "", "#three");');
  await settle();
  assert.equal(heard.at(-1), '2 b.html', 'nothing once it stopped');
});

test('a document the host shows with no scripts takes its place in the history, and the host keeps its fragments and its steps among them', async () => {
  const session = new HtmlSessionHistory();
  const changes: number[] = [];
  session.onChange(() => changes.push(session.index));
  const a = session.show(`${SITE}a.html`);
  assert.equal(a.document, 1);
  assert.equal(session.fragment(`${SITE}a.html#x`)?.document, 1);
  assert.equal(session.fragment(`${SITE}a.html#y`)?.document, 1);
  await Promise.resolve();
  assert.deepEqual(changes, [2], 'told once, after');
  // a step among its own entries is the host's, taken at once
  assert.equal(session.go(-2), null);
  assert.equal(session.current?.url, `${SITE}a.html`);
  // a fragment from the middle drops what was ahead, as a push does
  session.fragment(`${SITE}a.html#z`);
  assert.deepEqual(
    session.entries.map((e) => e.url.slice(SITE.length)),
    ['a.html', 'a.html#z'],
  );
  // a stale plan the host did not go through with is no plan
  session.replace();
  session.push();
  // the next document shown — here one whose scripts run — is a push, and
  // reaches the entries the host kept
  const doc = await tab({ 'b.html': `<p>b</p>${VIEW}` }, `${SITE}b.html`, {
    session,
  });
  assert.deepEqual(await logged(doc, 'view ', 1), [
    'b.html 3 a.html,a.html#z,b.html* 2 push a.html#z null',
  ]);
  // whose fragments are its engine's, not the host's
  assert.equal(session.fragment(`${SITE}b.html#q`), null);
  // and a step back is to another document: the entry to load
  assert.equal(session.go(-1)?.url, `${SITE}a.html#z`);
});

test('the entries of a document left under no-referrer or origin have no URL for the documents after it, the host saying it of one it showed, and have it again once it is shown', async () => {
  // HTML 7.2.6.5, the `url` getter, read from the records each document
  // left: a `<meta>`'s policy in a page whose scripts run, and what the
  // host says of a document it showed with none
  const session = new HtmlSessionHistory();
  session.show(`${SITE}h.html`, () => 'origin');
  const doc = await tab(
    {
      'a.html': `<meta name="referrer" content="no-referrer"><p>a</p>${VIEW}`,
      'b.html': `<p>b</p>${VIEW}`,
    },
    `${SITE}a.html`,
    { session },
  );
  assert.deepEqual(await logged(doc, 'view ', 1), [
    'a.html 2 null,a.html* 1 push null null',
  ]);
  doc.run('history.pushState(null, "", "#one"); location.href = "b.html";');
  assert.equal(
    (await logged(doc, 'view ', 2))[1],
    'b.html 4 null,null,null,b.html* 3 push null null',
  );
  doc.run('history.back()');
  assert.equal(
    (await logged(doc, 'view ', 3))[2],
    'a.html#one 4 null,a.html*,a.html#one*,b.html 2 traverse b.html null',
  );
});

test('a session a host kept is restored, and the document shown again at its entry has the entries of its document as its own', async () => {
  const session = new HtmlSessionHistory({
    entries: [
      { url: `${SITE}a.html`, document: 7 },
      { url: `${SITE}a.html#x`, document: 7 },
      { url: `${SITE}b.html`, document: 9, key: 'kept-key' },
    ],
    index: 1,
  });
  assert.deepEqual(
    session.entries.map((e) => e.document),
    [1, 1, 2],
  );
  assert.equal(session.entries[2].key, 'kept-key');
  assert.equal(session.index, 1);
  session.reload();
  const doc = await tab({ 'a.html': `<p>a</p>${VIEW}` }, `${SITE}a.html#x`, {
    session,
  });
  assert.deepEqual(await logged(doc, 'view ', 1), [
    'a.html#x 3 a.html*,a.html#x*,b.html 1 reload a.html#x null',
  ]);
});

test('a host that mounts an <Html> for each document keeps one session, and the document it replaces still hears pageswap', async () => {
  const doc = await tab(
    {
      'a.html':
        `<p>a</p>${VIEW}<script>` +
        'addEventListener("pageswap", function (e) { console.log("pageswap " + (e.activation && e.activation.navigationType)); });' +
        'addEventListener("pagehide", function () { console.log("pagehide"); });' +
        '</script>',
      'b.html': `<p>b</p>${VIEW}`,
    },
    `${SITE}a.html`,
    { remount: true },
  );
  await logged(doc, 'view ', 1);
  doc.run('location.href = "b.html";');
  assert.equal(
    (await logged(doc, 'view ', 2))[1],
    'b.html 2 a.html,b.html* 1 push a.html null',
  );
  assert.deepEqual(
    doc.logs.filter((l) => /^page(swap|hide)/.test(l)),
    ['pageswap push', 'pagehide'],
  );
});

test('with no session each document’s history is its own, and the one it replaces hears pageswap with no activation', async () => {
  const doc = await tab(
    {
      'a.html':
        `<p>a</p>${VIEW}<script>` +
        'addEventListener("pageswap", function (e) { console.log("pageswap " + e.activation); });' +
        '</script>',
      'b.html': `<p>b</p>${VIEW}`,
    },
    `${SITE}a.html`,
    { session: false },
  );
  await logged(doc, 'view ', 1);
  doc.run('history.pushState(null, "", "#x"); location.href = "b.html";');
  assert.equal(
    (await logged(doc, 'view ', 2))[1],
    'b.html 1 b.html* 0 push null null',
  );
  assert.deepEqual(await logged(doc, 'pageswap ', 1), ['null']);
  // and past its own entries is still the host's, as it always was
  doc.run('history.back()');
  await settle();
  assert.ok(doc.asked.includes('go -1'), doc.asked.join('\n'));
});

test("a removed frame's history is a SecurityError at every member, before its rate limit", async () => {
  const page = await scriptedPage(
    `<iframe id="f"></iframe><script>
      var f = document.getElementById("f");
      var h = f.contentWindow.history, E = f.contentWindow.DOMException;
      var live = [h.length >= 1, h.state === null];
      f.remove();
      var calls = [
        function () { return h.length; },
        function () { return h.state; },
        function () { return h.scrollRestoration; },
        function () { h.scrollRestoration = "manual"; },
        function () { h.go(0); },
        function () { h.back(); },
        function () { h.forward(); },
        function () { h.pushState(1, "", "?x=1"); },
        function () { h.replaceState(2, "", "?x=2"); },
      ];
      var names = calls.map(function (go) {
        try { go(); return "none"; } catch (e) { return e instanceof E ? e.name : "other"; }
      });
      // never the rate limit's silence, however many times it is asked
      var all = true;
      for (var i = 0; i < 300; i++) {
        try { h.go(0); all = false; } catch (e) { all = all && e.name === "SecurityError"; }
      }
      console.log("out " + JSON.stringify([live, names, all, history.length >= 1]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    [true, true],
    Array(9).fill('SecurityError'),
    true,
    true,
  ]);
});

test('history.back() from a beforeunload or an unload takes no step, and the navigation unloading the document goes on', async () => {
  const doc = await tab(
    {
      'a.html': `<p>a</p>${VIEW}`,
      'b.html':
        `<p>b</p>${VIEW}<script>` +
        'addEventListener("beforeunload", function () { history.back(); });' +
        'addEventListener("unload", function () { history.back(); });' +
        '</script>',
      'c.html': `<p>c</p>${VIEW}`,
    },
    `${SITE}a.html`,
  );
  await logged(doc, 'view ', 1);
  doc.run('location.href = "b.html";');
  await logged(doc, 'view ', 2);
  doc.run('location.href = "c.html";');
  const views = await logged(doc, 'view ', 3);
  assert.equal(views[2]?.split(' ')[0], 'c.html');
  assert.equal(doc.url(), `${SITE}c.html`);
  assert.deepEqual(
    doc.asked.filter((a) => a.startsWith('go')),
    [],
    'no step was asked of the host',
  );
});

test('history.go() called again by a document a traversal is taking away takes no step: the first one goes, from where it was asked', async () => {
  const doc = await tab(
    {
      'a.html': `<p>a</p>${VIEW}`,
      'b.html': `<p>b</p>${VIEW}`,
      'c.html': `<p>c</p>${VIEW}`,
      'd.html': `<p>d</p>${VIEW}`,
    },
    `${SITE}a.html`,
  );
  await logged(doc, 'view ', 1);
  doc.run('location.href = "b.html";');
  await logged(doc, 'view ', 2);
  doc.run('location.href = "c.html";');
  await logged(doc, 'view ', 3);
  doc.run('location.href = "d.html";');
  await logged(doc, 'view ', 4);
  // three steps asked in one task: back two, back one more, forward three
  doc.run('history.go(-2); history.go(-1); history.go(3);');
  await logged(doc, 'view ', 5);
  await settle(200);
  assert.equal(doc.url(), `${SITE}b.html`);
  assert.deepEqual(
    doc.asked.filter((a) => a.startsWith('go')),
    ['go -2'],
  );
  assert.equal(doc.logs.filter((l) => l.startsWith('view ')).length, 5);
});

test('a traversal asked before a same-document navigation in the same task steps from where it was asked, and the entry that navigation made goes', async () => {
  const doc = await tab({ 'a.html': `<p>a</p>${VIEW}` }, `${SITE}a.html`);
  await logged(doc, 'view ', 1);
  doc.run('history.pushState(1, "", "a1.html");');
  doc.run('history.pushState(2, "", "a2.html");');
  doc.run(
    'history.back(); history.pushState(3, "", "a3.html");' +
      'console.log("then " + location.pathname);',
  );
  assert.deepEqual(
    doc.logs.filter((l) => l.startsWith('then ')),
    ['then /a3.html'],
    'the pushState is the document’s at once',
  );
  const pops = await logged(doc, 'popstate ', 1);
  assert.equal(pops[0]?.split(' ')[0], 'a1.html', 'back from a2');
  assert.equal(pops[0]?.split(' ').at(-1), '1');
  doc.run('console.log("length " + history.length + " " + location.pathname);');
  assert.deepEqual(
    await logged(doc, 'length ', 1),
    ['3 /a1.html'],
    'a3 is no entry once the traversal has gone',
  );
});

/** A tab showing a page with a frame at c1.html, whose c2.html is held
 *  until `release`, and the frame's documents logged as they load. */
async function framedTab(): Promise<{
  doc: Tab;
  fetched: string[];
  release: () => void;
}> {
  const fetched: string[] = [];
  const held: Array<() => void> = [];
  const doc = await tab(
    {
      'a.html':
        '<p>a</p><script>' +
        'var i = document.createElement("iframe"); i.src = "c1.html";' +
        'document.body.appendChild(i);' +
        'i.onload = function () {' +
        '  console.log("load " + i.contentWindow.location.pathname); };' +
        '</script>',
    },
    `${SITE}a.html`,
    {
      fetch: async (request) => {
        const file = new URL(request.url).pathname.slice(1);
        fetched.push(file);
        if (file === 'c2.html') await new Promise<void>((r) => held.push(r));
        return {
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html']],
          body: `<p>${file}`,
        };
      },
    },
  );
  assert.deepEqual(await logged(doc, 'load ', 1), ['/c1.html']);
  return {
    doc,
    fetched,
    release: () => {
      for (const go of held.splice(0)) go();
    },
  };
}

/** What the frame shows once its held document has come, and the frame's
 *  loads once it has gone on to c3.html. */
async function afterRelease(
  doc: Tab,
  release: () => void,
): Promise<{ now: string; loads: string[] }> {
  await act(async () => release());
  await settle();
  doc.run('console.log("now " + i.contentWindow.location.pathname);');
  const [now = ''] = await logged(doc, 'now ', 1);
  doc.run('i.contentWindow.location.href = "c3.html";');
  return { now, loads: await logged(doc, 'load ', 2) };
}

test('a frame window’s stop() aborts the frame’s navigation: the document it was fetching never comes', async () => {
  const { doc, fetched, release } = await framedTab();
  doc.run(
    'var w = i.contentWindow; w.location.href = "c2.html"; w.stop();' +
      'console.log("stopped " + w.location.pathname);',
  );
  assert.deepEqual(await logged(doc, 'stopped ', 1), ['/c1.html']);
  assert.ok(fetched.includes('c2.html'), 'c2.html was asked for');
  const { now, loads } = await afterRelease(doc, release);
  assert.equal(now, '/c1.html');
  assert.deepEqual(loads, ['/c1.html', '/c3.html']);
});

test('a traversal of a frame’s history aborts the navigation it had under way', async () => {
  const { doc, release } = await framedTab();
  doc.run(
    'i.contentWindow.history.pushState(null, "", "c1b.html");' +
      'i.contentWindow.addEventListener("popstate", function () {' +
      '  console.log("popped " + i.contentWindow.location.pathname); });',
  );
  doc.run(
    'var w = i.contentWindow; w.location.href = "c2.html"; w.history.back();',
  );
  assert.deepEqual(await logged(doc, 'popped ', 1), ['/c1.html']);
  const { now, loads } = await afterRelease(doc, release);
  assert.equal(now, '/c1.html');
  assert.deepEqual(loads, ['/c1.html', '/c3.html']);
});

test(':navigation-source matches the link or the form that started the navigation going on, from its navigate event until it ends', async () => {
  // CSS Navigation 1, and WPT's css-navigation/navigation-source-001: the
  // `sourceElement` of the ongoing navigation, an intercepted one here
  const page = await scriptedPage(
    `<style>:navigation-source { --m: matched; }</style>
     <a id="l" href="/target/">link</a> <a id="o" href="/target/">other</a>
     <form id="f" action="/target/"></form>
     <script>
     var seen = [];
     var n = 0;
     var m = function () {
       return ['l', 'o', 'f'].map(function (id) {
         return getComputedStyle(document.getElementById(id))
           .getPropertyValue('--m') === 'matched' ? 1 : 0;
       }).join('') + ' ' +
         // and a page's own query finds what the cascade matches
         (document.querySelector(':navigation-source') || { id: '-' }).id;
     };
     navigation.onnavigate = function (e) {
       seen.push('navigate ' + m());
       e.intercept({ handler: function () {
         seen.push('handler ' + m());
         return new Promise(function (r) { setTimeout(r, 0); });
       } });
     };
     navigation.onnavigatesuccess = function () {
       setTimeout(function () {
         seen.push('after ' + m());
         n += 1;
         console.log('step' + n + ' ' + JSON.stringify(seen));
         seen = [];
         if (n === 1) document.getElementById('f').submit();
       }, 0);
     };
     var r = document.getElementById('l').getBoundingClientRect();
     console.log('at ' + JSON.stringify([r.x + 2, r.y + 2, m()]));
     </script>`,
  );
  const at = JSON.parse(await page.until('at'));
  assert.equal(at[2], '000 -', 'nothing before a navigation');
  const find = (n: unknown): DrawnNode | null => {
    const node = n as { kind?: string; children?: unknown[] };
    if (node?.kind === 'htmlview') return node as unknown as DrawnNode;
    for (const c of node?.children ?? []) {
      const f = find(c);
      if (f) return f;
    }
    return null;
  };
  const node = find(page.result.windowNode)!;
  const dx = at[0] - node.abs.width / 2;
  const dy = at[1] - node.abs.height / 2;
  await act(async () => {
    fireEvent.mouseDown(node, { dx, dy });
    fireEvent.mouseUp(node, { dx, dy });
  });
  assert.deepEqual(JSON.parse(await page.until('step1')), [
    'navigate 100 l',
    'handler 100 l',
    'after 000 -',
  ]);
  // a form a script submits, with no submitter, is its own source
  assert.deepEqual(JSON.parse(await page.until('step2')), [
    'navigate 001 f',
    'handler 001 f',
    'after 000 -',
  ]);
  page.result.unmount();
});
