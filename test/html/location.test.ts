// <Html scripts>' `location` as an object (HTML 7.2.4): every member its own
// and fixed in place, `[LegacyUnforgeable]`, with `valueOf` and
// `@@toPrimitive` beside them, a prototype that stays, no end to what it
// takes, members that check what they are called on, and a scheme refused
// where the URL parser would refuse it — what WPT's
// `html/browsers/history/the-location-interface/` reads of it.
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

const TRY = `var attempt = function (go) {
  try { return go(); } catch (e) { return e.name; }
};`;

test("a location's members are its own and stay as they are", async () => {
  const out = await inPage(
    `${TRY}
     var d = function (key) {
       var p = Object.getOwnPropertyDescriptor(location, key);
       return p ? [p.enumerable, p.configurable, 'value' in p ? p.writable : typeof p.get].join(' ') : 'none';
     };
     return [
       d('href'), d('toString'), d('assign'), d('hash'), d('origin'),
       d('valueOf'), d(Symbol.toPrimitive), d('username'),
       location.valueOf === Object.prototype.valueOf,
       location[Symbol.toPrimitive] === undefined,
       typeof Object.getOwnPropertyDescriptor(location, 'origin').set,
       attempt(function () { Object.defineProperty(location, 'toString', { get: function () {}, configurable: true }); }),
       attempt(function () { Object.preventExtensions(location); }),
       Reflect.preventExtensions(location),
       attempt(function () { Object.setPrototypeOf(location, {}); }),
       Reflect.setPrototypeOf(location, {}),
       Reflect.setPrototypeOf(location, Location.prototype),
       Object.getPrototypeOf(location) === Location.prototype,
     ];`,
  );
  assert.deepEqual(out, [
    'true false function',
    'true false false',
    'true false false',
    'true false function',
    'true false function',
    'false false false',
    'false false false',
    'none',
    true,
    true,
    'undefined',
    'TypeError',
    'TypeError',
    false,
    'TypeError',
    false,
    true,
    true,
  ]);
});

test('a location member called on anything else is a TypeError', async () => {
  const out = await inPage(
    `${TRY}
     var href = Object.getOwnPropertyDescriptor(location, 'href').get;
     return [
       attempt(function () { return location.toString.call({}); }),
       attempt(function () { return location.toString.call(window); }),
       attempt(function () { return location.toString.call(null); }),
       attempt(function () { return href.call({}); }),
       location.toString() === location.href,
       String(location) === location.href,
     ];`,
  );
  assert.deepEqual(out, [
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    true,
    true,
  ]);
});

test("a document's location is its own, one getter and setter for every document", async () => {
  // HTML 3.1.1, `[LegacyUnforgeable]` (WPT's document_location)
  const out = await inPage(
    `var a = Object.getOwnPropertyDescriptor(new Document(), 'location');
     var b = Object.getOwnPropertyDescriptor(document, 'location');
     return [
       a.get === b.get, a.set === b.set, b.enumerable, b.configurable,
       'location' in Document.prototype, document.location === location,
       document.implementation.createHTMLDocument('').location,
     ];`,
  );
  assert.deepEqual(out, [true, true, true, false, false, true, null]);
});

test('a URL that does not parse is a SyntaxError from href, assign() and replace(), and the address stays', async () => {
  const out = await inPage(
    `${TRY}
     var before = location.href;
     return [
       attempt(function () { location.assign('http://:'); return 'went'; }),
       attempt(function () { location.replace('//'); return 'went'; }),
       attempt(function () { location.href = 'http://[::'; return 'went'; }),
       location.href === before,
     ];`,
  );
  assert.deepEqual(out, ['SyntaxError', 'SyntaxError', 'SyntaxError', true]);
});

test('a scheme that comes to no HTTP(S) one navigates nowhere, and one that does navigates', async () => {
  // HTML 7.2.4, the protocol setter's step 5 (WPT's
  // location-protocol-setter-non-broken)
  const out = await inPage(
    `${TRY}
     var went = [];
     navigation.addEventListener('navigate', function (e) {
       went.push(e.destination.url.split(':')[0]);
       e.preventDefault();
     });
     var set = ['x', 'data', 'file', 'ftp', 'http+x', 'http'].map(function (v) {
       return attempt(function () { location.protocol = v; return 'set'; });
     });
     return set.concat(went);`,
  );
  // a scheme the URL parser refuses to set (`x`, `data`, `http+x`) leaves
  // the URL as it was, an HTTP(S) one, which navigates; `file` and `ftp`
  // are set, and stop it
  assert.deepEqual(out, [
    'set',
    'set',
    'set',
    'set',
    'set',
    'set',
    'https',
    'https',
    'https',
    'http',
  ]);
});

test('a scheme the URL parser would refuse is a SyntaxError, and the address stays', async () => {
  const out = await inPage(
    `${TRY}
     var before = location.href;
     return ['\\x00', '\\t', ':', 'x\\u2020', '\\u2020x', '1x', 'x y'].map(function (v) {
       return attempt(function () { location.protocol = v; return 'set'; });
     }).concat([location.href === before]);`,
  );
  assert.deepEqual(out, [
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    true,
  ]);
});
