// `<Html scripts>`'s `navigator.storageBuckets` (Storage Buckets API;
// src/html/scripts/storage-manager.ts over buckets.ts): a storage key's stores
// beside its own, each with a quota, and gone whole as it is deleted. What a
// window asks and what a worker asks go to the same process by other ways, so
// each case runs in both.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlHandle } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, findById, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

interface Page {
  handle: HtmlHandle;
  text(id: string): string;
}

function textOf(node: { children?: unknown[]; data?: string } | null): string {
  if (!node) return '';
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map((n) => textOf(n as never)).join('');
}

/** A document at `url` whose script is `code`, in which `out(text)` is what
 *  the test reads back. Each test has a site of its own, so no two share a
 *  file system. */
async function page(code: string, url: string): Promise<Page> {
  let out!: Page;
  function Doc() {
    const handle = useHtmlHandle();
    out = {
      handle,
      text: (id) => textOf(findById(handle.document, id) as never),
    };
    return h(Html, {
      source:
        '<p id="out"></p><script>' +
        'function out(t) { document.getElementById("out").textContent = t; }' +
        'function fail(e) { out("error " + (e && e.name) + ": " + (e && e.message)); }' +
        code +
        '</script>',
      partial: false,
      ref: handle.ref,
      baseUrl: url,
      scripts: {},
    });
  }
  await renderX11(
    h(Doc),
    FONTS ? { width: 440, height: 300, fonts: FONTS } : { backend: 'mock' },
  );
  return out;
}

async function said(doc: Page, ms = 8000): Promise<string> {
  const deadline = Date.now() + ms;
  for (;;) {
    await act(() => new Promise((r) => setTimeout(r, 15)));
    const text = doc.text('out');
    if (text || Date.now() > deadline) return text;
  }
}

/** What `code`, the body of an async function, comes to in a window and in a
 *  worker, each at a site of its own. */
async function inBoth(site: string, code: string): Promise<string[]> {
  const run = `(async () => { ${LIB} ${code} })()`;
  const window_ = await page(
    `${run}.then(out, fail);`,
    `https://${site}-window.test/`,
  );
  const inWindow = await said(window_);
  cleanup();
  const worker = `${run}.then(postMessage, (e) => postMessage("error " + e.name + ": " + e.message));`;
  const doc = await page(
    `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}]))).onmessage = (e) => out(e.data);`,
    `https://${site}-worker.test/`,
  );
  return [inWindow, await said(doc, 15000)];
}
const LIB =
  'const B = navigator.storageBuckets, why = (p) => p.then(() => "ok", (e) => e.name);' +
  'const done = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });' +
  'const openDb = (on) => { const r = on.indexedDB.open("db"); r.onupgradeneeded = () => r.result.createObjectStore("s"); return done(r); };' +
  'const put = (db, v) => new Promise((ok, no) => { const t = db.transaction("s", "readwrite"); t.objectStore("s").put(v, 1); t.oncomplete = () => ok(); t.onabort = () => no(t.error); });' +
  'const get = (db) => done(db.transaction("s").objectStore("s").get(1));' +
  'const write = async (dir, name, text) => { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close(); };';

async function both(site: string, code: string, want: string): Promise<void> {
  assert.deepEqual(await inBoth(site, code), [want, want]);
}

test('buckets open by name, are listed in order and are deleted', () =>
  both(
    'buckets-names',
    'const said = [];' +
      'for (const n of ["b", "a", "a"]) await B.open(n); said.push((await B.keys()).join());' +
      'await B.delete("b"); await B.delete("none"); said.push((await B.keys()).join());' +
      'for (const n of ["_a", "A", "a b", "", "x".repeat(65)]) said.push(await why(B.open(n)), await why(B.delete(n)));' +
      'for (const o of [{ quota: 0 }, { quota: -1 }, { quota: 2 ** 53 }, { expires: 1 }, { expires: NaN }]) said.push(await why(B.open("o", o)));' +
      'const late = await B.open("late", { expires: Date.now() + 1e6 }); await late.setExpires(1); said.push((await B.keys()).join(), await why(late.expires()));' +
      'return said.join(" ");',
    `a,b a ${Array(15).fill('TypeError').join(' ')} a UnknownError`,
  ));

test('a bucket keeps its databases, caches, files and locks apart from the page’s and from another’s', () =>
  both(
    'buckets-apart',
    'const one = await B.open("one"), two = await B.open("two"), said = [];' +
      'const own = { indexedDB, caches, locks: navigator.locks, getDirectory: () => navigator.storage.getDirectory() };' +
      'let n = 0; for (const on of [own, one, two]) { n += 1; await put(await openDb(on), "db" + n); await (await on.caches.open("c")).put("https://x.test/", new Response("cache" + n)); await write(await on.getDirectory(), "f", "file" + n); }' +
      'for (const on of [own, one, await B.open("two")]) said.push(await get(await openDb(on)), await (await on.caches.match("https://x.test/")).text(), await (await (await (await on.getDirectory()).getFileHandle("f")).getFile()).text(), (await on.indexedDB.databases()).map((d) => d.name).join());' +
      'await one.locks.request("l", async () => { for (const on of [own, one, two]) await on.locks.request("l", { ifAvailable: true }, (l) => { said.push(l ? "free" : "held"); }); said.push((await one.locks.query()).held.length + "" + (await two.locks.query()).held.length); });' +
      'const [a, b] = [await one.getDirectory(), await own.getDirectory()]; said.push(await a.isSameEntry(b), await a.isSameEntry(await one.getDirectory()), a.name === "");' +
      'return said.join(" ");',
    'db1 cache1 file1 db db2 cache2 file2 db db3 cache3 file3 db free held free 10 false true true',
  ));

test('a bucket holds what it keeps to its quota', () =>
  both(
    'buckets-quota',
    'const b = await B.open("b", { quota: 3000, durability: "strict" }), said = [];' +
      'const at = await b.estimate(); said.push(at.quota, at.usage);' +
      'const big = "x".repeat(4000), db = await openDb(await B.open("b"));' +
      'said.push(await why(put(db, big)), await get(db));' +
      'const c = await B.open("c", { quota: 3000 }), cache = await c.caches.open("c"), dir = await c.getDirectory();' +
      'said.push(await why(cache.put("https://x.test/", new Response(big))), await why(write(dir, "f", big)), await why(write(dir, "f", "small")), await why(cache.put("https://x.test/", new Response("small"))));' +
      'said.push((await c.estimate()).usage > 9, await b.durability(), await c.durability(), await b.persisted(), await b.expires());' +
      'return said.map(String).join(" ");',
    // an empty database counts more than the bucket's quota on its own
    '3000 0 QuotaExceededError undefined QuotaExceededError QuotaExceededError ok ok true strict relaxed false null',
  ));

test('a deleted bucket is gone to whoever holds it, and its name is free', () =>
  both(
    'buckets-deleted',
    'const b = await B.open("b"), said = []; const db = await openDb(b); await put(db, 1); const caches = b.caches; await caches.open("c"); const root = await b.getDirectory(); await write(root, "f", "x");' +
      'await B.delete("b"); const again = await B.open("b");' +
      'said.push(await why(b.persisted()), await why(b.estimate()), await why(b.setExpires(9e15)), await why(b.getDirectory()), await why(root.getFileHandle("f")), await why(caches.open("c")), await why(openDb(b)), await why(put(db, 2)));' +
      'said.push((await again.caches.keys()).length, (await again.indexedDB.databases()).length, await why((await again.getDirectory()).getFileHandle("f")), (await again.estimate()).usage);' +
      'return said.join(" ");',
    'UnknownError UnknownError UnknownError InvalidStateError InvalidStateError UnknownError UnknownError InvalidStateError 0 0 NotFoundError 0',
  ));

test('what changes in a bucket is told to who observes it, and to nobody who observes the page’s own', () =>
  both(
    'buckets-observed',
    'const dir = await (await B.open("b")).getDirectory(), own = await navigator.storage.getDirectory(), said = [];' +
      'const see = (name) => new FileSystemObserver((rs) => { for (const r of rs) said.push(name + ":" + r.type + ":" + r.relativePathComponents.join("/")); });' +
      'await see("own").observe(own, { recursive: true }); await see("bucket").observe(dir, { recursive: true });' +
      'await own.getFileHandle("f", { create: true }); await new Promise((r) => setTimeout(r, 200)); await write(dir, "f", "x"); await new Promise((r) => setTimeout(r, 200));' +
      'return said.join(" ");',
    'own:appeared:f bucket:appeared:f bucket:modified:f',
  ));

test('a sync access handle writes within its bucket’s quota', async () => {
  const [, inWorker] = await inBoth(
    'buckets-sync',
    'if (self.window) return "-"; const dir = await (await B.open("b", { quota: 3000 })).getDirectory();' +
      'const h = await (await dir.getFileHandle("f", { create: true })).createSyncAccessHandle(), said = [h.write(new Uint8Array(2000), { at: 0 })];' +
      'for (const f of [() => h.write(new Uint8Array(2000), { at: 2000 }), () => h.truncate(4000)]) try { f(); said.push("ok"); } catch (e) { said.push(e.name); }' +
      'said.push(h.getSize()); h.close(); return said.join(" ");',
  );
  assert.equal(inWorker, '2000 QuotaExceededError QuotaExceededError 2000');
});

test('a sandbox has no buckets, nor has an insecure page, and a frame that is gone has none to open', async () => {
  const doc = await page(
    'addEventListener("message", async (e) => {' +
      '  const f = document.createElement("iframe"); document.body.append(f); const B = f.contentWindow.navigator.storageBuckets;' +
      '  await B.open("f"); const mine = (await navigator.storageBuckets.keys()).join(); f.remove();' +
      '  out([e.data, mine, B === navigator.storageBuckets, await B.keys().catch((e) => e.name)].join(" ")); });' +
      'const s = document.createElement("iframe"); s.sandbox = "allow-scripts";' +
      's.srcdoc = "<script>navigator.storageBuckets.keys().catch((e) => parent.postMessage(e.name, \'*\'))<\\/script>"; addEventListener("load", () => document.body.append(s));',
    'https://buckets-sandbox.test/',
  );
  assert.equal(await said(doc), 'SecurityError f false TypeError');
  cleanup();
  const plain = await page(
    'out([typeof navigator.storageBuckets, typeof StorageBucket].join(" "));',
    'http://buckets-plain.test/',
  );
  assert.equal(await said(plain), 'undefined undefined');
});
