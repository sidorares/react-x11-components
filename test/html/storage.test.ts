// Where a page's storage and cookies are kept: the seams `<Html scripts>`
// asks (`storage`, `cookies`), memory by default, and the SQLite profile a
// browser's processes share (src/html/storage.ts, src/html/profile.ts).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  CookieJar,
  Html,
  HtmlProfile,
  MemoryStorageArea,
  STORAGE_QUOTA,
  memoryStorage,
  useHtmlHandle,
} from '../../src/html/index.js';
import type {
  HtmlHandle,
  HtmlIdbCommit,
  HtmlScripts,
  HtmlStorageChange,
} from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { installIdbKeys } from '../../src/html/scripts/idb-codec.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, findById, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

/** Whether this runtime has SQLite: Node 22.13 and later, and Bun. */
const SQLITE = await (async () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-probe-'));
  try {
    const profile = await HtmlProfile.open(dir);
    profile?.close();
    return !!profile;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();
const withSqlite = SQLITE ? nodeTest : nodeTest.skip;
const scripted = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const both = SQLITE && SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A profile directory of its own, gone after the test. */
function profileDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'profile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const ORIGIN = 'https://example.test';
/** Keys as the stores keep them (`idb-codec.ts`). */
const keys = installIdbKeys();
/** A commit that changes nothing but what a test hands it. */
const NOTHING: Pick<
  HtmlIdbCommit,
  'dropStores' | 'dropIndexes' | 'clear' | 'delete' | 'put' | 'entries'
> = {
  dropStores: [],
  dropIndexes: [],
  clear: [],
  delete: [],
  put: [],
  entries: [],
};

nodeTest(
  'an area in memory holds an origin to its quota, and lets it shrink past it',
  () => {
    const area = new MemoryStorageArea();
    assert.ok(area.set('a', 'x'.repeat(STORAGE_QUOTA - 2)));
    assert.equal(area.set('b', 'yy'), false, 'past the quota');
    assert.equal(area.get('b'), null);
    assert.ok(area.set('a', 'small'), 'smaller, it fits');
    assert.ok(area.set('b', 'yy'));
    assert.deepEqual(area.keys(), ['a', 'b']);
  },
);

nodeTest(
  'memory storage: an origin each, and the changes told to its listeners',
  () => {
    const storage = memoryStorage();
    storage.local(ORIGIN).set('k', 'v');
    assert.equal(storage.local(ORIGIN).get('k'), 'v');
    assert.equal(storage.local('https://other.test').get('k'), null);
    assert.equal(storage.session(ORIGIN).get('k'), null, 'session is apart');
    const heard: string[] = [];
    const stop = storage.watch!((c) => heard.push(`${c.key}=${c.newValue}`));
    storage.tell!({
      kind: 'local',
      origin: ORIGIN,
      key: 'k',
      oldValue: null,
      newValue: 'v',
      url: `${ORIGIN}/`,
      source: 'h1',
    });
    stop();
    storage.tell!({
      kind: 'local',
      origin: ORIGIN,
      key: 'k2',
      oldValue: null,
      newValue: 'v',
      url: `${ORIGIN}/`,
      source: 'h1',
    });
    assert.deepEqual(heard, ['k=v']);
  },
);

withSqlite(
  'a profile keeps a Partitioned cookie for each top-level site it was set under, beside the one of its name that is not',
  async (t) => {
    const dir = profileDir(t);
    const a = (await HtmlProfile.open(dir))!;
    const url = 'https://widget.test/';
    const under = (top: string) => ({ http: true, sameSite: false, top });
    const jar = new CookieJar({ store: a.cookies });
    const tail = '; Secure; SameSite=None; Path=/; Max-Age=3600';
    jar.store(url, [`c=plain${tail}`], under('https://a.test/'));
    jar.store(url, [`c=a${tail}; Partitioned`], under('https://a.test/'));
    jar.store(url, [`c=b${tail}; Partitioned`], under('https://b.test/'));
    a.close();
    const b = (await HtmlProfile.open(dir))!;
    t.after(() => b.close());
    const again = new CookieJar({ store: b.cookies });
    assert.equal(again.header(url, under('https://a.test/')), 'c=plain; c=a');
    assert.equal(again.header(url, under('https://b.test/')), 'c=plain; c=b');
    again.store(
      url,
      [`c=${tail.replace('3600', '0')}; Partitioned`],
      under('https://a.test/'),
    );
    const last = new CookieJar({ store: b.cookies });
    assert.equal(last.header(url, under('https://a.test/')), 'c=plain');
    assert.equal(last.header(url, under('https://b.test/')), 'c=plain; c=b');
  },
);

withSqlite(
  'a profile is shared by every connection that opens it, and outlives them',
  async (t) => {
    const dir = profileDir(t);
    const a = (await HtmlProfile.open(dir, { tab: 'one' }))!;
    const b = (await HtmlProfile.open(dir, { tab: 'two' }))!;
    const ja = new CookieJar({ store: a.cookies });
    const jb = new CookieJar({ store: b.cookies });
    const ctx = { http: true, sameSite: true, topLevel: true };
    ja.store(
      `${ORIGIN}/login`,
      ['session=alice; Path=/', 'keep=1; Path=/; Max-Age=3600'],
      ctx,
    );
    assert.equal(
      jb.header(`${ORIGIN}/`, ctx),
      'session=alice; keep=1',
      'another connection reads it',
    );
    jb.store(`${ORIGIN}/`, ['session=bob; Path=/'], ctx);
    assert.equal(
      ja.header(`${ORIGIN}/`, ctx),
      'session=bob; keep=1',
      'and writes it',
    );
    // localStorage, one origin's across connections
    a.storage.local(ORIGIN).set('k', 'v');
    assert.equal(b.storage.local(ORIGIN).get('k'), 'v');
    b.storage.local(ORIGIN).remove('k');
    assert.equal(a.storage.local(ORIGIN).get('k'), null);
    a.storage.local(ORIGIN).set('k', 'again');
    // sessionStorage, a tab's own
    a.storage.session(ORIGIN).set('s', 'one');
    assert.equal(
      b.storage.session(ORIGIN).get('s'),
      null,
      'another tab has none',
    );
    a.close();
    b.close();

    const c = (await HtmlProfile.open(dir, { tab: 'one' }))!;
    t.after(() => c.close());
    const jc = new CookieJar({ store: c.cookies });
    assert.equal(
      jc.header(`${ORIGIN}/`, ctx),
      'session=bob; keep=1',
      'after a restart',
    );
    assert.equal(c.storage.local(ORIGIN).get('k'), 'again');
    assert.equal(c.storage.session(ORIGIN).get('s'), 'one', 'the tab restored');
    // a session that is not restored keeps none of what lives for one
    c.endSession({ keepTabs: [] });
    const fresh = (await HtmlProfile.open(dir, { tab: 'one' }))!;
    t.after(() => fresh.close());
    assert.equal(
      new CookieJar({ store: fresh.cookies }).header(`${ORIGIN}/`, ctx),
      'keep=1',
    );
    assert.equal(fresh.storage.session(ORIGIN).get('s'), null);
    assert.equal(fresh.storage.local(ORIGIN).get('k'), 'again');
  },
);

withSqlite(
  'a session restored keeps its session cookies and its tabs’ sessionStorage',
  async (t) => {
    const dir = profileDir(t);
    const a = (await HtmlProfile.open(dir, { tab: 'kept' }))!;
    const jar = new CookieJar({ store: a.cookies });
    jar.store(`${ORIGIN}/`, ['session=1'], { http: true, sameSite: true });
    a.storage.session(ORIGIN).set('s', '1');
    a.endSession({ keepTabs: ['kept'], keepSessionCookies: true });
    a.close();
    const b = (await HtmlProfile.open(dir, { tab: 'kept' }))!;
    t.after(() => b.close());
    assert.equal(
      new CookieJar({ store: b.cookies }).header(`${ORIGIN}/`, {
        http: true,
        sameSite: true,
      }),
      'session=1',
    );
    assert.equal(b.storage.session(ORIGIN).get('s'), '1');
  },
);

withSqlite(
  'a profile told its tab after it opened keeps that tab’s sessionStorage',
  async (t) => {
    const dir = profileDir(t);
    const a = (await HtmlProfile.open(dir, { tab: 'kept' }))!;
    a.storage.session(ORIGIN).set('s', 'kept');
    a.close();
    // a process started before it knew which tab it is for: memory until told
    const spare = (await HtmlProfile.open(dir))!;
    t.after(() => spare.close());
    assert.equal(spare.storage.session(ORIGIN).get('s'), null);
    spare.forTab('kept');
    assert.equal(spare.storage.session(ORIGIN).get('s'), 'kept');
    spare.storage.session(ORIGIN).set('t', '2');
    spare.forTab('other');
    assert.equal(spare.storage.session(ORIGIN).get('s'), null, 'another tab');
    spare.forTab(null);
    assert.equal(spare.storage.session(ORIGIN).get('t'), null, 'memory');
    const back = (await HtmlProfile.open(dir, { tab: 'kept' }))!;
    t.after(() => back.close());
    assert.equal(back.storage.session(ORIGIN).get('t'), '2', 'written to disk');
  },
);

withSqlite(
  'a change one connection tells is heard by another’s listeners, and not its own twice',
  async (t) => {
    const dir = profileDir(t);
    const a = (await HtmlProfile.open(dir))!;
    const b = (await HtmlProfile.open(dir))!;
    t.after(() => {
      a.close();
      b.close();
    });
    const heardA: HtmlStorageChange[] = [];
    const heardB: HtmlStorageChange[] = [];
    const stopA = a.storage.watch!((c) => heardA.push(c));
    const stopB = b.storage.watch!((c) => heardB.push(c));
    t.after(() => {
      stopA();
      stopB();
    });
    a.storage.local(ORIGIN).set('k', 'v');
    a.storage.tell!({
      kind: 'local',
      origin: ORIGIN,
      key: 'k',
      oldValue: null,
      newValue: 'v',
      url: `${ORIGIN}/a`,
      source: 'h1',
    });
    // a session's change is one tab's, and goes to no other connection
    a.storage.tell!({
      kind: 'session',
      origin: ORIGIN,
      key: 's',
      oldValue: null,
      newValue: 'v',
      url: `${ORIGIN}/a`,
      source: 'h1',
    });
    const deadline = Date.now() + 3000;
    while (!heardB.length && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(
      heardB.map((c) => [c.kind, c.key, c.newValue, c.url]),
      [['local', 'k', 'v', `${ORIGIN}/a`]],
    );
    assert.deepEqual(
      heardA.map((c) => [c.kind, c.key]),
      [
        ['local', 'k'],
        ['session', 's'],
      ],
      'heard once, as it was told',
    );
  },
);

withSqlite(
  'IndexedDB in a profile: a commit is a stamp, its records read back in order, gone with its store',
  async (t) => {
    const dir = profileDir(t);
    const a = (await HtmlProfile.open(dir))!;
    const b = (await HtmlProfile.open(dir))!;
    t.after(() => {
      a.close();
      b.close();
    });
    const idb = a.storage.indexedDB!;
    const store = (id: number, name: string) => ({
      id,
      name,
      keyPath: 'id',
      autoIncrement: false,
      current: 1,
      indexes: [],
    });
    const k = (n: number): string => keys.encode(n);
    assert.equal(idb.stamp(ORIGIN, 'db'), 0);
    assert.equal(
      idb.commit(ORIGIN, 'db', {
        ...NOTHING,
        version: 1,
        stores: [store(1, 'notes'), store(2, 'drafts')],
        next: 3,
        put: [
          [1, k(2), 'v2', []],
          [1, k(1), 'v1', []],
          [2, k(1), 'd1', []],
        ],
      }),
      1,
    );
    assert.equal(
      b.storage.indexedDB!.stamp(ORIGIN, 'db'),
      1,
      'another connection sees it',
    );
    assert.equal(
      idb.commit(ORIGIN, 'db', {
        ...NOTHING,
        version: 2,
        stores: [store(1, 'notes')],
        next: 3,
        dropStores: [2],
        put: [[1, k(3), 'v3', []]],
        delete: [[1, k(1)]],
      }),
      2,
    );
    const other = b.storage.indexedDB!;
    const meta = other.meta(ORIGIN, 'db')!;
    assert.equal(meta.version, 2);
    assert.equal(meta.stamp, 2);
    assert.deepEqual(
      meta.stores.map((s) => s.name),
      ['notes'],
    );
    assert.deepEqual(
      other.records(ORIGIN, 'db', 1, {}, false, undefined, false, 10, true),
      [
        [k(2), 'v2'],
        [k(3), 'v3'],
      ],
    );
    assert.deepEqual(
      other.records(ORIGIN, 'db', 2, {}, false, undefined, false, 10, true),
      [],
      'the store gone took its records',
    );
    assert.deepEqual(other.list(ORIGIN), [{ name: 'db', version: 2 }]);
    assert.deepEqual(other.list('https://other.test'), []);
    other.delete(ORIGIN, 'db');
    assert.equal(idb.meta(ORIGIN, 'db'), null);
    assert.equal(idb.stamp(ORIGIN, 'db'), 0);
  },
);

// --- through `<Html scripts>` ------------------------------------------------

interface Page {
  handle: HtmlHandle;
  text(id: string): string;
}

function textOf(node: { children?: unknown[]; data?: string } | null): string {
  if (!node) return '';
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map((n) => textOf(n as never)).join('');
}

/** Documents whose scripts run, side by side in one window, each with its
 *  address, its source and its seams. */
async function pages(
  ...docs: { url: string; source: string; scripts: HtmlScripts }[]
): Promise<Page[]> {
  const out: Page[] = [];
  function Doc({ index }: { index: number }) {
    const handle = useHtmlHandle();
    const doc = docs[index];
    out[index] = {
      handle,
      text: (id) => textOf(findById(handle.document, id) as never),
    };
    return h(Html, {
      source: doc.source,
      partial: false,
      ref: handle.ref,
      baseUrl: doc.url,
      scripts: doc.scripts,
    });
  }
  await renderX11(
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      ...docs.map((_, i) => h(Doc, { key: i, index: i })),
    ),
    FONTS ? { width: 440, height: 400, fonts: FONTS } : { backend: 'mock' },
  );
  return out;
}

/** The text of `id` once `done` holds of it, or as it is after a while. */
async function until(
  page: Page,
  id: string,
  done: (text: string) => boolean,
  ms = 3000,
): Promise<string> {
  const deadline = Date.now() + ms;
  for (;;) {
    await act(() => new Promise((r) => setTimeout(r, 20)));
    const text = page.text(id);
    if (done(text) || Date.now() > deadline) return text;
  }
}

scripted(
  'document.cookie is the jar’s, but its HttpOnly cookies; cookieStore reads and writes it',
  async () => {
    const jar = new CookieJar();
    const url = `${ORIGIN}/app/page.html`;
    jar.store(url, ['sid=secret; Path=/; HttpOnly', 'theme=dark; Path=/'], {
      http: true,
      sameSite: true,
      topLevel: true,
    });
    const [page] = await pages({
      url,
      scripts: { cookies: jar },
      source:
        '<p id="out"></p><script>' +
        'var r = [navigator.cookieEnabled, document.cookie];' +
        "document.cookie = 'mine=1; Path=/';" +
        "document.cookie = 'sid=forged; Path=/';" +
        'r.push(document.cookie, typeof cookieStore);' +
        "cookieStore.set('store', 'v').then(function () { return cookieStore.get('store'); })" +
        '.then(function (c) { r.push(c.name + "=" + c.value + " " + Object.keys(c).join(","));' +
        "  return cookieStore.getAll(); }).then(function (all) { r.push(all.map(function (c) { return c.name; }).join(',')); " +
        "  return cookieStore.delete('store'); }).then(function () { r.push(document.cookie);" +
        "  document.getElementById('out').textContent = r.join(' | '); });" +
        '</script>',
    });
    const text = await until(page, 'out', (t) => t.length > 0);
    assert.equal(
      text,
      'true | theme=dark | theme=dark; mine=1 | object | store=v name,value | theme,mine,store | theme=dark; mine=1',
    );
    assert.equal(
      jar.header(url, { http: true, sameSite: true }),
      'sid=secret; theme=dark; mine=1',
      "the page's cookie goes on the next request, and the HttpOnly one stays",
    );
  },
);

scripted(
  "cookieStore refuses a name that says it is HTTP's or a prefix it cannot keep, trimmed as the API has it, and deletes a nameless cookie",
  async () => {
    const jar = new CookieJar();
    const url = `${ORIGIN}/app/`;
    const [page] = await pages({
      url,
      scripts: { cookies: jar },
      source:
        '<p id="out"></p><script>' +
        'var tries = [' +
        '  { name: "__Http-a", value: "1" },' +
        '  { name: "\\t__Host-Http-b", value: "1" },' +
        '  { name: "  __http-c", value: "1" },' +
        '  { name: "", value: " __Http-d" },' +
        '  { name: "__Host-e", value: "1", path: "/app" },' +
        '  { name: "__Host-f", value: "1" },' +
        '];' +
        'Promise.all(tries.map(function (init) {' +
        // refused before it is asked of the host, which refuses each too, and
        // says only that it was not set
        '  return cookieStore.set(init).then(function () { return "set"; },' +
        '    function (e) { return /not set/.test(e.message) ? "host" : e.name; });' +
        '})).then(function (r) {' +
        '  return cookieStore.delete("").then(function () { r.push("deleted"); }, function (e) { r.push(e.name); })' +
        '    .then(function () { document.getElementById("out").textContent = r.join(" "); });' +
        '});' +
        '</script>',
    });
    assert.equal(
      await until(page, 'out', (t) => t.length > 0),
      'TypeError TypeError TypeError TypeError TypeError set deleted',
    );
  },
);

scripted(
  'a top-level document has storage access, asks for it at once, and a document not fully active is refused',
  async () => {
    // WPT's storage-access-api/requestStorageAccess, hasStorageAccess,
    // non-fully-active and idlharness
    const [page] = await pages({
      url: `${ORIGIN}/page.html`,
      scripts: {},
      source:
        '<p id="out"></p><script>var r = [];' +
        "r.push(Object.getOwnPropertyDescriptor(Document.prototype, 'requestStorageAccess').enumerable);" +
        'r.push(document.requestStorageAccess.length);' +
        "r.push(document.createElement('iframe').sandbox.supports('allow-storage-access-by-user-activation'));" +
        'document.hasStorageAccess().then(function (has) { r.push(has); return document.requestStorageAccess(); })' +
        ".then(function (v) { r.push(String(v)); return document.implementation.createHTMLDocument('').requestStorageAccess(); })" +
        ".then(function () { r.push('made one granted'); }, function (e) { r.push(e.name); })" +
        ".then(function () { document.getElementById('out').textContent = r.join(' '); });" +
        '</script>',
    });
    assert.equal(
      await until(page, 'out', (t) => t.length > 0),
      'true 0 true true undefined InvalidStateError',
    );
  },
);

scripted(
  "a window's cookieStore hears a change to each cookie it can read, whoever made it, before its own write settles, and none it cannot read",
  async () => {
    // WPT's cookiestore/cookieStore_event_*, change_eventhandler_* and
    // httponly_cookies: no change was ever told
    const jar = new CookieJar();
    const url = `${ORIGIN}/app/page.html`;
    const [page] = await pages({
      url,
      scripts: { cookies: jar },
      source:
        '<p id="out"></p><script>' +
        'var seen = [];' +
        'function say(t) { seen.push(t); document.getElementById("out").textContent = seen.join(" | "); }' +
        'cookieStore.onchange = function (e) {' +
        '  say(e.constructor.name + " " + e.isTrusted + " " +' +
        '    e.changed.map(function (c) { return c.name + "=" + c.value; }).join(",") + "/" +' +
        '    e.deleted.map(function (c) { return c.name + ("value" in c ? "=" : ""); }).join(","));' +
        '};' +
        "cookieStore.set('a', '1').then(function () { say('set');" +
        "  return cookieStore.set('a', '1'); })" +
        ".then(function () { document.cookie = 'b=2; Path=/'; return cookieStore.delete('a'); })" +
        ".then(function () { say('done'); });" +
        '</script>',
    });
    const http = { http: true, sameSite: true, topLevel: true };
    assert.equal(
      await until(page, 'out', (t) => t.endsWith('done')),
      'CookieChangeEvent true a=1/ | set | CookieChangeEvent true b=2/ | CookieChangeEvent true /a | done',
    );
    // what a response sets: told where the document reads it, and only there
    jar.store(url, ['h=1; Path=/; HttpOnly', 'p=1; Path=/elsewhere'], http);
    jar.store('https://other.test/', ['o=1'], http);
    jar.store(url, ['fromhttp=1; Path=/'], http);
    assert.match(
      await until(page, 'out', (t) => t.includes('fromhttp')),
      /done \| CookieChangeEvent true fromhttp=1\/$/,
    );
  },
);

scripted(
  'cookieStore takes its arguments as the API has them: its creation URL, a max age, a default path, a name normalized, a domain in any case, and an item of a name and a value',
  async () => {
    // WPT's cookiestore/*_arguments, creation_url, set_maxAge, set_path,
    // set_domain_parsing and idlharness
    const jar = new CookieJar();
    const url = `${ORIGIN}/app/page.html`;
    const [page] = await pages({
      url,
      scripts: { cookies: jar },
      source:
        '<p id="out"></p><script>' +
        'var r = []; function add(x) { r.push(x); }' +
        'function fails(p) { return p.then(function () { return "ok"; }, function (e) { return e.name; }); }' +
        // a pushState moves no cookie: the store reads its creation URL
        "history.pushState({}, '', '/elsewhere/');" +
        "cookieStore.set({ name: 'a', value: '1', path: '' })" +
        ".then(function () { return cookieStore.get(' a \t'); })" +
        '.then(function (c) { add(JSON.stringify(c)); add(document.cookie);' +
        "  return cookieStore.set({ name: 'm', value: '2', maxAge: 60 }); })" +
        ".then(function () { return cookieStore.set({ name: 'm', value: '2', maxAge: 0 }); })" +
        ".then(function () { return cookieStore.get('m'); })" +
        '.then(function (c) { add(String(c));' +
        "  return Promise.all([fails(cookieStore.get()), fails(cookieStore.get({})), fails(cookieStore.delete()), fails(cookieStore.set({ name: 'x', value: '1', maxAge: 1, expires: Date.now() + 1000 })), fails(cookieStore.set({ name: '__Host-x', value: '1', path: '' })), fails(cookieStore.set({ name: 'd', value: '1', domain: 'EXAMPLE.test' })), fails(cookieStore.get.call(null, 'a'))]); })" +
        '.then(function (all) { add(all.join(","));' +
        "  return cookieStore.set('', 'nameless'); })" +
        ".then(function () { return cookieStore.delete(''); })" +
        ".then(function () { return cookieStore.get(''); })" +
        '.then(function (c) { add(String(c));' +
        '  var illegal; try { new CookieStore(); illegal = "made"; } catch (e) { illegal = e.name; }' +
        '  var d = Object.getOwnPropertyDescriptor(window, "cookieStore");' +
        '  add([illegal, typeof d.get, d.set, Object.getOwnPropertyDescriptor(CookieStore.prototype, "get").enumerable, CookieStore.prototype.get.length, CookieStore.prototype.set.length].join(","));' +
        "  document.getElementById('out').textContent = r.join(' | '); });" +
        '</script>',
    });
    const text = await until(page, 'out', (t) => t.length > 0);
    assert.equal(
      text,
      [
        '{"name":"a","value":"1"}',
        // `document.cookie` reads the address the document is at now
        '',
        'null',
        'TypeError,TypeError,TypeError,TypeError,TypeError,ok,TypeError',
        'null',
        'TypeError,function,,true,0,1',
      ].join(' | '),
    );
    // the default path is the creation URL's, and the domain the host's
    const kept = jar.all();
    assert.equal(kept.find((c) => c.name === 'a')?.path, '/app');
    assert.equal(kept.find((c) => c.name === 'd')?.domain, 'example.test');
  },
);

scripted('with no jar a document has no cookies, as before', async () => {
  const [page] = await pages({
    url: `${ORIGIN}/`,
    scripts: {},
    source:
      '<p id="out"></p><script>document.cookie = "a=1";' +
      "document.getElementById('out').textContent = navigator.cookieEnabled + ' [' + document.cookie + ']';" +
      '</script>',
  });
  assert.equal(await until(page, 'out', (t) => t.length > 0), 'false []');
});

scripted(
  'a document hears the storage changes of another of its origin, and not its own',
  async () => {
    const storage = memoryStorage();
    const [writer, reader, other] = await pages(
      {
        url: `${ORIGIN}/writer.html`,
        scripts: { storage },
        source:
          '<p id="out"></p><script>' +
          "addEventListener('storage', function () { document.getElementById('out').textContent = 'heard my own'; });" +
          "setTimeout(function () { localStorage.setItem('k', 'v'); localStorage.setItem('k', 'v'); localStorage.removeItem('none');" +
          " sessionStorage.setItem('s', '1'); }, 50);" +
          '</script>',
      },
      {
        url: `${ORIGIN}/reader.html`,
        scripts: { storage },
        source:
          '<p id="out"></p><script>var r = [];' +
          "addEventListener('storage', function (e) { r.push([e.key, e.oldValue, e.newValue, e.url.split('/').pop(), e.storageArea === (e.key === 's' ? sessionStorage : localStorage), e instanceof StorageEvent].join(','));" +
          " document.getElementById('out').textContent = r.join(' | '); });" +
          '</script>',
      },
      {
        url: 'https://other.test/',
        scripts: { storage },
        source:
          '<p id="out"></p><script>' +
          "addEventListener('storage', function () { document.getElementById('out').textContent = 'heard another origin'; });" +
          '</script>',
      },
    );
    const text = await until(reader, 'out', (t) => t.split(' | ').length >= 2);
    assert.equal(
      text,
      'k,,v,writer.html,true,true | s,,1,writer.html,true,true',
      'once for the set that changed something, and once for the session',
    );
    await act(() => new Promise((r) => setTimeout(r, 100)));
    assert.equal(writer.text('out'), '');
    assert.equal(other.text('out'), '');
  },
);

scripted(
  "localStorage is a legacy platform object: an item shows only where nothing of its name is the object's own or its prototype's, and a define, a set and a delete by a string are its items'",
  async () => {
    // WPT's webstorage/defineProperty, set, symbol-props, missing_arguments,
    // storage_key and storage_setitem
    const [page] = await pages({
      url: `${ORIGIN}/`,
      scripts: { storage: memoryStorage() },
      source:
        '<p id="out"></p><script>var r = [];' +
        'var s = localStorage; s.clear();' +
        // a define by a string is an item, and no own property of the object
        "Object.defineProperty(s, 'd', { value: { toString: function () { return 'v'; } } });" +
        "r.push(s.getItem('d'), Object.getOwnPropertyDescriptor(s, 'd').value);" +
        "try { Object.defineProperty(s, 'a', { get: function () {} }); r.push('accessor taken'); } catch (e) { r.push(e.name); }" +
        // the prototype's name hides an item of it, which is set all the same
        "Storage.prototype.p = 'proto'; s.p = 'item';" +
        "r.push(s.p, s.getItem('p'), Object.getOwnPropertyDescriptor(s, 'p') === undefined, Object.keys(s).indexOf('p'));" +
        'delete Storage.prototype.p;' +
        // a symbol is the object's own property, which delete takes away
        "var k = Symbol(); s[k] = 'sym'; r.push(s[k], delete s[k], s[k], s.length);" +
        // any string is a key, a NUL and a U+0001 among them
        "s.clear(); s.setItem('a\\0b', '\\u0001x'); r.push(s.length, JSON.stringify(s.key(0)), JSON.stringify(s.getItem('a\\0b')), s.getItem('a'));" +
        // an unsigned long, modulo 2^32
        'r.push(s.key(4294967296) === s.key(0));' +
        "try { s.setItem('x'); r.push('one argument taken'); } catch (e) { r.push(e.name); }" +
        "try { new StorageEvent(); r.push('no type taken'); } catch (e) { r.push(e.name); }" +
        "r.push(new StorageEvent('t', { url: null }).url, new StorageEvent('t').key);" +
        "document.getElementById('out').textContent = r.join(' | ');" +
        '</script>',
    });
    assert.equal(
      await until(page, 'out', (t) => t.length > 0),
      'v | v | TypeError | proto | item | true | -1 | sym | true |  | 2 | 1 | "a\\u0000b" | "\\u0001x" |  | true | TypeError | TypeError | null | ',
    );
  },
);

scripted(
  "another document's storage event comes in a task, not inside the write that told it",
  async () => {
    // WPT's webstorage/event_no_duplicates: a frame's EventWatcher heard
    // the event inside its parent's setItem, before it was waiting
    const [page] = await pages({
      url: `${ORIGIN}/writer.html`,
      scripts: { storage: memoryStorage() },
      source:
        '<p id="out"></p><iframe id="f" srcdoc="<script>window.ready = true</script>"></iframe><script>var r = [];' +
        'function say(t) { r.push(t); document.getElementById("out").textContent = r.join(" | "); }' +
        'onload = function () {' +
        '  var heard = 0;' +
        "  document.getElementById('f').contentWindow.addEventListener('storage', function (e) { heard += 1; say('heard ' + e.key); });" +
        "  localStorage.setItem('k', String(Math.random()));" +
        "  say('inside ' + heard);" +
        '};' +
        '</script>',
    });
    assert.equal(
      await until(page, 'out', (t) => t.includes('heard')),
      'inside 0 | heard k',
    );
  },
);

scripted('setItem past the quota throws QuotaExceededError', async () => {
  const [page] = await pages({
    url: `${ORIGIN}/`,
    scripts: { storage: memoryStorage() },
    source:
      '<p id="out"></p><script>var name;' +
      "try { localStorage.setItem('big', 'x'.repeat(6 * 1024 * 1024)); } catch (e) { name = e.name; }" +
      "document.getElementById('out').textContent = name + ' ' + localStorage.length;" +
      '</script>',
  });
  assert.equal(
    await until(page, 'out', (t) => t.length > 0),
    'QuotaExceededError 0',
  );
});

/** The page's script that makes `n` bytes, each its place times 7. */
const MADE_BYTES =
  'function made(n) { var b = new Uint8Array(n); for (var i = 0; i < n; i++) b[i] = (i * 7) & 255; return b; }';

both(
  'a blob kept in IndexedDB is kept apart from its record, and read a range at a time',
  async (t) => {
    const dir = profileDir(t);
    const first = (await HtmlProfile.open(dir))!;
    t.after(() => first.close());
    const url = `${ORIGIN}/files.html`;
    // two and a half parts, a file among them
    const SIZE = 2.5 * 1024 * 1024;
    const [writer] = await pages({
      url,
      scripts: { storage: first.storage },
      source:
        '<p id="out"></p><script>' +
        MADE_BYTES +
        "var open = indexedDB.open('content', 1);" +
        "open.onupgradeneeded = function () { open.result.createObjectStore('files'); };" +
        'open.onsuccess = function () { var db = open.result;' +
        "  var tx = db.transaction('files', 'readwrite');" +
        `  tx.objectStore('files').put({ hash: 'h', blob: new Blob([made(${SIZE})], { type: 'application/x-game' }) }, 'big');` +
        "  tx.objectStore('files').put(new File(['hello'], 'a.txt', { type: 'text/plain', lastModified: 7 }), 'small');" +
        "  tx.oncomplete = function () { var r = db.transaction('files').objectStore('files').get('big');" +
        '    r.onsuccess = function () { var b = r.result.blob;' +
        "      b.slice(1048570, 1048580).arrayBuffer().then(function (a) { document.getElementById('out').textContent = 'written ' + b.size + ' ' + Array.from(new Uint8Array(a)).join(','); }); }; }; };" +
        '</script>',
    });
    const expect = Array.from(
      { length: 10 },
      (_, i) => ((1048570 + i) * 7) & 255,
    );
    assert.equal(
      await until(writer, 'out', (t) => t.length > 0),
      `written ${SIZE} ${expect.join(',')}`,
    );
    cleanup();

    // the record holds the blob's id, and not its bytes
    const idb = first.storage.indexedDB!;
    const files = idb.meta(ORIGIN, 'content')!.stores[0].id;
    const big = idb.get(ORIGIN, 'content', files, keys.encode('big'))!;
    assert.ok(big.length < 1000, `a record of ${big.length}`);
    const id = /"h":"([0-9a-f]+)"/.exec(big)![1];
    assert.equal(idb.blobs!.read(ORIGIN, id, 0, 3).join(','), '0,7,14');
    assert.equal(idb.blobs!.read('https://other.test', id, 0, 3).length, 0);

    // a restart: what is read is the range asked for
    const second = (await HtmlProfile.open(dir))!;
    t.after(() => second.close());
    const reads: number[] = [];
    const blobs = second.storage.indexedDB!.blobs!;
    const read = blobs.read.bind(blobs);
    blobs.read = (origin, blob, at, length) => {
      const out = read(origin, blob, at, length);
      reads.push(out.length);
      return out;
    };
    const [reader] = await pages({
      url,
      scripts: { storage: second.storage },
      source:
        '<p id="out"></p><script>' +
        MADE_BYTES +
        "var open = indexedDB.open('content');" +
        'open.onsuccess = function () { var db = open.result;' +
        "  var all = db.transaction('files').objectStore('files').getAll();" +
        '  all.onsuccess = function () { var big = all.result[0].blob, small = all.result[1];' +
        '    var r = [big.size, big.type, small instanceof File, small.name, small.lastModified, small.type];' +
        "    big.slice(2621430).arrayBuffer().then(function (a) { r.push(Array.from(new Uint8Array(a)).join(','));" +
        '      return small.text(); }).then(function (text) { r.push(text);' +
        '      return big.arrayBuffer(); }).then(function (a) { var want = made(a.byteLength), b = new Uint8Array(a), same = true;' +
        '        for (var i = 0; i < b.length; i++) if (b[i] !== want[i]) { same = false; break; }' +
        "        r.push(same); document.getElementById('out').textContent = r.join(' | '); }); }; };" +
        '</script>',
    });
    const tail = Array.from(
      { length: 10 },
      (_, i) => ((2621430 + i) * 7) & 255,
    );
    const out = await until(reader, 'out', (t) => t.length > 0);
    assert.equal(
      out,
      `${SIZE} | application/x-game | true | a.txt | 7 | text/plain | ${tail.join(',')} | hello | true`,
    );
    // getAll read no bytes; the slice read ten, the file five, and the
    // whole blob its size
    assert.deepEqual(reads.slice(0, 2), [10, 5]);
    assert.equal(
      reads.slice(2).reduce((n, k) => n + k, 0),
      SIZE,
    );
  },
);

both(
  'a blob no record names is let go of as the next session starts',
  async (t) => {
    const dir = profileDir(t);
    const profile = (await HtmlProfile.open(dir))!;
    t.after(() => profile.close());
    const [page] = await pages({
      url: `${ORIGIN}/`,
      scripts: { storage: profile.storage },
      source:
        '<p id="out"></p><script>' +
        "var open = indexedDB.open('d', 1);" +
        "open.onupgradeneeded = function () { open.result.createObjectStore('s'); };" +
        'open.onsuccess = function () { var db = open.result;' +
        "  var tx = db.transaction('s', 'readwrite'); tx.objectStore('s').put(new Blob(['one']), 'k');" +
        "  tx.oncomplete = function () { var b = db.transaction('s', 'readwrite'); b.objectStore('s').put(new Blob(['two']), 'k');" +
        "    b.oncomplete = function () { document.getElementById('out').textContent = 'done'; }; }; };" +
        '</script>',
    });
    assert.equal(await until(page, 'out', (t) => t.length > 0), 'done');
    cleanup();
    const ids = (): string[] => {
      const idb = profile.storage.indexedDB!;
      const store = idb.meta(ORIGIN, 'd')!.stores[0].id;
      return idb
        .records(ORIGIN, 'd', store, {}, false, undefined, false, 10, true)
        .map(([, value]) => /"h":"([0-9a-f]+)"/.exec(value!)![1]);
    };
    const [now] = ids();
    const blobs = profile.storage.indexedDB!.blobs!;
    profile.endSession();
    assert.equal(
      new TextDecoder().decode(blobs.read(ORIGIN, now, 0, 9)),
      'two',
    );
    assert.deepEqual(ids(), [now]);
    // the first is gone: only the second's id has bytes
    const dbPath = join(dir, 'indexeddb-blobs.sqlite');
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    t.after(() => db.close());
    assert.deepEqual(
      db
        .prepare('SELECT id FROM blobs')
        .all()
        .map((row) => row.id),
      [now],
    );
  },
);

/** A profile as one of `version` kept IndexedDB, in its own file's
 *  tables: one database of one store, each record's key as that profile
 *  wrote it (`["s","k"]`). */
async function oldProfile(
  dir: string,
  version: number,
  store: {
    name: string;
    keyPath: string | null;
    indexes: {
      name: string;
      keyPath: string;
      unique: boolean;
      multiEntry: boolean;
    }[];
  },
  records: [key: string, value: string][],
): Promise<void> {
  // a profile of this version made, then taken back to the older one
  (await HtmlProfile.open(dir))!.close();
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(join(dir, 'profile.sqlite'));
  raw.exec(`
    CREATE TABLE idb_databases (origin TEXT NOT NULL, name TEXT NOT NULL,
      version INTEGER NOT NULL, schema TEXT NOT NULL, stamp INTEGER NOT NULL,
      PRIMARY KEY (origin, name)) WITHOUT ROWID;
    CREATE TABLE idb_records (origin TEXT NOT NULL, db TEXT NOT NULL,
      store TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (origin, db, store, key)) WITHOUT ROWID;
    CREATE TABLE idb_blob_refs (origin TEXT NOT NULL, db TEXT NOT NULL,
      store TEXT NOT NULL, key TEXT NOT NULL, id TEXT NOT NULL,
      PRIMARY KEY (origin, db, store, key, id)) WITHOUT ROWID;
  `);
  raw
    .prepare(
      'INSERT INTO idb_databases (origin, name, version, schema, stamp) VALUES (?, ?, 1, ?, 1)',
    )
    .run(
      ORIGIN,
      'd',
      JSON.stringify([{ ...store, autoIncrement: false, current: 1 }]),
    );
  for (const [key, value] of records) {
    raw
      .prepare(
        'INSERT INTO idb_records (origin, db, store, key, value) VALUES (?, ?, ?, ?, ?)',
      )
      .run(ORIGIN, 'd', store.name, key, value);
  }
  raw.exec(`PRAGMA user_version = ${version}`);
  raw.close();
}

both(
  'a profile of before the blob store has its blobs taken out of their records',
  async (t) => {
    const dir = profileDir(t);
    // a record as such a profile wrote it: the blob's bytes in its value
    const bytes = new Uint8Array(200_000).map((_, i) => i & 255);
    const b64 = Buffer.from(bytes).toString('base64');
    const value = JSON.stringify({
      i: 0,
      t: 'O',
      e: [['blob', { i: 1, t: 'L', b: b64, y: 'x/y' }]],
    });
    await oldProfile(dir, 3, { name: 's', keyPath: null, indexes: [] }, [
      ['["s","k"]', value],
    ]);

    const profile = (await HtmlProfile.open(dir))!;
    t.after(() => profile.close());
    const idb = profile.storage.indexedDB!;
    const kept = idb.get(ORIGIN, 'd', 1, keys.encode('k'))!;
    assert.ok(kept.length < 200, kept);
    const id = /"h":"([0-9a-f]+)"/.exec(kept)![1];
    assert.match(kept, /"s":200000/);
    const back = idb.blobs!.read(ORIGIN, id, 0, 200_000);
    assert.deepEqual(back, bytes);
    // and the record names it, so the next session keeps it
    profile.endSession();
    assert.equal(idb.blobs!.read(ORIGIN, id, 0, 4).length, 4);
  },
);

both(
  'a profile of before IndexedDB had a file of its own is moved there, and its indexes made again as it is opened',
  async (t) => {
    const dir = profileDir(t);
    const note = (text: string, tags: string[]): string =>
      JSON.stringify({
        i: 0,
        t: 'O',
        e: [
          ['text', text],
          [
            'tags',
            {
              i: 1,
              t: 'A',
              l: tags.length,
              e: tags.map((x, i) => [String(i), x]),
            },
          ],
        ],
      });
    await oldProfile(
      dir,
      4,
      {
        name: 'notes',
        keyPath: null,
        indexes: [
          { name: 'tag', keyPath: 'tags', unique: false, multiEntry: true },
        ],
      },
      [
        ['["n",1]', note('one', ['a', 'b'])],
        ['["n",2]', note('two', ['b'])],
        ['["a",[["s","x"],["n",3]]]', note('three', ['c'])],
      ],
    );
    const profile = (await HtmlProfile.open(dir))!;
    t.after(() => profile.close());
    const idb = profile.storage.indexedDB!;
    assert.deepEqual(idb.meta(ORIGIN, 'd')!.rebuild, [[1, 2]]);
    const [page] = await pages({
      url: `${ORIGIN}/`,
      scripts: { storage: profile.storage },
      source:
        '<p id="out"></p><script>' +
        "var open = indexedDB.open('d');" +
        'open.onsuccess = function () { var db = open.result; var r = [];' +
        "  var s = db.transaction('notes').objectStore('notes');" +
        '  s.getAllKeys().onsuccess = function (e) { r.push(JSON.stringify(e.target.result)); };' +
        "  s.index('tag').getAllKeys('b').onsuccess = function (e) { r.push(JSON.stringify(e.target.result)); };" +
        "  s.index('tag').count().onsuccess = function (e) { r.push(e.target.result);" +
        "    document.getElementById('out').textContent = r.join(' | '); }; };" +
        '</script>',
    });
    assert.equal(
      await until(page, 'out', (t) => t.length > 0),
      '[1,2,["x",3]] | [1,2] | 4',
    );
    assert.equal(idb.meta(ORIGIN, 'd')!.rebuild, undefined);
    // the old tables went with the move
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(join(dir, 'profile.sqlite'));
    t.after(() => raw.close());
    assert.equal(
      raw
        .prepare(
          "SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'idb_%'",
        )
        .get()!.n,
      0,
    );
  },
);

both(
  'IndexedDB kept in a profile is there for the next document, and another tab’s commits are read',
  async (t) => {
    const dir = profileDir(t);
    const first = (await HtmlProfile.open(dir))!;
    t.after(() => first.close());
    const url = `${ORIGIN}/notes.html`;
    const [writer] = await pages({
      url,
      scripts: { storage: first.storage },
      source:
        '<p id="out"></p><script>' +
        "var open = indexedDB.open('notes', 1);" +
        "open.onupgradeneeded = function () { var s = open.result.createObjectStore('notes', { keyPath: 'id' }); s.createIndex('by', 'tag');" +
        "  open.result.createObjectStore('counter', { autoIncrement: true }); };" +
        'open.onsuccess = function () { var db = open.result;' +
        "  var tx = db.transaction(['notes', 'counter'], 'readwrite');" +
        "  tx.objectStore('notes').put({ id: 1, tag: 'a', text: 'one', at: new Date(0), bytes: new Uint8Array([1, 2]) });" +
        "  tx.objectStore('notes').put({ id: [2, 'x'], tag: 'b', text: 'two' });" +
        "  tx.objectStore('counter').add('first');" +
        '  tx.oncomplete = function () {' +
        "    var tx2 = db.transaction('notes', 'readwrite'); tx2.objectStore('notes').delete(1); tx2.objectStore('notes').put({ id: 3, tag: 'a', text: 'three' });" +
        "    tx2.oncomplete = function () { document.getElementById('out').textContent = 'written'; }; }; };" +
        '</script>',
    });
    assert.equal(await until(writer, 'out', (t) => t.length > 0), 'written');
    cleanup();

    // a restart: another connection, another document, a new realm
    const second = (await HtmlProfile.open(dir))!;
    t.after(() => second.close());
    const [reader] = await pages({
      url,
      scripts: { storage: second.storage },
      source:
        '<p id="out"></p><p id="count"></p><script>' +
        "var open = indexedDB.open('notes');" +
        'open.onsuccess = function () { var db = open.result;' +
        "  var tx = db.transaction(['notes', 'counter']); var r = [db.version, Array.from(db.objectStoreNames).join(',')];" +
        "  tx.objectStore('notes').getAll().onsuccess = function (e) { r.push(e.target.result.map(function (n) { return JSON.stringify(n.id) + ':' + n.text; }).join(',')); };" +
        "  tx.objectStore('notes').index('by').getAllKeys('a').onsuccess = function (e) { r.push(JSON.stringify(e.target.result)); };" +
        "  tx.objectStore('counter').getAllKeys().onsuccess = function (e) { r.push(JSON.stringify(e.target.result)); };" +
        "  tx.oncomplete = function () { indexedDB.databases().then(function (all) { r.push(all.map(function (d) { return d.name + d.version; }).join(','));" +
        "    document.getElementById('out').textContent = r.join(' | '); }); };" +
        // a transaction now and then, as a page that keeps a database open
        '  setInterval(function () {' +
        "    db.transaction('notes').objectStore('notes').count().onsuccess = function (c) {" +
        "      document.getElementById('count').textContent = 'count ' + c.target.result; }; }, 30); };" +
        '</script>',
    });
    assert.equal(
      await until(reader, 'out', (t) => t.length > 0),
      '1 | counter,notes | 3:three,[2,"x"]:two | [3] | [1] | notes1',
    );
    assert.equal(await until(reader, 'count', (t) => t.length > 0), 'count 2');
    // another tab commits: the reader's next transaction, in the document
    // it has open, reads it
    const other = (await HtmlProfile.open(dir))!;
    t.after(() => other.close());
    const meta = other.storage.indexedDB!.meta(ORIGIN, 'notes')!;
    other.storage.indexedDB!.commit(ORIGIN, 'notes', {
      ...NOTHING,
      version: meta.version,
      stores: meta.stores,
      next: meta.next,
      delete: [
        [meta.stores.find((s) => s.name === 'notes')!.id, keys.encode(3)],
      ],
    });
    assert.equal(
      await until(reader, 'count', (t) => t === 'count 1'),
      'count 1',
    );
  },
);

scripted(
  'a cookie whose maxAge is past what a date holds lasts as long as one can, and one of no time is gone',
  async () => {
    // WPT's cookiestore/cookieStore_set_arguments
    const jar = new CookieJar();
    const [page] = await pages({
      url: `${ORIGIN}/app/`,
      scripts: { cookies: jar },
      source:
        '<p id="out"></p><script>var r = [];' +
        "var set = function (maxAge) { return cookieStore.set({ name: 'a', value: '1', maxAge: maxAge })" +
        "  .then(function () { return cookieStore.get('a'); })" +
        "  .then(function (c) { r.push(c ? 'kept' : 'gone'); }, function (e) { r.push(e.name); }); };" +
        'set(Number.MAX_SAFE_INTEGER).then(function () { return set(0); })' +
        '.then(function () { return set(60); }).then(function () { return set(-(2 ** 63)); })' +
        ".then(function () { document.getElementById('out').textContent = r.join(' '); });" +
        '</script>',
    });
    assert.equal(
      await until(page, 'out', (t) => t.length > 0),
      'kept gone kept gone',
    );
  },
);
