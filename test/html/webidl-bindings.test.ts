// The shapes Web IDL's JavaScript binding gives what a page's scripts reach
// (Web IDL 3): interface objects, their prototypes and what their members
// check. WPT's webidl/ecmascript-binding/ is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a page's script logs under `out`. */
async function said(script: string): Promise<string> {
  const s = await scriptedPage(`<script>${script}</script>`, 10000);
  return s.until('out');
}

test("a DOMException's name, message and code are its prototype's branded getters, its interface object inherits Function.prototype, and it is still an error with a stack", async () => {
  assert.equal(
    await said(`
      const tried = (f) => { try { f(); return 'ok'; } catch (e) { return e.name; } };
      const e = new DOMException('m', 'InvalidCharacterError');
      const d = Object.getOwnPropertyDescriptor(DOMException.prototype, 'message');
      const out = [
        Object.getPrototypeOf(DOMException) === Function.prototype,
        Object.getPrototypeOf(DOMException.prototype) === Error.prototype,
        e.hasOwnProperty('name'), e.hasOwnProperty('message'), e.hasOwnProperty('code'),
        e.name, e.message, e.code, typeof d.get, d.enumerable,
        tried(() => d.get.call({})),
        tried(() => DOMException.prototype.toString()),
        e.toString(), Object.prototype.toString.call(e), typeof e.stack,
        e instanceof Error, !Error.isError || Error.isError(e),
        new DOMException().name, new DOMException(undefined, undefined).message === '',
        new DOMException('x', 'toString').code,
      ];
      const q = new QuotaExceededError('q', { quota: 2, requested: 3 });
      out.push(q.quota, q.requested, q.hasOwnProperty('quota'), q.code, q instanceof DOMException);
      console.log('out ' + out.join('|'));
    `),
    'true|true|false|false|false|InvalidCharacterError|m|5|function|true|TypeError|TypeError|InvalidCharacterError: m|[object DOMException]|string|true|true|Error|true|0|2|3|false|22|true',
  );
});

test('a DOMException is made and read with no builtin a page replaced', async () => {
  assert.equal(
    await said(`
      const real = { S: String, R: Reflect, N: Number };
      window.String = () => 'forged';
      window.Reflect = {};
      window.Number = { isFinite: () => true };
      let thrown, made, quota, refused;
      // as the facade throws one from its own checks
      thrown = new DOMException('refused', 'SecurityError');
      try {
        made = new DOMException({ toString: () => 'm' }, 'NotFoundError');
        quota = new QuotaExceededError('q', { quota: 1, requested: 2 });
      } catch (e) { made = e; }
      try { new QuotaExceededError('', { quota: Infinity }); } catch (e) { refused = e; }
      window.String = real.S;
      window.Reflect = real.R;
      window.Number = real.N;
      console.log('out ' + JSON.stringify([
        thrown.name, thrown.code, made.name, made.message, made.code,
        quota.name, quota.message, quota.quota, quota.requested,
        refused instanceof RangeError,
      ]));
    `),
    JSON.stringify([
      'SecurityError',
      18,
      'NotFoundError',
      'm',
      8,
      'QuotaExceededError',
      'q',
      1,
      2,
      true,
    ]),
  );
});

test("each copy of an attribute is its own accessor functions: a mixin's on each interface it is in, an event handler's on each that has it", async () => {
  assert.equal(
    await said(`
      const accessor = (Kind, name, part) => Object.getOwnPropertyDescriptor(Kind.prototype, name)[part];
      const el = document.createElement('div');
      el.append(document.createElement('span'));
      const children = accessor(Element, 'children', 'get');
      const out = [
        children !== accessor(Document, 'children', 'get'),
        children !== accessor(DocumentFragment, 'children', 'get'),
        accessor(HTMLElement, 'onclick', 'set') !== accessor(Document, 'onclick', 'set'),
        children.name, children.length, accessor(HTMLElement, 'onclick', 'set').length,
        String(children).includes('[native code]'),
        children.call(el).length,
      ];
      console.log('out', JSON.stringify(out));
    `),
    JSON.stringify([true, true, true, 'get children', 0, 1, true, 1]),
  );
});

test("the window's named properties object is between Window.prototype and EventTarget.prototype, takes nothing, and a frame's window of this realm finds none of the page's names through it", async () => {
  const s = await scriptedPage(
    `<iframe></iframe><div id="0"></div><form name="f"></form><script>
      const wp = Object.getPrototypeOf(Window.prototype);
      const tried = (f) => { try { f(); return 'ok'; } catch (e) { return e.name; } };
      const out = [
        Object.getPrototypeOf(window) === Window.prototype,
        Object.getPrototypeOf(wp) === EventTarget.prototype,
        Object.prototype.toString.call(wp),
        wp.f === document.forms.f, window.f === document.forms.f,
        Object.getOwnPropertyDescriptor(wp, 'f').enumerable,
        Object.getOwnPropertyDescriptor(wp, 'addEventListener') === undefined,
        String(Window.prototype[0]), window[0] === frames[0],
        tried(() => Object.preventExtensions(wp)), Object.isExtensible(wp),
        Reflect.defineProperty(wp, 'g', { value: 1 }), Reflect.set(wp, 'g', 1),
        Reflect.setPrototypeOf(wp, {}), Reflect.setPrototypeOf(wp, EventTarget.prototype),
        frames[0].f === undefined, frames[0].document.body !== null,
      ];
      console.log('out', JSON.stringify(out));
    </script>`,
    10000,
  );
  assert.equal(
    await s.until('out'),
    JSON.stringify([
      true,
      true,
      '[object WindowProperties]',
      true,
      true,
      false,
      true,
      '[object HTMLDivElement]',
      true,
      'TypeError',
      true,
      false,
      false,
      false,
      true,
      true,
      true,
    ]),
  );
});

test("a name more than one element of the window's document has is a collection that stays live as the page holds it", async () => {
  // HTML 7.2.3.3, named access on the Window object: an HTMLCollection over
  // the document's elements, where it was the ones there as it was read
  // (WPT's live-collection)
  const s = await scriptedPage(
    `<script>
      const a = document.createElement('div');
      const b = document.createElement('span');
      a.id = b.id = 'twice';
      document.body.append(a, b);
      const held = window.twice;
      const out = [held instanceof HTMLCollection, held.length];
      a.remove();
      out.push(held.length, held[0] === b);
      b.remove();
      out.push(held.length);
      const c = document.createElement('p');
      c.id = 'twice';
      document.body.append(c);
      out.push(held.length, held[0] === c);
      console.log('out', JSON.stringify(out));
    </script>`,
    10000,
  );
  assert.equal(
    await s.until('out'),
    JSON.stringify([true, 2, 1, true, 0, 1, true]),
  );
});

test('a [PutForwards] attribute is set on whatever the page reads there: a style, a class list and a token list', async () => {
  assert.equal(
    await said(`
      const out = [];
      const el = document.createElement('div');
      const style = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style');
      const fake = { cssText: '' };
      let given = fake;
      Object.defineProperty(el, 'style', { get: () => given, set: style.set });
      el.style = 'color: green';
      out.push(fake.cssText, el.getAttribute('style'));
      given = null;
      try { el.style = 'x'; out.push('none'); } catch (e) { out.push(e.name); }
      const own = document.createElement('div');
      own.style = 'color: green';
      out.push(own.getAttribute('style'));
      for (const [tag, name, attr] of [
        ['p', 'classList', 'class'], ['p', 'part', 'part'],
        ['a', 'relList', 'rel'], ['output', 'htmlFor', 'for'],
        ['iframe', 'sandbox', 'sandbox'],
      ]) {
        const made = document.createElement(tag);
        made[name] = 'one two';
        out.push(made.getAttribute(attr) + made[name].length);
        const list = { value: '' };
        let at = made;
        while (!Object.getOwnPropertyDescriptor(at, name)) at = Object.getPrototypeOf(at);
        Object.defineProperty(made, name, {
          get: () => list, set: Object.getOwnPropertyDescriptor(at, name).set });
        made[name] = 'three';
        out.push(list.value, made.getAttribute(attr));
      }
      console.log('out ' + out.join('|'));
    `),
    'color: green||TypeError|color: green;' +
      '|one two2|three|one two'.repeat(5),
  );
});

test('NodeFilter is a function that is no constructor, with the constants on it', async () => {
  assert.equal(
    await said(`
      const tried = (f) => { try { return String(f()); } catch (e) { return e.name; } };
      const d = Object.getOwnPropertyDescriptor(NodeFilter, 'SHOW_ELEMENT');
      console.log('out ' + [
        typeof NodeFilter, Object.getPrototypeOf(NodeFilter) === Function.prototype,
        NodeFilter.name, NodeFilter.length, 'prototype' in NodeFilter,
        tried(() => NodeFilter()), tried(() => new NodeFilter()),
        tried(() => 5 instanceof NodeFilter), tried(() => ({}) instanceof NodeFilter),
        d.value, d.writable, d.enumerable, d.configurable,
        document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT,
          () => NodeFilter.FILTER_ACCEPT).nextNode().localName,
      ].join('|'));
    `),
    'function|true|NodeFilter|0|false|TypeError|TypeError|false|TypeError|1|false|true|false|html',
  );
});

test('Image, Option and Audio are extended by a class, and throw where they are only called', async () => {
  assert.equal(
    await said(`
      const out = [];
      for (const [F, I] of [[Image, HTMLImageElement], [Option, HTMLOptionElement], [Audio, HTMLAudioElement]]) {
        class Mine extends F { more() { return this.localName; } }
        const mine = new Mine();
        out.push(Object.getPrototypeOf(mine) === Mine.prototype, mine instanceof I, mine.more(),
          Object.getPrototypeOf(new F()) === I.prototype);
        try { F(); out.push('called'); } catch (e) { out.push(e.name); }
      }
      console.log('out ' + out.join('|'));
    `),
    'true|true|img|true|TypeError|true|true|option|true|TypeError|true|true|audio|true|TypeError',
  );
});

test("adoptedStyleSheets hands its list to no trap a page leaves on Object.prototype, and a document's body set to nothing is a HierarchyRequestError", async () => {
  assert.equal(
    await said(`
      let leaked = null;
      const sheets = document.adoptedStyleSheets;
      Object.defineProperty(Object.prototype, 'getPrototypeOf', {
        configurable: true, get() { leaked = this; return undefined; } });
      const proto = Object.getPrototypeOf(sheets);
      delete Object.prototype.getPrototypeOf;
      const out = [leaked, proto === Array.prototype];
      for (const value of [null, undefined, 1]) {
        try { document.body = value; } catch (e) { out.push(e.name); }
      }
      console.log('out ' + out.join('|'));
    `),
    '|true|HierarchyRequestError|HierarchyRequestError|TypeError',
  );
});

test('a buffer that can change size is a TypeError where an API takes a BufferSource, and one of a fixed size is taken', async () => {
  assert.equal(
    await said(`
      const out = [];
      const rab = new ArrayBuffer(4, { maxByteLength: 8 });
      const takes = {
        response: (b) => new Response(b),
        blob: (b) => new Blob([b]),
        decode: (b) => new TextDecoder().decode(b),
        encodeInto: (b) => new TextEncoder().encodeInto('a', new Uint8Array(b.buffer || b)),
        send: (b) => { const x = new XMLHttpRequest(); x.open('POST', '/'); x.send(b); x.abort(); },
      };
      for (const [name, take] of Object.entries(takes)) {
        for (const b of [new ArrayBuffer(4), new Uint8Array(4), rab, new Uint8Array(rab)]) {
          try { take(b); out.push('ok'); } catch (e) { out.push(e.name); }
        }
      }
      // an object that only says so is no buffer
      out.push(new Blob([{ resizable: true }]).size);
      console.log('out ' + out.join('|'));
    `),
    `${'ok|ok|TypeError|TypeError|'.repeat(5)}15`,
  );
});

test("a media element's ranges are a TimeRanges, an interface a page cannot construct, whose members check what they are called on and with", async () => {
  assert.equal(
    await said(`
      const tried = (f) => { try { return f(); } catch (e) { return e.name; } };
      const v = document.createElement('video');
      const r = v.buffered;
      const out = [
        r instanceof TimeRanges, Object.prototype.toString.call(r), r.length,
        v.buffered === r, v.seekable instanceof TimeRanges, v.played instanceof TimeRanges,
        tried(() => new TimeRanges()), TimeRanges.prototype.start.length,
        tried(() => r.start(0)), tried(() => r.end()),
        tried(() => TimeRanges.prototype.length),
        Object.keys(r).length, 'start' in r,
      ];
      console.log('out', JSON.stringify(out));
    `),
    JSON.stringify([
      true,
      '[object TimeRanges]',
      0,
      false,
      true,
      true,
      'TypeError',
      1,
      'IndexSizeError',
      'TypeError',
      'TypeError',
      0,
      true,
    ]),
  );
});
