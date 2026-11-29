// <Html scripts>' `Origin` (HTML 7.1.1.3): an origin a page can hold and
// compare, made from a string, a URL, a link, a window or a message — what
// WPT's `html/browsers/origin/api/` reads. An opaque origin is one origin
// wherever it comes from, so a sandbox's two messages are one origin and two
// sandboxes' are two.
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

/** What a call comes to: its answer, or the name of what it threw. */
const TRY = `var attempt = function (go) {
  try { return go(); } catch (e) { return e.name; }
};`;

test('a string is a tuple origin or an opaque one, and no URL throws', async () => {
  const out = await inPage(
    `${TRY}
     return ['https://site.example:123/a?b', 'ftp://ftp.example', 'ws://ws.example',
       'blob:https://example.com/guid', 'https://[::1]/', 'about:blank',
       'data:text/plain,x', 'weird:whatever', 'blob:weird:whatever', '',
       'not-valid'].map(function (s) {
         return attempt(function () { return Origin.from(s).opaque; });
       });`,
  );
  assert.deepEqual(out, [
    false,
    false,
    false,
    false,
    false,
    true,
    true,
    true,
    true,
    'TypeError',
    'TypeError',
  ]);
});

test('only what has an origin gives one: a Location, an object or a number does not', async () => {
  const out = await inPage(
    `${TRY}
     return [null, undefined, 1, true, {}, Object, Origin, Origin.from, location,
       document, new MessageEvent('message', { origin: self.origin }),
       document.createElement('a'), document.createElement('div')]
       .map(function (v) {
         return attempt(function () { return Origin.from(v).opaque; });
       });`,
  );
  assert.deepEqual(out, Array(13).fill('TypeError'));
});

test('an opaque origin is the same origin only as itself, and a tuple by its parts', async () => {
  const out = await inPage(
    `var a = new Origin(), b = new Origin();
     var data = 'data:text/plain,x';
     var t = function (s) { return Origin.from(s); };
     return [
       a.opaque, a.isSameOrigin(a), a.isSameOrigin(b), a.isSameSite(b),
       Origin.from(a).isSameOrigin(a),
       t(data).isSameOrigin(t(data)),
       t('https://a.example').isSameOrigin(t('https://a.example/path')),
       t('https://a.example').isSameOrigin(t('https://a.example:443')),
       t('https://a.example').isSameOrigin(t('https://a.example:8443')),
       t('https://a.example').isSameOrigin(t('http://a.example')),
       t('https://a.example').isSameOrigin(Origin.from(new URL('https://a.example/x'))),
     ];`,
  );
  assert.deepEqual(out, [
    true,
    true,
    false,
    false,
    true,
    false,
    true,
    true,
    false,
    false,
    true,
  ]);
});

test('a site is a scheme and a registrable domain', async () => {
  const out = await inPage(
    `var t = function (s) { return Origin.from(s); };
     var a = t('https://a.example');
     return [
       a.isSameSite(t('https://a.a.example')),
       t('https://a.a.example').isSameSite(t('https://b.a.example:8443')),
       a.isSameSite(t('https://b.example')),
       a.isSameSite(t('http://a.example')),
       t('https://127.0.0.1').isSameSite(t('https://127.0.0.1:1')),
       t('https://127.0.0.1').isSameSite(t('https://127.0.0.2')),
       a.isSameSite(new Origin()),
     ];`,
  );
  assert.deepEqual(out, [true, true, false, false, true, false, false]);
});

test("a link's origin is its URL's, made again each time it is asked for", async () => {
  const out = await inPage(
    `var link = function (tag, href, ns) {
       var a = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
       if (ns === 'http://www.w3.org/2000/svg') a.href.baseVal = href;
       else a.setAttribute('href', href);
       return a;
     };
     var svg = 'http://www.w3.org/2000/svg';
     var a = link('a', '/relative'), opaque = link('area', 'data:,x');
     var drawn = link('a', 'https://b.example/', svg);
     var bare = document.createElementNS(svg, 'a');
     var xlinked = document.createElementNS(svg, 'a');
     xlinked.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', 'https://c.example/');
     return [
       Origin.from(a).isSameOrigin(Origin.from(self)),
       Origin.from(opaque).opaque,
       Origin.from(opaque).isSameOrigin(Origin.from(opaque)),
       Origin.from(drawn).isSameOrigin(Origin.from('https://b.example')),
       (function () { try { return Origin.from(bare).opaque; } catch (e) { return e.name; } })(),
       Origin.from(xlinked).isSameOrigin(Origin.from('https://c.example')),
     ];`,
  );
  assert.deepEqual(out, [true, true, false, true, 'TypeError', true]);
});

test('the global is its own origin, the same each time', async () => {
  const out = await inPage(
    `return [Origin.from(globalThis).opaque,
       Origin.from(window).isSameOrigin(Origin.from(self.origin)),
       Object.prototype.toString.call(new Origin()),
       Object.getOwnPropertyDescriptor(Origin.prototype, 'opaque').enumerable,
       (function () { try { Origin.prototype.opaque; } catch (e) { return e.name; } })()];`,
  );
  assert.deepEqual(out, [false, true, '[object Origin]', true, 'TypeError']);
});

test("a frame's window with no realm of its own gives its document's origin, and a sandbox's gives none", async () => {
  const page = await scriptedPage(
    `<iframe id="same" srcdoc="<p>here"></iframe>
     <iframe id="boxed" sandbox srcdoc="<p>boxed"></iframe>
     <script>
       onload = function () {
         var from = function (id) {
           try {
             return Origin.from(document.getElementById(id).contentWindow)
               .isSameOrigin(Origin.from(self));
           } catch (e) { return e.name; }
         };
         console.log('frames ' + from('same') + ' ' + from('boxed'));
       };
     </script>`,
  );
  assert.equal(await page.until('frames'), 'true TypeError');
  page.result.unmount();
});

test("a sandbox's messages are of its one opaque origin, and another sandbox's are not", async () => {
  const frame = (name: string) =>
    `<iframe sandbox="allow-scripts" srcdoc="<script>
       var own = Origin.from(globalThis);
       top.postMessage(['${name}', own.opaque, own.isSameOrigin(Origin.from(self))], '*');
       top.postMessage(['${name}'], '*');
     <\/script>"></iframe>`;
  const page = await scriptedPage(
    `${frame('a')}${frame('b')}<script>
       var seen = { a: [], b: [] };
       addEventListener('message', function (e) {
         var origin = Origin.from(e);
         seen[e.data[0]].push(origin);
         if (e.data.length > 1) console.log('own ' + e.data[0] + ' ' + e.data[1] + ' ' + e.data[2]);
         if (seen.a.length === 2 && seen.b.length === 2) {
           console.log('done ' + JSON.stringify([
             seen.a[0].opaque, seen.a[0].isSameOrigin(seen.a[1]),
             seen.a[0].isSameOrigin(seen.b[0]), seen.b[0].isSameOrigin(seen.b[1]),
           ]));
         }
       });
     </script>`,
  );
  assert.equal(await page.until('own a'), 'true true');
  assert.deepEqual(JSON.parse(await page.until('done')), [
    true,
    true,
    false,
    true,
  ]);
  page.result.unmount();
});
