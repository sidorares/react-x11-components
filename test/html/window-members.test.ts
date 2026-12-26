// <Html scripts>' window as Web IDL has a `[Global]` interface's members
// (3.7.6, 3.7.7): own properties of the window, operations enumerable data
// properties, attributes accessors, `[LegacyUnforgeable]` ones not
// configurable and `[Replaceable]` ones with a setter that puts what it is
// set to in their place — what WPT's
// `html/browsers/the-window-object/window-properties.https.html` reads.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a function of the page's comes to, through JSON. */
async function inPage(code: string): Promise<unknown> {
  const page = await scriptedPage(
    `<script>console.log("out " + JSON.stringify((function () {${code}})()));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

/** A property's descriptor, as a short string. */
const DESCRIBE = `var describe = function (name) {
  var d = Object.getOwnPropertyDescriptor(window, name);
  if (!d) return 'none';
  return ('value' in d ? 'data' + (d.writable ? 'W' : '') : 'get' +
    (typeof d.get === 'function' ? '' : '?') +
    (typeof d.set === 'function' ? 'S' : '')) +
    (d.enumerable ? 'E' : '') + (d.configurable ? 'C' : '');
};`;

test('an operation is an enumerable data property, an interface is not', async () => {
  const out = await inPage(
    `${DESCRIBE}
     return ['setTimeout', 'getComputedStyle', 'moveTo', 'moveBy', 'Node',
       'addEventListener'].map(describe)
       .concat([Object.getOwnPropertyDescriptor(EventTarget.prototype,
         'addEventListener').enumerable]);`,
  );
  assert.deepEqual(out, [
    'dataWEC',
    'dataWEC',
    'dataWEC',
    'dataWEC',
    'dataWC',
    'none',
    true,
  ]);
});

test('attributes are accessors, unforgeable ones not configurable', async () => {
  const out = await inPage(
    `${DESCRIBE}
     return ['window', 'document', 'top', 'self', 'frames', 'parent', 'history',
       'navigator', 'frameElement', 'screen', 'external', 'toolbar', 'name',
       'innerWidth', 'localStorage'].map(describe)
       .concat([Object.getOwnPropertyDescriptor(window, 'window').get.call(window)
         === window, typeof external.AddSearchProvider]);`,
  );
  assert.deepEqual(out, [
    'getE',
    'getE',
    'getE',
    'getSEC',
    'getSEC',
    'getSEC',
    'getEC',
    'getEC',
    'getEC',
    'getSEC',
    'getSEC',
    'getSEC',
    'getSEC',
    'getSEC',
    'getEC',
    true,
    'function',
  ]);
});

test('a replaceable attribute takes what it is set to', async () => {
  const out = await inPage(
    `var bar = toolbar;
     self = 1; screen = 2; toolbar = 3;
     return [self, screen, toolbar, window.window === window,
       typeof bar.visible];`,
  );
  assert.deepEqual(out, [1, 2, 3, true, 'boolean']);
});

test('the window has the handlers HTML gives it', async () => {
  const out = await inPage(
    `var names = ['onafterprint', 'onbeforeprint', 'onclose', 'oninvalid',
       'onstorage'];
     var seen = [];
     names.forEach(function (n) { window[n] = function () { seen.push(n); }; });
     window.dispatchEvent(new Event('storage'));
     window.dispatchEvent(new Event('afterprint'));
     return names.map(function (n) { return n in window; }).concat(seen);`,
  );
  assert.deepEqual(out, [
    true,
    true,
    true,
    true,
    true,
    'onstorage',
    'onafterprint',
  ]);
});

test("a frame's window counts its own frames and names them, by index and by name, and none once it is gone", async () => {
  const page = await scriptedPage(
    `<iframe id="f" srcdoc="<iframe name=x srcdoc='<iframe name=z></iframe>'></iframe><iframe name=y></iframe>"></iframe><script>
      var f = document.getElementById("f");
      f.onload = function () {
        var w = f.contentWindow;
        var r = [w.length, w.x !== undefined, w.y !== undefined, w.z === undefined,
          w.x === w[0], w.y === w[1], w[2] === undefined];
        // (what the grandchild holds may not be in yet as this one loads)
        var x = w.x;
        f.remove();
        r.push(w.length, w.x === undefined, w[0] === undefined, x.length, x.z === undefined);
        console.log("out " + JSON.stringify(r));
      };
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    2,
    true,
    true,
    true,
    true,
    true,
    true,
    0,
    true,
    true,
    0,
    true,
  ]);
});

test("a frame's window.name is its navigable's: it outlives the document, follows its attribute, and is nothing once the frame is gone", async () => {
  const page = await scriptedPage(
    `<iframe id="f" name="A"></iframe><script>
      var f = document.getElementById("f"), w = f.contentWindow;
      var r = [w.name];
      w.name = "B";
      r.push(f.getAttribute("name"), w.name);
      f.onload = function () {
        f.onload = null;
        r.push(f.contentWindow.name);
        f.setAttribute("name", "C");
        r.push(f.contentWindow.name);
        f.remove();
        r.push(w.name);
        w.name = "D";
        r.push(w.name, f.getAttribute("name"));
        console.log("out " + JSON.stringify(r));
      };
      f.srcdoc = "<p>next</p>";
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['A', 'A', 'B', 'B', 'C', '', '', 'C']);
});

/** Whether calling `fn` throws a TypeError of the page's: as JSON, 'T', a
 *  'no' where nothing was thrown, or what else was. */
const THROWS = `var throws = function (fn) {
  try { fn(); return 'no'; } catch (e) {
    return e instanceof TypeError ? 'T' : String(e);
  }
};`;

test("a member of the window's own refuses a this that is no window, and takes nothing for the window", async () => {
  const out = await inPage(
    `${THROWS}
     var notWindow = Object.create(Object.getPrototypeOf(window));
     var desc = function (n) { return Object.getOwnPropertyDescriptor(window, n); };
     var fn = function () {};
     var r = [
       // a getter, a setter and an operation, on what is made of the window,
       // a proxy of it, another receiver and document.all
       throws(function () { return Object.create(window).self; }),
       throws(function () { return desc('location').get.call(notWindow); }),
       throws(function () { return Reflect.get(window, 'navigator', notWindow); }),
       throws(function () { return new Proxy(window, {}).onerror; }),
       throws(function () { Object.create(window).origin = origin; }),
       throws(function () { desc('onerror').set.call(notWindow, onerror); }),
       throws(function () { new Proxy(window, {}).ononline = null; }),
       throws(function () { Object.create(window).setInterval(fn, 100); }),
       throws(function () { clearTimeout.call(notWindow, 0); }),
       throws(function () { Reflect.apply(btoa, notWindow, ['']); }),
       throws(function () { new Proxy(window, {}).removeEventListener('x', fn); }),
       throws(function () { desc('document').get.call(document.all); }),
       throws(function () { focus.call(document.all); }),
       // and on nothing, or the window, each is the window's
       desc('self').get.call(null) === window,
       Reflect.get(window, 'origin', null) === origin,
       atob.call(null, 'YQ=='),
       typeof (0, setTimeout)(fn, 10),
       window.setTimeout(fn, 10) > 0,
     ];
     desc('onerror').set.call(undefined, fn);
     r.push(onerror === fn);
     onerror = null;
     // what each is made again as is what it was, to a page
     r.push(desc('self').get.name, desc('self').get.length,
       setTimeout.name, String(desc('origin').set).indexOf('[native code]') > 0);
     return r;`,
  );
  assert.deepEqual(out, [
    'T',
    'T',
    'T',
    'T',
    'T',
    'T',
    'T',
    'T',
    'T',
    'T',
    'T',
    'T',
    'T',
    true,
    true,
    'a',
    'number',
    true,
    true,
    'get self',
    0,
    'setTimeout',
    true,
  ]);
});

test("the window's prototypes are no page's to change, and every other object's still are", async () => {
  const out = await inPage(
    `${THROWS}
     var chain = [];
     for (var o = window; o; o = Object.getPrototypeOf(o)) chain.push(o);
     var r = chain.map(function (o) {
       var was = Object.getPrototypeOf(o);
       return [
         throws(function () { Object.setPrototypeOf(o, {}); }),
         Reflect.setPrototypeOf(o, {}),
         throws(function () { o.__proto__ = {}; }),
         // to what it is already, each is taken
         Object.setPrototypeOf(o, was) === o && Reflect.setPrototypeOf(o, was),
         Object.getPrototypeOf(o) === was,
       ].join(' ');
     });
     var plain = {};
     Object.setPrototypeOf(plain, Array.prototype);
     var other = {};
     other.__proto__ = Date.prototype;
     r.push(plain instanceof Array, other instanceof Date,
       Reflect.setPrototypeOf({}, null),
       throws(function () { Object.setPrototypeOf(1, {}); }),
       throws(function () { Object.setPrototypeOf({}, 1); }),
       Object.setPrototypeOf.name, Object.setPrototypeOf.length,
       String(Reflect.setPrototypeOf).indexOf('[native code]') > 0,
       Object.getOwnPropertyDescriptor(Object.prototype, '__proto__').set.name);
     return [chain.length > 3].concat(r);`,
  );
  const [long, ...rest] = out as unknown[];
  assert.equal(long, true);
  const tail = rest.slice(-9);
  for (const row of rest.slice(0, -9)) {
    // Object.prototype is the language's own immutable one
    assert.equal(row, 'T false T true true');
  }
  assert.deepEqual(tail, [
    true,
    true,
    true,
    'no',
    'T',
    'setPrototypeOf',
    2,
    true,
    'set __proto__',
  ]);
});

test("a worker's global refuses a this that is no global, and keeps its prototypes", async () => {
  const worker =
    `${THROWS.replace(/\n/g, ' ')}` +
    'var r = [throws(function () { return Object.create(self).self; }),' +
    'throws(function () { new Proxy(self, {}).removeEventListener("x", function () {}); }),' +
    'throws(function () { Object.setPrototypeOf(self, {}); }),' +
    'throws(function () { Object.setPrototypeOf(Object.getPrototypeOf(self), {}); }),' +
    // WorkerGlobalScope's own, which is no [Global] interface
    'Object.hasOwn(self, "self"),' +
    'Object.getOwnPropertyDescriptor(WorkerGlobalScope.prototype, "self").get.call(null) === self,' +
    'atob.call(undefined, "YQ==")];' +
    'postMessage(r.join("|"));';
  const page = await scriptedPage(
    '<script>' +
      `var w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" })));` +
      'w.onmessage = function (e) { console.log("out " + e.data); };' +
      '</script>',
    // a worker's thread is a second or more to come up on a busy machine
    20000,
  );
  const out = await page.until('out');
  page.result.unmount();
  assert.equal(out, 'T|T|T|T|false|true|a');
});

test("a frame's window in a realm of its own is itself as it reads back, its members refuse what is made of it, and its listeners still hear", async () => {
  const page = await scriptedPage(
    `<iframe id="f" srcdoc="<p>x</p><script>window.ready = 1;<\/script>"></iframe><script>
      var f = document.getElementById("f");
      f.onload = function () {
        var w = f.contentWindow;
        // a TypeError of the frame's realm, whose getter it is
        var refused = function (fn) {
          try { fn(); return 'no'; } catch (e) { return e instanceof w.TypeError; }
        };
        var r = [w.self === w, w.window === w, w.frames === w,
          Reflect.get(w, "self", null) === w,
          refused(function () { return Object.create(w).window; }),
          refused(function () { return new Proxy(w, {}).onclick; })];
        w.addEventListener("message", function (e) {
          r.push(e.data);
          console.log("out " + JSON.stringify(r));
        });
        w.postMessage("heard", "*");
      };
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [true, true, true, true, true, true, 'heard']);
});
