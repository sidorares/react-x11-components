// `<Html scripts>`' WebTransport (`src/html/scripts/webtransport.ts`, the
// host's half in `transports.ts`): a page's sessions, datagrams and streams,
// carried over the `webTransport` seam, which a fake server answers here
// (`../fake-transport.ts`), as CI runs no QUIC server. WPT's own tests run
// against a real one through `scripts/conformance/interop.ts`.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { NO_WEBTRANSPORT, badPort } from '../../src/html/transport.js';
import type { HtmlWebTransport } from '../../src/html/transport.js';
import { FakeTransport } from '../fake-transport.js';
import type { FakeServer } from '../fake-transport.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/page.html';

/** A page whose scripts run, over `webTransport`: what it logs, and a wait
 *  for a log line that starts with `done`. */
async function page(
  script: string,
  webTransport?: HtmlWebTransport,
  url = PAGE,
): Promise<{ logs: string[]; until(prefix: string): Promise<string> }> {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><head></head><body><p id="out"></p><script>${script}</script></body></html>`,
      partial: false,
      baseUrl: url,
      scripts: {
        ...(webTransport ? { webTransport } : {}),
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    FONTS ? { width: 200, height: 100, fonts: FONTS } : { backend: 'mock' },
  );
  return {
    logs,
    async until(prefix) {
      const end = Date.now() + 5000;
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

/** What a page's helpers are: `log(...)` to the console, joined by `|`. */
const LOG =
  'function log() { console.log([].slice.call(arguments).join("|")); }';

test('with no network, a session fails as a browser’s does, and what the page is handed is its own', async () => {
  const p = await page(
    LOG +
      'var reach = "return typeof process + typeof require";' +
      'var wt = new WebTransport("https://wt.test:4433/echo");' +
      'var first;' +
      'wt.ready.catch(function (e) { first = e;' +
      '  log("ready", e.name, e instanceof WebTransportError, e instanceof DOMException, e.source, e.streamErrorCode, e.constructor.constructor(reach)());' +
      '  return wt.closed; }).catch(function (e) { log("closed", e === first, wt.reliability);' +
      '  return wt.createBidirectionalStream(); }).catch(function (e) { log("stream", e.name, e.constructor.constructor(reach)());' +
      '  return wt.getStats(); }).catch(function (e) { log("stats", e.name); });',
  );
  assert.equal(
    await p.until('ready|'),
    'WebTransportError|true|true|session||undefinedundefined',
  );
  assert.equal(await p.until('closed|'), 'true|pending');
  assert.equal(
    await p.until('stream|'),
    'InvalidStateError|undefinedundefined',
  );
  assert.equal(await p.until('stats|'), 'InvalidStateError');
  assert.ok(NO_WEBTRANSPORT, 'the default seam is exported');
});

test('the constructor refuses what is no WebTransport URL, and protocols a header cannot carry', async () => {
  const p = await page(
    LOG +
      'var out = [];' +
      'function tryIt(url, options) { try { new WebTransport(url, options); out.push("ok"); } catch (e) { out.push(e.name); } }' +
      'tryIt(""); tryIt("no-scheme"); tryIt("http://wt.test/"); tryIt("https:///");' +
      'tryIt("https://wt.test/#frag"); tryIt("https://wt.test:999999/");' +
      'tryIt("https://wt.test/", { protocols: [""] }); tryIt("https://wt.test/", { protocols: ["a", "a"] });' +
      'tryIt("https://wt.test/", { protocols: ["\\u8aa4"] }); tryIt("https://wt.test/", { protocols: ["a\\nb"] });' +
      'tryIt("https://wt.test/", { protocols: ["a\\"b", "c"] });' +
      'tryIt("https://wt.test/", { congestionControl: "fast" });' +
      'tryIt("https://wt.test/", { anticipatedConcurrentIncomingBidirectionalStreams: 70000 });' +
      'tryIt("https://wt.test/", { allowPooling: true, serverCertificateHashes: [{ algorithm: "sha-256", value: new Uint8Array(32) }] });' +
      'tryIt("https://wt.test/", { headers: { "Wt-AVAILABLE-protocols": "a" } });' +
      'log("done", out.join(","), WebTransport.length, typeof WebTransport.supportsReliableOnly);',
  );
  assert.equal(
    await p.until('done|'),
    [
      'SyntaxError,SyntaxError,SyntaxError,SyntaxError,SyntaxError,SyntaxError',
      'SyntaxError,SyntaxError,SyntaxError,SyntaxError,ok,TypeError,TypeError',
      'NotSupportedError,TypeError|1|boolean',
    ].join(','),
  );
});

/** A server that establishes every session and echoes what it is sent. */
function echoing(choose = ''): FakeTransport {
  return new FakeTransport((server) => {
    server.echoDatagrams = true;
    server.echoStreams = true;
    server.accept(choose);
  });
}

test('a session is established with what the page asked for, its origin and headers on the CONNECT', async () => {
  const transport = echoing('b');
  const p = await page(
    LOG +
      'var wt = new WebTransport("https://wt.test:4433/echo?x=1", { protocols: ["a", "b"], headers: { "x-trace": "7", cookie: "no" }, congestionControl: "low-latency" });' +
      'log("before", wt.reliability, wt.protocol, wt.congestionControl);' +
      'wt.ready.then(function () { log("ready", wt.reliability, wt.protocol, wt.congestionControl); });',
    transport,
  );
  assert.equal(await p.until('before|'), 'pending||low-latency');
  assert.equal(await p.until('ready|'), 'supports-unreliable|b|low-latency');
  const request = transport.servers[0].request;
  assert.equal(request.url, 'https://wt.test:4433/echo?x=1');
  assert.equal(request.origin, 'https://example.test');
  assert.deepEqual(request.protocols, ['a', 'b']);
  // a cookie is the browser's to send, never the page's
  assert.deepEqual(request.headers, [['x-trace', '7']]);
});

test('a port no browser connects to is refused before anything is asked of the seam', async () => {
  const transport = echoing();
  const p = await page(
    LOG +
      'new WebTransport("https://wt.test:0/").ready.catch(function (e) { log("refused", e.name, e.source); });',
    transport,
  );
  assert.equal(await p.until('refused|'), 'WebTransportError|session');
  assert.equal(transport.servers.length, 0);
  assert.equal(badPort('https://wt.test/'), false);
  assert.equal(badPort('https://wt.test:25/'), true);
});

test('datagrams are written and read, into the reader’s own buffer where it brings one, and a writer is held back while the queue is full', async () => {
  const transport = echoing();
  const p = await page(
    LOG +
      'var wt = new WebTransport("https://wt.test/echo", { datagramsReadableType: "bytes" });' +
      'var dg = wt.datagrams;' +
      'log("sizes", dg.maxDatagramSize, dg.incomingMaxAge, dg.outgoingMaxBufferedDatagrams >= 1);' +
      'dg.incomingMaxBufferedDatagrams = -1; var wrapped = dg.incomingMaxBufferedDatagrams; dg.incomingMaxBufferedDatagrams = NaN;' +
      'var refused = []; try { dg.incomingMaxAge = -1; } catch (e) { refused.push(e.name); }' +
      'dg.outgoingMaxAge = 0; log("setters", wrapped, dg.incomingMaxBufferedDatagrams, refused, dg.outgoingMaxAge);' +
      'wt.ready.then(async function () {' +
      '  log("max", dg.maxDatagramSize);' +
      '  var writer = dg.createWritable().getWriter();' +
      '  await writer.write(new Uint8Array([1, 2, 3]));' +
      '  var reader = dg.readable.getReader({ mode: "byob" });' +
      '  var got = await reader.read(new Uint8Array(8));' +
      '  log("byob", Array.from(got.value).join(","), got.value.buffer.byteLength);' +
      '  await writer.write(new Uint8Array(5000));' +
      '  dg.outgoingMaxBufferedDatagrams = 2;' +
      '  writer.write(new Uint8Array([9])); var held = false; writer.write(new Uint8Array([10]));' +
      '  writer.ready.then(function () { held = true; });' +
      '  for (var i = 0; i < 10; i++) await Promise.resolve();' +
      '  log("held", held); await writer.ready; log("released");' +
      '  try { await writer.write("text"); } catch (e) { log("bad", e.name); }' +
      '});',
    transport,
  );
  assert.equal(await p.until('sizes|'), '1024||true');
  assert.equal(await p.until('setters|'), '4294967295|1|RangeError|');
  assert.equal(await p.until('max|'), '1200');
  assert.equal(await p.until('byob|'), '1,2,3|8');
  assert.equal(await p.until('held|'), 'false');
  await p.until('released');
  assert.equal(await p.until('bad|'), 'TypeError');
  const server = transport.servers[0];
  // sent a task after they were written, as a browser's are
  for (let i = 0; server.datagrams.length < 3 && i < 100; i++) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  // the 5000 bytes were larger than the session takes: dropped, not sent
  assert.deepEqual(
    server.datagrams.map((d) => Array.from(d).join(',')),
    ['1,2,3', '9', '10'],
  );
});

test('a datagram larger than a reader’s buffer errors its stream with a RangeError', async () => {
  const transport = new FakeTransport((server) => {
    server.accept();
    setTimeout(() => server.datagram(new Uint8Array(10)), 20);
  });
  const p = await page(
    LOG +
      'var wt = new WebTransport("https://wt.test/", { datagramsReadableType: "bytes" });' +
      'var reader = wt.datagrams.readable.getReader({ mode: "byob" });' +
      'reader.read(new Uint8Array(1)).catch(function (e) { log("read", e.name); });' +
      'try { new WebTransport("https://wt.test/").datagrams.readable.getReader({ mode: "byob" }); } catch (e) { log("default", e.name); }',
    transport,
  );
  assert.equal(await p.until('default|'), 'TypeError');
  assert.equal(await p.until('read|'), 'RangeError');
});

test('streams carry bytes both ways, the server’s arrive as incoming streams, and what each side ends is ended', async () => {
  let incoming: FakeServer | null = null;
  const transport = new FakeTransport((server) => {
    server.echoStreams = true;
    server.accept();
    incoming = server;
  });
  const p = await page(
    LOG +
      'var wt = new WebTransport("https://wt.test/");' +
      'async function text(readable) { var t = ""; var d = new TextDecoder();' +
      '  for await (var chunk of readable) t += d.decode(chunk, { stream: true }); return t; }' +
      'wt.createBidirectionalStream({ sendOrder: 3 }).then(async function (bidi) {' +
      '  log("kinds", bidi instanceof WebTransportBidirectionalStream, bidi.readable instanceof WebTransportReceiveStream, bidi.writable instanceof WebTransportSendStream, bidi.writable.sendOrder);' +
      '  var writer = bidi.writable.getWriter();' +
      '  log("writer", writer instanceof WebTransportWriter, writer instanceof WritableStreamDefaultWriter);' +
      '  await writer.write(new TextEncoder().encode("hello "));' +
      '  await writer.write(new TextEncoder().encode("world"));' +
      '  bidi.writable.sendOrder = null;' +
      '  await writer.close();' +
      '  log("echo", await text(bidi.readable));' +
      '  var uni = await wt.createUnidirectionalStream();' +
      '  var w = uni.getWriter(); await w.write(new Uint8Array([7])); await w.close(); log("uni sent");' +
      '  var r = wt.incomingUnidirectionalStreams.getReader(); var s = (await r.read()).value;' +
      '  var buffer = new ArrayBuffer(4); var byob = s.getReader({ mode: "byob" });' +
      '  var got = await byob.read(new Uint8Array(buffer, 0, 4));' +
      '  log("incoming", Array.from(got.value).join(","), (await byob.read(new Uint8Array(4))).done);' +
      '}).catch(function (e) { log("failed", e); });',
    transport,
  );
  assert.equal(await p.until('kinds|'), 'true|true|true|3');
  assert.equal(await p.until('writer|'), 'true|true');
  assert.equal(await p.until('echo|'), 'hello world');
  await p.until('uni sent');
  const server = incoming as unknown as FakeServer;
  assert.equal(server.streams.length, 2);
  assert.equal(server.streams[0].priority.sendOrder, 0);
  assert.deepEqual(Array.from(server.streams[1].received[0]), [7]);
  assert.equal(server.streams[1].finished, true);
  const fromServer = server.open(false);
  fromServer.send(new Uint8Array([4, 5, 6]));
  fromServer.end();
  assert.equal(await p.until('incoming|'), '4,5,6|true');
});

test('a reset and a stop carry the page’s codes, and the server’s reach the page as its own errors', async () => {
  let server: FakeServer | null = null;
  const transport = new FakeTransport((s) => {
    s.accept();
    server = s;
  });
  const p = await page(
    LOG +
      'var reach = "return typeof process";' +
      'var wt = new WebTransport("https://wt.test/");' +
      'var kept = {};' +
      'wt.ready.then(async function () {' +
      '  var a = await wt.createBidirectionalStream();' +
      '  await a.writable.abort(new WebTransportError({ streamErrorCode: 139 }));' +
      '  await a.readable.cancel(new WebTransportError("", { streamErrorCode: 52 }));' +
      '  var b = await wt.createBidirectionalStream(); kept.b = b;' +
      '  var w = b.writable.getWriter(); await w.write(new Uint8Array([1]));' +
      '  var c = await wt.createUnidirectionalStream(); var cw = c.getWriter(); await cw.write(new Uint8Array(64)); var closing = cw.close();' +
      '  var e = new WebTransportError({ streamErrorCode: 134 }); var aborting = cw.abort(e);' +
      '  closing.catch(function (x) { log("close aborted", x === e); }); aborting.catch(function (x) { log("abort", x === e); });' +
      '  log("opened");' +
      '  b.readable.getReader().closed.catch(function (x) { log("reset", x.name, x.source, x.streamErrorCode, x.constructor.constructor(reach)()); });' +
      '  w.closed.catch(function (x) { log("stopped", x.name, x.source, x.streamErrorCode); });' +
      '});',
    transport,
  );
  await p.until('opened');
  const s = server as unknown as FakeServer;
  assert.equal(s.streams[0].resetCode, 139);
  assert.equal(s.streams[0].stopCode, 52);
  assert.equal(await p.until('close aborted|'), 'true');
  assert.equal(await p.until('abort|'), 'true');
  assert.equal(s.streams[2].resetCode, 134);
  // the close the abort overtook in its task is no FIN of the seam's: the
  // stream ends in RESET_STREAM alone
  assert.equal(s.streams[2].finished, false);
  s.streams[1].serverReset(4294967295);
  s.streams[1].serverStop(0);
  assert.equal(
    await p.until('reset|'),
    'WebTransportError|stream|4294967295|undefined',
  );
  assert.equal(await p.until('stopped|'), 'WebTransportError|stream|0');
});

test('close() sends its code and a reason cut to 1024 bytes, and `closed` has the whole of it', async () => {
  const transport = echoing();
  const p = await page(
    LOG +
      'var wt = new WebTransport("https://wt.test/");' +
      'var reason = "\\u3042".repeat(400);' +
      'wt.ready.then(async function () {' +
      '  var bidi = await wt.createBidirectionalStream();' +
      '  var reader = bidi.readable.getReader();' +
      '  wt.close({ closeCode: 11, reason: reason });' +
      '  var info = await wt.closed;' +
      '  log("closed", info.closeCode, info.reason === reason);' +
      '  reader.closed.catch(function (e) { log("stream", e.name); });' +
      '  wt.createUnidirectionalStream().catch(function (e) { log("after", e.name); });' +
      '  log("stats", typeof (await wt.getStats()).datagrams);' +
      '});',
    transport,
  );
  assert.equal(await p.until('closed|'), '11|true');
  assert.equal(await p.until('stream|'), 'AbortError');
  assert.equal(await p.until('after|'), 'InvalidStateError');
  assert.equal(await p.until('stats|'), 'object');
  const sent = transport.servers[0].closedWith!;
  assert.equal(sent.closeCode, 11);
  assert.equal(new TextEncoder().encode(sent.reason).length, 1023);
});

test('a session the server closes resolves `closed` with its code, one it loses rejects it, and draining is told', async () => {
  const transport = new FakeTransport((server) => {
    const path = new URL(server.request.url).pathname;
    // a drain told before the session is established, as a server's drain
    // in the flight of its response reaches the page, is kept for it
    if (path === '/early') server.drain();
    server.accept();
    setTimeout(() => {
      if (path === '/close') server.close(32, 'abc');
      else if (path === '/drain') server.drain();
      else server.fail('The connection was lost.');
    }, 20);
  });
  const p = await page(
    LOG +
      'var a = new WebTransport("https://wt.test/close");' +
      'a.closed.then(function (i) { log("closed", i.closeCode, i.reason); });' +
      'var b = new WebTransport("https://wt.test/lost");' +
      'b.ready.then(function () { return b.closed; }).catch(function (e) { log("lost", e.name, e.source, e.message); });' +
      'b.incomingBidirectionalStreams.getReader().closed.catch(function (e) { log("incoming", e.name); });' +
      'var c = new WebTransport("https://wt.test/drain");' +
      'c.draining.then(function () { log("draining"); });' +
      'var d = new WebTransport("https://wt.test/early");' +
      'd.draining.then(function () { log("early drain"); });' +
      // closed without a drain, `draining` stays pending
      'var drained = "pending"; a.draining.then(function () { drained = "settled"; });' +
      'a.closed.then(function () { setTimeout(function () { log("a draining", drained); }, 50); });',
    transport,
  );
  assert.equal(await p.until('closed|'), '32|abc');
  assert.equal(
    await p.until('lost|'),
    'WebTransportError|session|The connection was lost.',
  );
  assert.equal(await p.until('incoming|'), 'WebTransportError');
  await p.until('draining');
  await p.until('early drain');
  assert.equal(await p.until('a draining|'), 'pending');
});

test('stats come from the connection, with the datagrams’ own beside them, and a send group reaches the seam as a number', async () => {
  const transport = echoing();
  const p = await page(
    LOG +
      'var wt = new WebTransport("https://wt.test/");' +
      'wt.getStats().then(function (s) {' +
      '  log("stats", s.smoothedRtt, s.minRtt, String(s.estimatedSendRate), s.atSendCapacity, JSON.stringify(s.datagrams), "lostOutgoing" in s.datagrams);' +
      '  var g = wt.createSendGroup(); log("group", g instanceof WebTransportSendGroup);' +
      '  return wt.createBidirectionalStream({ sendGroup: g, sendOrder: 2 }).then(function (b) {' +
      '    log("in group", b.writable.sendGroup === g); return g.getStats(); });' +
      '}).then(function (gs) { log("group stats", gs.bytesWritten); });' +
      'try { new WebTransport("https://wt.test/").createBidirectionalStream({ sendGroup: {} }).catch(function (e) { log("not a group", e.name); }); } catch (e) {}',
    transport,
  );
  assert.equal(
    await p.until('stats|'),
    '1.5|1|null|false|{"droppedIncoming":0,"expiredIncoming":0,"expiredOutgoing":0}|false',
  );
  assert.equal(await p.until('group|'), 'true');
  assert.equal(await p.until('in group|'), 'true');
  assert.equal(await p.until('group stats|'), '0');
  assert.equal(await p.until('not a group|'), 'TypeError');
  assert.equal(transport.servers[0].streams[0].priority.sendGroup, 1);
  assert.equal(transport.servers[0].streams[0].priority.sendOrder, 2);
});

test('responseHeaders is null until the session is established, then the server’s answer, immutable, without its cookies or wt-protocol', async () => {
  const transport = new FakeTransport((server) =>
    server.accept('b', [
      [':status', '200'],
      ['X-Test-Header', 'hello'],
      ['set-cookie', 'probe=1'],
      ['Set-Cookie2', 'probe=2'],
      ['wt-protocol', '"b"'],
      ['x-dup', 'one'],
      ['x-dup', 'two'],
      ['bad name', 'dropped'],
    ]),
  );
  const p = await page(
    LOG +
      'var wt = new WebTransport("https://wt.test/", { protocols: ["a", "b"] });' +
      'log("before", String(wt.responseHeaders));' +
      'function threw(fn) { try { fn(); return "none"; } catch (e) { return e.name; } }' +
      'wt.ready.then(function () { var h = wt.responseHeaders;' +
      '  log("ready", wt.protocol, h instanceof Headers, h === wt.responseHeaders, JSON.stringify(Array.from(h)));' +
      '  log("changes", threw(function () { h.set("x-test-header", "x"); }), threw(function () { h.append("x-new", "y"); }), threw(function () { h.delete("x-test-header"); }), h.get("x-test-header"), h.has("x-new"));' +
      '  log("realm", h.constructor.constructor("return typeof process")());' +
      '});',
    transport,
  );
  assert.equal(await p.until('before|'), 'null');
  assert.equal(
    await p.until('ready|'),
    'b|true|true|[["x-dup","one, two"],["x-test-header","hello"]]',
  );
  assert.equal(
    await p.until('changes|'),
    'TypeError|TypeError|TypeError|hello|false',
  );
  assert.equal(await p.until('realm|'), 'undefined');
});

test('exportKeyingMaterial checks its arguments as Web IDL and the spec have it, waits for a session being established, and is the session’s own', async () => {
  const transport = new FakeTransport((server) => {
    if (!server.request.url.endsWith('/never')) server.accept();
  });
  const p = await page(
    LOG +
      'var enc = new TextEncoder(); var L = enc.encode("label"), C = enc.encode("context");' +
      'function hex(b) { return Array.from(b, function (x) { return (x + 256).toString(16).slice(1); }).join(""); }' +
      'function why(p) { return p.then(function (b) { return "resolved " + b.byteLength; }, function (e) { return e.name; }); }' +
      'var wt = new WebTransport("https://wt.test/");' +
      // while connecting
      'var early = wt.exportKeyingMaterial(L, C, 32);' +
      'Promise.all([why(wt.exportKeyingMaterial()), why(wt.exportKeyingMaterial(L)), why(wt.exportKeyingMaterial(L, C)),' +
      '  why(wt.exportKeyingMaterial("label", C, 32)), why(wt.exportKeyingMaterial(L, {}, 32)),' +
      '  why(wt.exportKeyingMaterial(new Uint8Array(256), C, 32)), why(wt.exportKeyingMaterial(L, new Uint8Array(256), 32)),' +
      '  why(wt.exportKeyingMaterial(L, C, 0)), why(wt.exportKeyingMaterial(L, C, 4097)), why(wt.exportKeyingMaterial(L, C, -1)),' +
      '  why(wt.exportKeyingMaterial(new Uint8Array(255), new Uint8Array(255), 4096)), why(wt.exportKeyingMaterial(new ArrayBuffer(0), new DataView(new ArrayBuffer(0)), 1))' +
      ']).then(function (r) { log("arguments", r.join(",")); });' +
      'early.then(async function (b) {' +
      '  log("early", wt.responseHeaders !== null, b instanceof Uint8Array, b.byteLength, b.constructor.constructor("return typeof process")());' +
      '  var big = new Uint8Array(L.byteLength + 4); big.set(L, 2);' +
      '  var offset = await wt.exportKeyingMaterial(new Uint8Array(big.buffer, 2, L.byteLength), C.buffer, 32);' +
      '  var again = await wt.exportKeyingMaterial(L, C, 32);' +
      '  var other = await wt.exportKeyingMaterial(enc.encode("other"), C, 32);' +
      '  log("material", hex(b), hex(offset) === hex(b), hex(again) === hex(b), hex(other) !== hex(b), again !== b);' +
      '  wt.close(); await wt.closed;' +
      '  log("closed", await why(wt.exportKeyingMaterial(L, C, 32)));' +
      '});' +
      // one waiting for a session the page then closes
      'var never = new WebTransport("https://wt.test/never");' +
      'var waiting = why(never.exportKeyingMaterial(L, C, 8)); never.close();' +
      'waiting.then(function (r) { log("abandoned", r); });',
    transport,
  );
  assert.equal(
    await p.until('arguments|'),
    [
      'TypeError,TypeError,TypeError,TypeError,TypeError',
      'RangeError,RangeError,RangeError,RangeError,RangeError',
      'resolved 4096,resolved 1',
    ].join(','),
  );
  assert.equal(await p.until('early|'), 'true|true|32|undefined');
  const server = transport.servers[0];
  const label = new TextEncoder().encode('label');
  const context = new TextEncoder().encode('context');
  const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
  assert.equal(
    await p.until('material|'),
    `${hex(server.keyingMaterial(label, context, 32))}|true|true|true|true`,
  );
  assert.equal(await p.until('closed|'), 'InvalidStateError');
  assert.equal(await p.until('abandoned|'), 'InvalidStateError');
  // the view's own bytes reached the seam, and nothing the page refused did
  assert.deepEqual(
    server.exports.map((e) => [Buffer.from(e.label).toString(), e.length]),
    [
      ['label', 32],
      ['\u0000'.repeat(255), 4096],
      ['', 1],
      ['label', 32],
      ['label', 32],
      ['other', 32],
    ],
  );
});

test('a network that cannot export keying material is a NotSupportedError, in a page and in its worker', async () => {
  const fake = new FakeTransport((server) => server.accept());
  const transport: HtmlWebTransport = {
    connect(request, events) {
      const { exportKeyingMaterial: _, ...session } = fake.connect(
        request,
        events,
      );
      return session;
    },
  };
  const worker =
    'new WebTransport("https://wt.test/").exportKeyingMaterial(new Uint8Array(1), new Uint8Array(1), 8).catch(function (e) {' +
    '  postMessage(["worker", e.name, e instanceof DOMException].join("|")); });';
  const p = await page(
    LOG +
      'new WebTransport("https://wt.test/").exportKeyingMaterial(new Uint8Array(1), new Uint8Array(1), 8).catch(function (e) { log("page", e.name, e instanceof DOMException); });' +
      `var source = ${JSON.stringify(worker)};` +
      'var w = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));' +
      'w.onmessage = function (e) { log(e.data); };',
    transport,
  );
  assert.equal(await p.until('page|'), 'NotSupportedError|true');
  assert.equal(await p.until('worker|'), 'NotSupportedError|true');
});

test('a session is held to the document’s Content Security Policy, a <meta>’s, which stays once it is met', async () => {
  const transport = echoing();
  const p = await page(
    LOG +
      'function meta(policy) { var m = document.createElement("meta"); m.httpEquiv = "Content-Security-Policy"; m.content = policy; document.head.appendChild(m); return m; }' +
      'var allowed = meta("connect-src https://wt.test:4433");' +
      'new WebTransport("https://wt.test:4433/").ready.then(function () { log("allowed"); });' +
      'new WebTransport("https://other.test/").ready.catch(function (e) { log("other", e.name, e.source); });' +
      'meta("connect-src \'none\'"); document.head.lastChild.remove();' +
      'new WebTransport("https://wt.test:4433/").ready.catch(function (e) { log("none", e.name, e.source, e.streamErrorCode); });',
    transport,
  );
  await p.until('allowed');
  assert.equal(await p.until('other|'), 'WebTransportError|session');
  // the second policy was met before it was taken out, and still holds
  assert.equal(await p.until('none|'), 'WebTransportError|session|');
  assert.equal(transport.servers.length, 1);
  assert.ok(p.logs.some((l) => l.includes('Content Security Policy')));
});

test('a page served over plain http from elsewhere has no WebTransport, as Web IDL’s [SecureContext] has it', async () => {
  const p = await page(
    LOG + 'log("has", typeof WebTransport, typeof WebTransportError);',
    undefined,
    'http://example.test/page.html',
  );
  assert.equal(await p.until('has|'), 'undefined|undefined');
});

test('a worker’s sessions are carried across its thread over the page’s seam: datagrams, streams both ways, the server’s, stats, close', async () => {
  let server: FakeServer | null = null;
  const transport = new FakeTransport((s) => {
    s.echoDatagrams = true;
    s.echoStreams = true;
    s.accept('w', [
      ['x-from', 'server'],
      ['set-cookie', 'no'],
    ]);
    server = s;
    // a stream of the server's, as WPT's echo handler opens one with the
    // session: once it is established, where a 10 ms timer opened it, and
    // ran before the session's own 1 ms one wherever the test's polling had
    // a 10 ms timer armed a little earlier
    s.onReady = () => {
      const st = s.open(false);
      st.send(new TextEncoder().encode('from the server'));
      st.end();
    };
  });
  const worker =
    'function log() { postMessage([].slice.call(arguments).join("|")); }' +
    'var wt = new WebTransport("https://wt.test/worker?x");' +
    'wt.ready.then(async function () {' +
    '  log("ready", wt.protocol, wt.datagrams.maxDatagramSize, typeof WorkerGlobalScope);' +
    '  log("headers", JSON.stringify(Array.from(wt.responseHeaders)), wt.responseHeaders instanceof Headers);' +
    '  var k = await wt.exportKeyingMaterial(new TextEncoder().encode("w"), new Uint8Array(0), 16);' +
    '  log("keying", Array.from(k, function (x) { return (x + 256).toString(16).slice(1); }).join(""), k instanceof Uint8Array);' +
    '  var w = wt.datagrams.createWritable().getWriter(); await w.write(new Uint8Array([1, 2]));' +
    '  var got = await wt.datagrams.readable.getReader().read(); log("datagram", Array.from(got.value).join(","));' +
    '  var bidi = await wt.createBidirectionalStream({ sendOrder: 5 });' +
    '  var bw = bidi.writable.getWriter(); await bw.write(new TextEncoder().encode("echo me")); await bw.close();' +
    '  var r = bidi.readable.getReader({ mode: "byob" }); var text = ""; var d = new TextDecoder();' +
    '  for (;;) { var x = await r.read(new Uint8Array(3)); if (x.done) break; text += d.decode(x.value, { stream: true }); }' +
    '  log("echo", text);' +
    '  var incoming = (await wt.incomingUnidirectionalStreams.getReader().read()).value;' +
    '  var t = ""; for await (var c of incoming) t += new TextDecoder().decode(c); log("incoming", t);' +
    '  var stats = await wt.getStats(); log("stats", stats.smoothedRtt, typeof stats.datagrams);' +
    '  var g = wt.createSendGroup(); await wt.createUnidirectionalStream({ sendGroup: g });' +
    '  wt.close({ closeCode: 9, reason: "bye" }); log("closed", JSON.stringify(await wt.closed));' +
    '}).catch(function (e) { log("failed", e.name, e.message); });';
  const p = await page(
    LOG +
      `var source = ${JSON.stringify(worker)};` +
      'var w = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));' +
      'w.onmessage = function (e) { log("worker", e.data); };',
    transport,
  );
  assert.equal(await p.until('worker|ready|'), 'w|1200|function');
  assert.equal(await p.until('worker|headers|'), '[["x-from","server"]]|true');
  const keyed = server as unknown as FakeServer;
  assert.equal(
    await p.until('worker|keying|'),
    `${Buffer.from(keyed.keyingMaterial(new TextEncoder().encode('w'), new Uint8Array(0), 16)).toString('hex')}|true`,
  );
  assert.equal(await p.until('worker|datagram|'), '1,2');
  assert.equal(await p.until('worker|echo|'), 'echo me');
  assert.equal(await p.until('worker|incoming|'), 'from the server');
  assert.equal(await p.until('worker|stats|'), '1.5|object');
  assert.equal(
    await p.until('worker|closed|'),
    '{"closeCode":9,"reason":"bye"}',
  );
  const s = server as unknown as FakeServer;
  // the worker's origin, which its blob URL has from the page
  assert.equal(s.request.origin, 'https://example.test');
  assert.equal(s.request.url, 'https://wt.test/worker?x');
  assert.equal(s.streams[0].priority.sendOrder, 5);
  // the worker's send group, mapped to the session's own number
  assert.equal(s.streams[1].priority.sendGroup, 1);
  assert.deepEqual(s.closedWith, { closeCode: 9, reason: 'bye' });
});

test('a stream the server opens before the session is established reaches the page once it is, in a window and in its worker', async () => {
  // a seam may tell of a stream before the session's `ready`: from inside
  // `connect`, or a turn after it, as a connection may have one that came
  // before the CONNECT's response, and as this file's worker test did where
  // its server's 10 ms timer ran before the session's 1 ms one (Node runs a
  // list of timers armed earlier first, with every timer due in it)
  const transport = new FakeTransport((s) => {
    const open = () => {
      const st = s.open(false);
      st.send(new TextEncoder().encode(s.request.url.slice(-6)));
      st.end();
    };
    s.accept();
    if (s.request.url.endsWith('during')) open();
    else queueMicrotask(open);
  });
  const read =
    'function read(where, say) { var wt = new WebTransport("https://wt.test/" + where);' +
    '  wt.incomingUnidirectionalStreams.getReader().read().then(async function (r) {' +
    '    var t = ""; for await (var c of r.value) t += new TextDecoder().decode(c); say(where + "|" + wt.reliability + "|" + t);' +
    '  }).catch(function (e) { say(where + "|failed|" + e.name); }); }';
  const worker =
    read + 'read("during", postMessage); read("before", postMessage);';
  const p = await page(
    LOG +
      read +
      'read("during", function (m) { log("page", m); }); read("before", function (m) { log("page", m); });' +
      `var source = ${JSON.stringify(worker)};` +
      'var w = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));' +
      'w.onmessage = function (e) { log("worker", e.data); };',
    transport,
  );
  for (const who of ['page', 'worker']) {
    assert.equal(await p.until(`${who}|during|`), 'supports-unreliable|during');
    assert.equal(await p.until(`${who}|before|`), 'supports-unreliable|before');
  }
});

test('a worker’s stream closed and aborted in one task ends in RESET_STREAM alone, as a window’s does', async () => {
  // WPT streams-close.https.any.serviceworker and .sharedworker, "Close and
  // abort unidirectional stream": the relay carries a close and an abort in
  // a message each, and the page process handed the seam the FIN before the
  // reset reached it, which a real seam may send
  const servers: FakeServer[] = [];
  const transport = new FakeTransport((s) => {
    s.accept();
    servers.push(s);
  });
  const worker =
    'var say = typeof postMessage === "function" ? function (m) { postMessage(m); } : null;' +
    'onconnect = function (e) { var port = e.ports[0]; say = function (m) { port.postMessage(m); }; run(); };' +
    'function run() {' +
    '  var wt = new WebTransport("https://wt.test/");' +
    '  wt.ready.then(async function () {' +
    '    var c = await wt.createUnidirectionalStream(); var cw = c.getWriter();' +
    '    await cw.write(new Uint8Array(64 * 1024));' +
    '    var e = new WebTransportError({ streamErrorCode: 134 });' +
    '    var closing = cw.close(); var aborting = cw.abort(e);' +
    '    var r = await Promise.all([closing.catch(function (x) { return x === e; }), aborting.catch(function (x) { return x === e; })]);' +
    '    say("done " + r.join(","));' +
    '  });' +
    '}' +
    'if (say) run();';
  const p = await page(
    LOG +
      `var source = ${JSON.stringify(worker)};` +
      'var url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));' +
      'new Worker(url).onmessage = function (e) { log("worker", e.data); };' +
      'var shared = new SharedWorker(url); shared.port.onmessage = function (e) { log("shared", e.data); };',
    transport,
  );
  assert.equal(await p.until('worker|done'), 'true,true');
  assert.equal(await p.until('shared|done'), 'true,true');
  assert.equal(servers.length, 2);
  for (const s of servers) {
    assert.equal(s.streams[0].resetCode, 134);
    assert.equal(s.streams[0].finished, false);
  }
});

test('a worker’s session fails as one with no network where the page has none, and its errors are its own', async () => {
  const worker =
    'new WebTransport("https://wt.test/").ready.catch(function (e) {' +
    '  postMessage(["refused", e.name, e.source, e instanceof WebTransportError, e.constructor.constructor("return typeof process")()].join("|")); });';
  const p = await page(
    LOG +
      `var source = ${JSON.stringify(worker)};` +
      'var w = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));' +
      'w.onmessage = function (e) { log("worker", e.data); };',
  );
  assert.equal(
    await p.until('worker|refused|'),
    'WebTransportError|session|true|undefined',
  );
});
