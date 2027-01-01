// What a structured clone keeps of what it copies (HTML 2.7.3), in this
// realm and across a worker's thread. WPT's
// html/infrastructure/safe-passing-of-structured-data is the check.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderX11 } from 'react-x11/test';
import { Html, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlScripts } from '../../src/html/index.js';
import { useScripts } from '../../src/html/scripts/hook.js';
import type { ScriptsOptions } from '../../src/html/scripts/runner.js';
import { FONTS, h, scriptedPage } from './harness.js';

afterEach(cleanup);

const PAGE = 'https://example.test/dir/page.html';

/** What a page's script logs, until it logs `done`. */
async function page(
  source: string,
  files: Record<string, string> = {},
): Promise<string[]> {
  const logs: string[] = [];
  const answer = (url: string) => files[url.slice(url.lastIndexOf('/') + 1)];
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
    scrollTo() {},
    navigate() {},
    reload() {},
    go() {},
    log: (_level, text) => void logs.push(text),
    title() {},
    fetch: async (request) => {
      const body = answer(request.url);
      if (body === undefined) throw new Error('no answer');
      return {
        url: request.url,
        status: 200,
        statusText: 'OK',
        redirected: false,
        headers: [
          [
            'content-type',
            request.url.endsWith('.html') ? 'text/html' : 'text/javascript',
          ],
        ],
        body,
      };
    },
    load: async (url) => answer(url) ?? null,
    onTimeout() {},
  };
  function Page() {
    const handle = useHtmlHandle();
    const scripts = useScripts(true, handle, PAGE, seams);
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      baseUrl: PAGE,
      ...scripts,
    });
  }
  await renderX11(h(Page), { backend: 'mock' });
  const end = Date.now() + 15000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

const RESIZABLE =
  'function said(b) { return [b.byteLength, b.maxByteLength, b.resizable, new Uint8Array(b)[1]].join(","); }' +
  'function made() { var b = new ArrayBuffer(4, { maxByteLength: 64 }); new Uint8Array(b)[1] = 7; return b; }';

test('a resizable ArrayBuffer stays resizable, as far as it may grow, cloned here and sent to a worker', async () => {
  const logs = await page(
    '<script>' +
      RESIZABLE +
      'console.log("here " + said(structuredClone(made())));' +
      'var w = new Worker("worker.js");' +
      'w.onmessage = function (e) { console.log("back " + said(e.data)); console.log("done"); };' +
      'var sent = made(); w.postMessage(sent, [sent]);' +
      '</script>',
    {
      'worker.js':
        RESIZABLE + 'self.onmessage = function (e) { postMessage(e.data); };',
    },
  );
  assert.deepEqual(logs, ['here 4,64,true,7', 'back 4,64,true,7', 'done']);
});

test('a view that tracks a resizable buffer still tracks its copy, and a view out of bounds, or a detached buffer, is a DataCloneError, here and sent to a worker', async () => {
  // WPT's structured-clone battery: a transferred length-tracking view came
  // back fixed at its length, and the other two threw a TypeError
  const VIEWS =
    'function tracking() { var b = new ArrayBuffer(16, { maxByteLength: 64 }); return [new Uint8Array(b), new DataView(b), new Uint8Array(b, 0, 8)]; }' +
    'function grown(vs) { vs[0].buffer.resize(32); return vs.map(function (v) { return v.byteLength; }).join(","); }' +
    'function refused(f) { try { f(); return "taken"; } catch (e) { return e.name; } }';
  const logs = await page(
    '<script>' +
      VIEWS +
      'var oob = new ArrayBuffer(16, { maxByteLength: 64 }); var ta = new Uint8Array(oob, 8); var dv = new DataView(oob, 8); oob.resize(0);' +
      'var gone = new ArrayBuffer(4); structuredClone(gone, { transfer: [gone] });' +
      'console.log("here " + grown(structuredClone(tracking())) + " " + [function () { structuredClone(ta); }, function () { structuredClone(dv); }, function () { structuredClone(gone, { transfer: [gone] }); }].map(refused).join(","));' +
      'var w = new Worker("worker.js");' +
      'w.onmessage = function (e) { console.log("back " + grown(e.data)); console.log("done"); };' +
      'var sent = tracking(); w.postMessage(sent, [sent[0].buffer]);' +
      'console.log("sent " + sent[0].buffer.byteLength + " " + refused(function () { w.postMessage(ta); }));' +
      '</script>',
    {
      'worker.js': 'self.onmessage = function (e) { postMessage(e.data); };',
    },
  );
  const want = '32,32,8';
  // `ArrayBuffer.prototype.transfer` is Node 21's: on Node 20 nothing
  // detaches a page's buffer, so a transferred one is a copy
  const detaches = 'transfer' in ArrayBuffer.prototype;
  assert.deepEqual(logs, [
    `here ${want} DataCloneError,DataCloneError,${detaches ? 'DataCloneError' : 'taken'}`,
    `sent ${detaches ? 0 : 16} DataCloneError`,
    `back ${want}`,
    'done',
  ]);
});

test('an Error and a DOMException keep their kind, name and message, cloned here and sent to a worker', async () => {
  // a DOMException's message is its prototype's getter's, never its own
  const SAID =
    'function said(e) { return [Object.getPrototypeOf(e) === (e instanceof DOMException ? DOMException : self[e.name]).prototype, e.name, e instanceof DOMException || e.hasOwnProperty("message") ? e.message : "-"].join(","); }';
  const logs = await page(
    '<script>' +
      SAID +
      'var all = [Error(), new TypeError("t"), new DOMException("d", "AbortError")];' +
      'console.log("here " + all.map(function (e) { return said(structuredClone(e)); }).join(";"));' +
      'var w = new Worker("worker.js");' +
      'w.onmessage = function (e) { console.log("back " + e.data.map(said).join(";")); console.log("done"); };' +
      'w.postMessage(all);' +
      '</script>',
    { 'worker.js': 'self.onmessage = function (e) { postMessage(e.data); };' },
  );
  const want = 'true,Error,-;true,TypeError,t;true,AbortError,d';
  assert.deepEqual(logs, [`here ${want}`, `back ${want}`, 'done']);
});

test('a message a worker posts reaches no setter a page put on Object.prototype, however many entries its objects and arrays have', async () => {
  // a setter for '10' and one for '11', as WPT's
  // bindings-inject-keys-bypass puts one: the serializer appended each
  // object's and array's eleventh entry with `push`, which reached it
  const SETTERS =
    'var reached = [];' +
    '["10", "11"].forEach(function (k) { Object.defineProperty(Object.prototype, k, { configurable: true, set: function () { reached.push(k); } }); });' +
    'var big = {}; for (var i = 0; i < 12; i++) big["k" + i] = i;' +
    'var list = []; for (var j = 0; j < 12; j++) Object.defineProperty(list, j, { value: j, writable: true, enumerable: true, configurable: true });';
  const SAID =
    'function said(d) { return Object.keys(d.big).length + "," + d.list.length + "," + d.list.hasOwnProperty(11) + "," + d.list[11]; }';
  const logs = await page(
    '<script>' +
      SAID +
      'var w = new Worker("worker.js");' +
      'var n = 0; w.onmessage = function (e) { console.log("back " + (n++ ? e.data.reached + " " : "") + said(e.data)); if (n === 2) console.log("done"); };' +
      '</script>',
    {
      'worker.js':
        SETTERS +
        'postMessage({ big: big, list: list, reached: "" });' +
        'postMessage({ big: big, list: list, reached: reached.join("") || "none" });',
    },
  );
  // the second message says what the first reached
  assert.deepEqual(logs, [
    'back 12,12,true,11',
    'back none 12,12,true,11',
    'done',
  ]);
});

test('a transfer list is checked before the message is serialized, and what it gave up after', async () => {
  const logs = await page(
    '<script>' +
      'function tried(f) { try { f(); return "ok"; } catch (e) { return e.name + (e === boom ? "!" : ""); } }' +
      'var boom = new Error("boom"), getter = { get x() { throw boom; } };' +
      'var b = new ArrayBuffer(1), p = new MessageChannel().port1;' +
      'console.log([' +
      ' tried(function () { postMessage(getter, "*", [document]); }),' +
      ' tried(function () { postMessage(getter, "*", [b, b]); }),' +
      ' tried(function () { postMessage(getter, "*", [new Blob()]); }),' +
      ' tried(function () { postMessage(null, "*", [p]); postMessage(getter, "*", [p]); }),' +
      // a buffer is detached by the runtime's transfer(), which Node 20
      // has not got: there it is never given up
      ' ArrayBuffer.prototype.transfer ? tried(function () { postMessage(null, "*", [b]); postMessage(null, "*", [b]); }) : "DataCloneError",' +
      ' tried(function () { var q = new MessageChannel().port1;' +
      '   postMessage({ get a() { postMessage(null, "*", [q]); } }, "*", [q]); })' +
      '].join());' +
      'console.log("done");' +
      '</script>',
  );
  assert.deepEqual(logs, [
    'DataCloneError,DataCloneError,DataCloneError,Error!,DataCloneError,DataCloneError',
    'done',
  ]);
});

test('a transfer list is a sequence as Web IDL converts one, a port is no page’s to make, a closed one is given up, and a started port tells its messages in the order they came', async () => {
  // WPT's webmessaging/with-ports/02x, with-options/null-transfer,
  // without-ports/025, message-channels/close and
  // Channel_postMessage_with_transfer_entangled
  const logs = await page(
    '<script>' +
      'function tried(f) { try { f(); return "ok"; } catch (e) { return e.name; } }' +
      'var c = new MessageChannel(), old = { 0: c.port1, length: 1 };' +
      'var r = [' +
      ' tried(function () { postMessage("", "*", null); }),' +
      ' tried(function () { postMessage("", "*", 1); }),' +
      ' tried(function () { postMessage("", "*", old); }),' +
      ' tried(function () { postMessage("", { transfer: null }); }),' +
      ' tried(function () { postMessage("", "*", [1]); }),' +
      ' tried(function () { postMessage("", "*", undefined); }),' +
      ' tried(function () { postMessage("", { transfer: undefined }); }),' +
      ' tried(function () { c.port1.postMessage("", 1); }),' +
      ' tried(function () { c.port1.postMessage("", { length: 1 }); }),' +
      ' tried(function () { c.port1.postMessage("", new Set()); }),' +
      ' tried(function () { structuredClone(1, { transfer: 5 }); }),' +
      ' tried(function () { new MessagePort(); })' +
      '];' +
      'var d = new MessageChannel(), e = new MessageChannel(); d.port1.close();' +
      'r.push(tried(function () { e.port1.postMessage(null, [d.port1]); }));' +
      'var a = new MessageChannel(), b = new MessageChannel(), got = [], sender;' +
      'function report() { if (got.length < 3) return;' +
      '  console.log(r.join() + "|" + got.join()); console.log("done"); }' +
      'a.port1.postMessage(1);' +
      'b.port1.postMessage("t", [a.port1]); b.port1.postMessage("t", [a.port2]);' +
      'b.port2.onmessage = function (ev) {' +
      '  if (!sender) { sender = ev.ports[0]; return; }' +
      '  sender.postMessage(2);' +
      '  ev.ports[0].onmessage = function (m) { got.push(m.data); report(); };' +
      '  sender.postMessage(3);' +
      '};' +
      '</script>',
  );
  assert.deepEqual(logs, [
    'TypeError,TypeError,TypeError,TypeError,TypeError,ok,ok,TypeError,ok,ok,TypeError,TypeError,DataCloneError' +
      '|1,2,3',
    'done',
  ]);
});

// what each test page reads a transferred readable stream with: its chunks
// and its end, joined
const READ_ALL =
  'function readAll(rs) { var r = rs.getReader(), got = [];' +
  ' return (function step() { return r.read().then(function (o) {' +
  '  if (o.done) return got.join("+"); got.push(o.value); return step(); }); })(); }' +
  'function source() { return new ReadableStream({ start: function (c) { c.enqueue("a"); c.enqueue("b"); c.close(); } }); }';

test('a ReadableStream transferred here is a new one whose chunks come through a channel of its own, and the one transferred is locked; a locked or an untransferred stream is a DataCloneError', async () => {
  const logs = await page(
    '<script>' +
      READ_ALL +
      'function tried(f) { try { f(); return "ok"; } catch (e) { return e.name; } }' +
      'var rs = source(), copy = structuredClone(rs, { transfer: [rs] });' +
      'var locked = new ReadableStream(); locked.getReader();' +
      'console.log([copy !== rs, copy instanceof ReadableStream, rs.locked, copy.locked,' +
      ' tried(function () { structuredClone(locked, { transfer: [locked] }); }),' +
      ' tried(function () { structuredClone(rs, { transfer: [rs] }); }),' +
      ' tried(function () { structuredClone(new ReadableStream()); }),' +
      ' tried(function () { var t = new TransformStream(); structuredClone(t, { transfer: [t.writable, t] }); })].join());' +
      'addEventListener("message", function (e) {' +
      '  readAll(e.data).then(function (all) { console.log(all + " ports " + e.ports.length); console.log("done"); }); }, { once: true });' +
      'readAll(copy).then(function (all) { console.log(all); var other = source(); postMessage(other, "*", [other]); });' +
      '</script>',
  );
  assert.deepEqual(logs, [
    'true,true,true,false,DataCloneError,DataCloneError,DataCloneError,DataCloneError',
    'a+b',
    'a+b ports 0',
    'done',
  ]);
});

test('a ReadableStream, a WritableStream and a TransformStream transferred to a worker carry their chunks across its thread', async () => {
  const logs = await page(
    '<script>' +
      READ_ALL +
      'var w = new Worker("worker.js"), sunk = [];' +
      'var sink = new WritableStream({ write: function (chunk) { sunk.push(chunk); }, close: function () { console.log("sunk " + sunk.join("+")); } });' +
      'var ts = new TransformStream({ transform: function (chunk, c) { c.enqueue(chunk.toUpperCase()); } });' +
      'var got = 0;' +
      'w.onmessage = function (e) {' +
      '  console.log(e.data);' +
      '  if (++got === 2) console.log("done");' +
      '};' +
      'var rs = source();' +
      'w.postMessage({ rs: rs, sink: sink, ts: ts }, [rs, sink, ts]);' +
      'console.log("locked " + [rs.locked, sink.locked, ts.readable.locked, ts.writable.locked].join());' +
      '</script>',
    {
      'worker.js':
        READ_ALL +
        'self.onmessage = function (e) {' +
        '  var writer = e.data.sink.getWriter();' +
        '  writer.write(1); writer.write({ two: 2 }); writer.close();' +
        '  var tw = e.data.ts.writable.getWriter();' +
        '  tw.write("x"); tw.write("y"); tw.close();' +
        '  readAll(e.data.ts.readable).then(function (all) { postMessage("through " + all); });' +
        '  readAll(e.data.rs).then(function (all) { postMessage("worker read " + all); });' +
        '};',
    },
  );
  assert.equal(logs[0], 'locked true,true,true,true');
  assert.deepEqual(logs.slice(1).sort(), [
    'done',
    'sunk 1+[object Object]',
    'through X+Y',
    'worker read a+b',
  ]);
});

test('a chunk a transferred stream cannot clone errors both of its ends with a DataCloneError', async () => {
  const logs = await page(
    '<script>' +
      'var cancelled;' +
      'var rs = new ReadableStream({ start: function (c) { c.enqueue(function () {}); }, cancel: function (r) { cancelled = r; } });' +
      'var copy = structuredClone(rs, { transfer: [rs] });' +
      'copy.getReader().read().then(function () { console.log("read"); }, function (e) {' +
      '  setTimeout(function () { console.log(e.name + " " + (cancelled && cancelled.name)); console.log("done"); }, 0); });' +
      '</script>',
  );
  assert.deepEqual(logs, ['DataCloneError DataCloneError', 'done']);
});

test("a stream transferred to a same-origin frame's realm, and one it transfers back, carry their chunks between the two", async () => {
  const frame = (
    '<script>' +
    READ_ALL +
    'onmessage = function (e) {' +
    '  var own = e.data instanceof ReadableStream;' +
    '  readAll(e.data).then(function (all) {' +
    '    parent.postMessage("frame read " + all + " " + own, "*");' +
    '    var back = new ReadableStream({ start: function (c) { c.enqueue("z"); c.close(); } });' +
    '    parent.postMessage(back, "*", [back]);' +
    '  });' +
    '};' +
    '</script>'
  ).replace(/"/g, '&quot;');
  const s = await scriptedPage(
    `<iframe srcdoc="${frame}"></iframe><script>` +
      READ_ALL +
      'var f = document.querySelector("iframe");' +
      'addEventListener("message", function (e) {' +
      '  if (typeof e.data === "string") { console.log(e.data); return; }' +
      '  readAll(e.data).then(function (all) { console.log("from the frame " + all); });' +
      '});' +
      'f.onload = function () { var rs = source(); f.contentWindow.postMessage(rs, "*", [rs]); };' +
      '</script>',
    15000,
  );
  assert.equal(await s.until('frame read'), 'a+b true');
  assert.equal(await s.until('from the frame'), 'z');
});

/** A page of `https://app.test/` whose frames are answered by `frames`, by
 *  their URL; what it logs, and a wait for a line. */
async function framedPage(
  body: string,
  frames: Record<string, string>,
): Promise<{ until(prefix: string): Promise<string> }> {
  const logs: string[] = [];
  const scripts: HtmlScripts = {
    log: (level, text) => void logs.push(`${level}: ${text}`),
    fetch: async (request) => {
      const url = request.url.split('#')[0];
      const frame = frames[url];
      return {
        url,
        status: frame === undefined ? 404 : 200,
        statusText: '',
        redirected: false,
        headers: [['content-type', 'text/html']],
        body: frame ?? 'missing',
      };
    },
  };
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${body}</body></html>`,
      partial: false,
      baseUrl: 'https://app.test/',
      scripts,
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return {
    async until(prefix) {
      const end = Date.now() + 15000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix}`));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix}`.length).trim();
    },
  };
}

test("a stream posted to another origin's frame hands it its chunks as copies, and nothing of the realm that sent it, whatever builtins the frame replaced", async () => {
  // The frame replaces every builtin the facade keeps its tables with, and
  // looks at every object it is handed or can climb to from the stream,
  // its reader, its results and its chunks for the sender's secret and its
  // document. The control: a plain message carrying the secret as data is
  // let through, and seen.
  const frame = `<!doctype html><script>
    const hits = [];
    const look = (o) => {
      try {
        if (o === null || (typeof o !== 'object' && typeof o !== 'function')) return;
        if (o === window) return;
        if (o.secret === 'victim-secret') hits.push('global');
        if (o.title === 'victim-title') hits.push('document');
        if (o.document && o.document.title === 'victim-title') hits.push('window');
      } catch (e) {}
    };
    for (const [proto, name] of [
      [Map.prototype, 'get'], [Map.prototype, 'set'],
      [WeakMap.prototype, 'get'], [WeakMap.prototype, 'set'],
      [Set.prototype, 'has'], [Set.prototype, 'add'],
    ]) {
      const real = proto[name];
      proto[name] = function (k, v) { look(this); look(k); look(v); return real.apply(this, arguments); };
    }
    onmessage = (e) => {
      if (!(e.data instanceof ReadableStream)) {
        parent.postMessage('control ' + e.data.secret, '*');
        return;
      }
      const rs = e.data;
      look(e.source);
      look(rs.constructor.constructor('return this')());
      const reader = rs.getReader();
      const got = [];
      const step = () => reader.read().then((r) => {
        look(r); look(r.value); look(r.value && r.value.inner);
        if (r.done) {
          parent.postMessage('read ' + JSON.stringify(got) + ' own ' + (rs.constructor === ReadableStream) + ' hits ' + hits.join(), '*');
          return;
        }
        got.push(r.value);
        step();
      });
      step();
    };
  </script>`;
  const s = await framedPage(
    `<iframe src="https://other.test/frame"></iframe><script>
      window.secret = 'victim-secret';
      document.title = 'victim-title';
      addEventListener('message', (e) => console.log(String(e.data)));
      const f = document.querySelector('iframe');
      f.onload = () => {
        f.contentWindow.postMessage({ secret: 'victim-secret' }, '*');
        const rs = new ReadableStream({ start(c) {
          c.enqueue({ n: 1, inner: { s: 'x' }, page: window.secret });
          c.enqueue('b');
          c.close();
        } });
        f.contentWindow.postMessage(rs, '*', [rs]);
      };
    </script>`,
    { 'https://other.test/frame': frame },
  );
  assert.equal(await s.until('control'), 'victim-secret');
  assert.equal(
    await s.until('read'),
    '[{"n":1,"inner":{"s":"x"},"page":"victim-secret"},"b"] own true hits',
  );
});

test("a clone tag is one kind's alone: the reader of what crosses a thread has no case twice", async () => {
  // a tag a second kind takes is read as whichever case comes first, as an
  // encoded frame was read as a transferred stream when both were 'W'
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(
    new URL('../../src/html/scripts/dom.ts', import.meta.url),
    'utf8',
  );
  const start = source.indexOf('  const remake = (');
  assert.ok(start > 0, 'no remake in dom.ts');
  const end = source.indexOf('\n  };\n', start);
  const cases = [
    ...source.slice(start, end).matchAll(/^ {8}case '([^']+)':/gm),
  ].map((m) => m[1]);
  assert.ok(cases.length > 10, `only ${cases.length} cases found`);
  const twice = cases.filter((c, i) => cases.indexOf(c) !== i);
  assert.deepEqual(twice, []);
});

test("a FileList goes to a worker, and a body's blob() is of its MIME type in the case it was sent in, cloned or posted, where a page's own is in lower case", async () => {
  // WPT's structured-clone/shared.html and mimesniff/mime-types/parsing
  const logs = await page(
    '<input type="file" id="f"><script>' +
      '(async function () {' +
      'var of = function (t) { return new Response("x", { headers: { "content-type": t } }).blob(); };' +
      'var odd = await of("Text/HTML;Charset=GBK;x");' +
      'console.log([odd.type, structuredClone(odd).type, (await of("text/plain;a=b(")).type, (await of("nope")).type].join("|"));' +
      'console.log([new Blob([], { type: "Nope" }).type, odd.slice(0, 1, "Te(xt").type].join("|"));' +
      'var d = new DataTransfer(); d.items.add(new File(["hey"], "a.txt", { type: "text/plain" }));' +
      'document.getElementById("f").files = d.files;' +
      'var w = new Worker("worker.js");' +
      'w.onmessage = function (e) { console.log("back " + e.data); console.log("done"); };' +
      'w.postMessage([document.getElementById("f").files, odd]); })();' +
      '</script>',
    {
      'worker.js':
        'self.onmessage = function (e) { var l = e.data[0];' +
        'l[0].text().then(function (t) { postMessage([l instanceof FileList, l.length, l[0].name, t, e.data[1].type].join(",")); }); };',
    },
  );
  assert.deepEqual(logs, [
    'text/html;charset=GBK|text/html;charset=GBK|text/plain;a="b("|',
    'nope|te(xt',
    'back true,1,a.txt,hey,text/html;charset=GBK',
    'done',
  ]);
});
