// The Observable API in a page (`src/html/scripts/observable.ts`): what WPT's
// dom/observable/tentative holds a browser to, a cause at a time.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';

import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);

const skip = !SCRIPTS_CONTAINED && 'needs --experimental-vm-modules';

/** What a page's `main`, an async function's body with `r` to push to,
 *  leaves in `r`. */
async function ran(main: string, body = ''): Promise<unknown[]> {
  const { until } = await scriptedPage(
    `${body}<script>(async function () { var r = [];
      var show = function (v) { return v instanceof Error || v instanceof DOMException ? v.name + ': ' + v.message : v; };
      try { ${main} } catch (e) { r.push('threw ' + show(e)); }
      console.log('ran ' + JSON.stringify(r.map(show))); })();</script>`,
  );
  return JSON.parse(await until('ran')) as unknown[];
}

test(
  'an observable runs as it is subscribed to, its subscriptions share one subscriber, and the last to leave closes it',
  { skip },
  async () => {
    assert.deepEqual(
      await ran(`
      var tell, runs = 0;
      var o = new Observable(function (s) { runs += 1; tell = s;
        s.addTeardown(function () { r.push('first in', s.active, s.signal.aborted); });
        s.addTeardown(function () { r.push('last in'); }); });
      r.push(runs);
      var a = new AbortController(), b = new AbortController();
      o.subscribe(function (v) { r.push('a' + v); }, { signal: a.signal });
      o.subscribe({ next: function (v) { r.push('b' + v); } }, { signal: b.signal });
      tell.next(1); a.abort(); tell.next(2); r.push(runs, tell.active);
      b.abort('gone'); tell.next(3); r.push(tell.active, tell.signal.reason);
      o.subscribe(); r.push(runs);`),
      [0, 'a1', 'b1', 'b2', 1, true]
        .concat(['last in', 'first in', false, true] as never[])
        .concat([false, 'gone', 2] as never[]),
    );
  },
);

test(
  'an error closes the subscription with it for a reason, and one nobody observes is the window’s',
  { skip },
  async () => {
    assert.deepEqual(
      await ran(`
      addEventListener('error', function (e) { r.push('window ' + e.error); e.preventDefault(); });
      var o = new Observable(function (s) {
        s.signal.addEventListener('abort', function () { r.push('reason ' + s.signal.reason); });
        s.error('e1'); s.error('e2'); s.next(1); s.complete(); });
      o.subscribe({ error: function (e) { r.push('heard ' + e); } });
      new Observable(function () { throw 'e3'; }).subscribe();
      new Observable(function (s) { s.next(1); s.next(2); })
        .subscribe(function (v) { throw 'e' + v; });`),
      [
        'reason e1',
        'heard e1',
        'window e2',
        'window e3',
        'window e1',
        'window e2',
      ],
    );
  },
);

test(
  'the operators pass on what they let through, and leave their source as they end',
  { skip },
  async () => {
    assert.deepEqual(
      await ran(`
      var left = 0;
      var n = function () { return new Observable(function (s) {
        s.addTeardown(function () { left += 1; });
        for (var i = 1; i < 6 && s.active; i++) s.next(i); s.complete(); }); };
      r.push(await n().map(function (v, i) { return v * 10 + i; }).toArray(),
        await n().filter(function (v) { return v % 2; }).toArray(),
        await n().take(2).toArray(), await n().drop(3).toArray(),
        await n().take(-1).toArray(), await n().drop(-1).toArray(),
        await n().flatMap(function (v) { return [v, v]; }).take(3).toArray(),
        await n().switchMap(function (v) { return v < 5 ? new Promise(function () {}) : Promise.resolve('p'); }).toArray(),
        await new Observable(function (s) { s.error(7); }).catch(function (e) { return [e, 8]; }).toArray());
      r.push(left);
      r.push(await n().first(), await n().last(), await n().find(function (v) { return v > 2; }),
        await n().some(function (v) { return v === 4; }), await n().every(function (v) { return v < 4; }),
        await n().reduce(function (a, v) { return a + v; }), await n().reduce(function (a, v) { return a + v; }, 100));
      var none = function () { return new Observable(function (s) { s.complete(); }); };
      for (var p of [none().first(), none().last(), none().reduce(function () {}), n().forEach(3)])
        r.push(await p.catch(function (e) { return e.name; }));
      n().finally(function () { r.push('finally'); }).subscribe();
      var seen = [];
      await n().inspect({ subscribe: function () { seen.push('s'); }, next: function (v) { seen.push(v); },
        complete: function () { seen.push('c'); }, abort: function () { seen.push('no'); } }).toArray();
      r.push(seen);
      var c = new AbortController();
      new Observable(function () {}).inspect({ abort: function (why) { r.push('left for ' + why); } })
        .subscribe({}, { signal: c.signal });
      c.abort('lunch');`),
      [
        [10, 21, 32, 43, 54],
        [1, 3, 5],
        [1, 2],
        [4, 5],
        [1, 2, 3, 4, 5],
        [],
        [1, 1, 2],
        ['p'],
        [7, 8],
        8,
        1,
        5,
        3,
        true,
        false,
        15,
        115,
        'RangeError',
        'RangeError',
        'TypeError',
        'TypeError',
        'finally',
        ['s', 1, 2, 3, 4, 5, 'c'],
        'left for lunch',
      ],
    );
  },
);

test(
  'from() takes an iterable, an async one, a promise or an observable, and returns an iterator it leaves',
  { skip },
  async () => {
    assert.deepEqual(
      await ran(`
      var o = new Observable(function () {});
      r.push(Observable.from(o) === o);
      var it = function (key) { var out = {}; out[key] = function () { var i = 0; return {
        next: function () { i += 1; return { value: i, done: i > 4 }; },
        return: function (why) { r.push('returned ' + why); return {}; } }; }; return out; };
      r.push(await Observable.from(it(Symbol.iterator)).toArray());
      r.push(await Observable.from(it(Symbol.asyncIterator)).toArray());
      r.push(await Observable.from(it(Symbol.iterator)).take(2).toArray());
      var c = new AbortController();
      await new Promise(function (go) { Observable.from(it(Symbol.asyncIterator)).subscribe(
        function (v) { if (v === 2) { c.abort('enough'); go(); } }, { signal: c.signal }); });
      r.push(await Observable.from(Promise.resolve(5)).toArray());
      for (var v of ['text', 3, null, {}])
        try { Observable.from(v); r.push('took it'); } catch (e) { r.push(e.name); }`),
      [
        true,
        [1, 2, 3, 4],
        [1, 2, 3, 4],
        'returned undefined',
        [1, 2],
        'returned enough',
        [5],
        'TypeError',
        'TypeError',
        'TypeError',
        'TypeError',
      ],
    );
  },
);

test(
  'when() is an observable of a target’s events, heard only while it is subscribed to',
  { skip },
  async () => {
    assert.deepEqual(
      await ran(
        `
      var b = document.getElementById('b');
      var c = new AbortController(), held = b.when('click', { capture: true });
      b.click();
      held.subscribe(function (e) { r.push(e.type, e.target.id, e.isTrusted); }, { signal: c.signal });
      b.click(); c.abort(); b.click();
      window.when('ping').takeUntil(window.when('stop')).subscribe({
        next: function () { r.push('ping'); }, complete: function () { r.push('stopped'); } });
      ['ping', 'stop', 'ping'].forEach(function (t) { dispatchEvent(new Event(t)); });
      r.push(typeof b.addEventListener('x', null), EventTarget.prototype.when.length);`,
        '<button id="b">b</button>',
      ),
      ['click', 'b', false, 'ping', 'stopped', 'undefined', 1],
    );
  },
);

test(
  'nothing is told in a frame that is gone, whose window has an Observable of its own',
  { skip },
  async () => {
    assert.deepEqual(
      await ran(
        `
      var f = document.getElementById('f'), w = f.contentWindow; window.r = r;
      r.push(w.Observable !== Observable, w.when('x') instanceof w.Observable, new w.EventTarget() instanceof EventTarget);
      w.eval("var t = new EventTarget(), s; var o = new Observable(function (x) { s = x; });" +
        "o.subscribe(function (v) { parent.r.push('told ' + v); });" +
        "t.when('e').subscribe(function () { parent.r.push('event'); });" +
        "s.next(1); t.dispatchEvent(new Event('e'));" +
        "var go = function () { frameElement.remove(); s.next(2); s.error(3);" +
        "  t.dispatchEvent(new Event('e')); o.subscribe(); return 'gone'; };");
      r.push(w.eval('go')());`,
        '<iframe id="f"></iframe>',
      ),
      [true, true, true, 'told 1', 'event', 'gone'],
    );
  },
);
