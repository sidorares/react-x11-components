// `XMLHttpRequest`, `FormData` and `ProgressEvent` as Web IDL has them (XHR
// 3, 5, 6): constants on the interface and its prototype, attributes as
// accessors that check what they are called on, operations enumerable and
// held to their arguments. WPT's xhr/idlharness is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a page's script logs, one line per check. */
async function logged(script: string): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body><script>${script}; console.log('done')</script></body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs.filter((l) => l !== 'done');
}

const THROWS =
  'function throws(f) { try { f(); return "none" } catch (e) { return e.constructor.name } }';

test('an XMLHttpRequest is shaped as Web IDL has it', async () => {
  const logs = await logged(
    THROWS +
      'var P = XMLHttpRequest.prototype, x = new XMLHttpRequest();' +
      "var c = Object.getOwnPropertyDescriptor(XMLHttpRequest, 'DONE');" +
      "console.log('const:' + c.value + ':' + c.writable + ':' + c.configurable + ':' + P.DONE + ':' + Object.prototype.hasOwnProperty.call(x, 'DONE'));" +
      "console.log('attr:' + ('get' in Object.getOwnPropertyDescriptor(P, 'readyState')) + ':' + Object.prototype.hasOwnProperty.call(x, 'readyState') + ':' + throws(function () { return P.status }));" +
      "console.log('op:' + Object.getOwnPropertyDescriptor(P, 'open').enumerable + ':' + P.open.length + ':' + throws(function () { x.open() }) + ':' + throws(function () { P.abort.call({}) }));" +
      "x.open('GET', '/'); console.log('state:' + x.readyState + ':' + x.withCredentials);",
  );
  assert.deepEqual(logs, [
    'const:4:false:false:4:false',
    'attr:true:false:TypeError',
    'op:true:2:TypeError:TypeError',
    'state:1:false',
  ]);
});

test('a FormData and a ProgressEvent are shaped as Web IDL has them', async () => {
  const logs = await logged(
    THROWS +
      'var F = FormData.prototype, f = new FormData();' +
      "console.log('form:' + FormData.length + ':' + (F[Symbol.iterator] === F.entries) + ':' + Object.getOwnPropertyDescriptor(F, 'append').enumerable + ':' + throws(function () { f.append('a') }) + ':' + F.append.length);" +
      "f.append('a', '1'); console.log('works:' + f.get('a'));" +
      "var e = new ProgressEvent('progress', { loaded: 3, total: 9, lengthComputable: true });" +
      "console.log('event:' + e.loaded + ':' + e.total + ':' + e.lengthComputable + ':' + Object.prototype.hasOwnProperty.call(e, 'loaded') + ':' + throws(function () { return ProgressEvent.prototype.loaded }));",
  );
  assert.deepEqual(logs, [
    'form:0:true:true:TypeError:2',
    'works:1',
    'event:3:9:true:false:TypeError',
  ]);
});

test('a FormData refuses null, takes a filename only with a blob, keeps a file’s date, and iterates its list as it stands', async () => {
  const logs = await logged(
    THROWS +
      "console.log('null:' + throws(function () { new FormData(null) }) + ':' + throws(function () { new FormData(undefined) }));" +
      "var f = new FormData(); console.log('name:' + throws(function () { f.append('a', 's', 'n') }) + ':' + throws(function () { f.set('a', 's', undefined) }));" +
      "f.set('a', new File([], 'x', { lastModified: 123 }), 'y'); console.log('date:' + f.get('a').name + ':' + f.get('a').lastModified);" +
      "var g = new FormData(); g.append('foo', '0'); g.append('baz', '1'); g.append('BAR', '2');" +
      "var seen = []; for (var [k] of g) { seen.push(k); g.delete('baz'); } console.log('walk:' + seen.join(','));",
  );
  assert.deepEqual(logs, [
    'null:TypeError:none',
    'name:TypeError:TypeError',
    'date:y:123',
    'walk:foo,BAR',
  ]);
});

test('a FormData whose submitter is an image button has its point, in tree order, at where a click on it was', async () => {
  const logs = await logged(
    "document.body.innerHTML = '<form id=f><input name=a value=1>" +
      '<input type=image name=i style="display:block;width:40px;height:30px"><input name=b value=2></form>\';' +
      'var f = document.getElementById("f"), i = f.querySelector("[type=image]");' +
      'var r = i.getBoundingClientRect();' +
      'f.addEventListener("submit", function (e) { e.preventDefault();' +
      '  console.log(Array.from(new FormData(f, i)).map(function (p) { return p.join("=") }).join("&")) });' +
      'i.dispatchEvent(new MouseEvent("click", { clientX: r.left + 7.6, clientY: r.top + 12 }));' +
      'i.click()',
  );
  assert.deepEqual(logs, ['a=1&i.x=7&i.y=12&b=2', 'a=1&i.x=0&i.y=0&b=2']);
});

test('a body of shared memory is no BufferSource: send(), a Response and a Request throw on it, as the argument is converted', async () => {
  const logs = await logged(
    THROWS +
      'var shared = new WebAssembly.Memory({ shared: true, initial: 1, maximum: 1 }).buffer;' +
      'var x = new XMLHttpRequest(); x.open("POST", "/");' +
      "console.log('send:' + throws(function () { x.send(shared) }) + ':' + throws(function () { x.send(new Uint8Array(shared)) }) + ':' + x.readyState);" +
      "console.log('response:' + throws(function () { new Response(new DataView(shared)) }));" +
      "console.log('request:' + throws(function () { new Request('/', { method: 'POST', body: shared }) }));",
  );
  assert.deepEqual(logs, [
    'send:TypeError:TypeError:1',
    'response:TypeError',
    'request:TypeError',
  ]);
});

test("open() throws where the request's window is a removed frame's", async () => {
  // WPT's xhr/open-url-multi-window-2: an XMLHttpRequest of a frame's realm
  // is its document's, which is fully active no more (XHR 3.6.1, step 1)
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        "var f = document.createElement('iframe');" +
        "f.srcdoc = '<script>var made = 1<\\/script>';" +
        'f.onload = function () {' +
        '  var C = f.contentWindow.XMLHttpRequest, D = f.contentWindow.DOMException;' +
        "  var x = new C(), y = new C(); x.open('GET', '/');" +
        "  console.log('own:' + (C !== XMLHttpRequest));" +
        '  f.remove();' +
        "  try { y.open('GET', '/'); console.log('opened') }" +
        "  catch (e) { console.log(e.name + ':' + (e instanceof D)) }" +
        "  var z = new XMLHttpRequest(); z.open('GET', '/'); console.log('page:' + z.readyState);" +
        "  console.log('done');" +
        '};' +
        'document.body.appendChild(f);' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, [
    'own:true',
    'InvalidStateError:true',
    'page:1',
    'done',
  ]);
});

test('setRequestHeader converts its name and its value as ByteStrings, once and before its own checks', async () => {
  // Web IDL 3.2.10; WPT's xhr/setrequestheader-bogus-name: a code point past
  // ISO-8859-1 is a TypeError, where the name check made it a SyntaxError
  const logs = await logged(
    THROWS +
      'var x = new XMLHttpRequest(), seen = 0;' +
      "var counted = { toString: function () { seen += 1; return 'X-A'; } };" +
      "console.log('closed:' + throws(function () { x.setRequestHeader('ﾃｽﾄ', 'v') }));" +
      "x.open('GET', '/');" +
      "console.log('name:' + throws(function () { x.setRequestHeader('X-ﾃｽﾄ', 'v') }));" +
      "console.log('value:' + throws(function () { x.setRequestHeader('X-A', 'ﾃ') }));" +
      "console.log('bogus:' + throws(function () { x.setRequestHeader('a b', 'v') }));" +
      "console.log('latin1:' + throws(function () { x.setRequestHeader('X-A', 'é') }));" +
      "x.setRequestHeader(counted, 'v'); console.log('once:' + seen);",
  );
  assert.deepEqual(logs, [
    'closed:TypeError',
    'name:TypeError',
    'value:TypeError',
    'bogus:DOMException',
    'latin1:none',
    'once:1',
  ]);
});
