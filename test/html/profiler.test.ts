// A page's `Profiler` (src/html/scripts/profiler.ts): what is in a trace, and
// above all what is not.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup } from 'react-x11/test';
import { Document } from 'domhandler';

import { documentPolicyProfiles } from '../../src/html/document-policy.js';
import {
  SCRIPTS_CONTAINED,
  ScriptEngine,
} from '../../src/html/scripts/engine.js';
import { DomHost } from '../../src/html/scripts/host.js';
import type { HostSeams } from '../../src/html/scripts/host.js';
import type { ProfilerTrace } from '../../src/html/scripts/profiler.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);

// Bun's inspector lists no scripts, and a page on it has no profiler
const test =
  SCRIPTS_CONTAINED && !('Bun' in globalThis) ? nodeTest : nodeTest.skip;

/** Spins for some samples' worth of time, in a page. */
const SPIN =
  'function spin(ms) { for (var end = Date.now() + ms; Date.now() < end;); }';

/** A realm of its own at an address, whose `console.log` is the host's. */
function realm(url: string, log: (text: string) => void) {
  const host = new DomHost(
    new Document([]),
    {
      handle: { refresh() {}, base: null },
      userAgent: 'test',
      language: 'en-US',
      viewport: () => ({
        width: 1,
        height: 1,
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
      log: (_level: string, text: string) => log(text),
      title() {},
      fetch: () => Promise.reject(new Error('none')),
    } as unknown as HostSeams,
    url,
  );
  host.profiles = true;
  const engine = new ScriptEngine(host.bridge, {
    timeout: 5000,
    onTimeout() {},
    log: (_level: string, text: string) => log(text),
    settled() {},
  });
  host.entries = engine;
  return { host, engine };
}

const START =
  'var p = new Profiler({ sampleInterval: 10, maxBufferSize: 1e6 });';
const STOP =
  'p.stop().then(function (t) { console.log("trace " + JSON.stringify(t)); });';

test('a trace has the page’s own frames and no name, place or path of anything else’s', async () => {
  const logs: string[] = [];
  const hostSpin = (text: string): void => {
    logs.push(text);
    if (text !== 'spin') return;
    for (const end = performance.now() + 60; performance.now() < end;);
  };
  const a = realm('https://a.test/', hostSpin);
  const b = realm('https://b.test/', hostSpin);
  // one script at one address, which both pages run
  const cdn = `${SPIN}\nfunction shared(f) { f(); }`;
  for (const { engine } of [a, b]) {
    engine.exec(cdn, 'https://cdn.test/lib.js', 0);
  }
  a.engine.exec(
    'function ours() { spin(60); }\n' +
      // the host's, and the facade's on the way to it
      'function logs() { console.log("spin"); }\n' +
      'function sorts() { var big = []; for (var i = 0; i < 4e5; i++) big.push(i * 7919 % 400009); big.sort(); }',
    'https://a.test/a.js',
    0,
  );
  // what another origin's names itself as the page's, in either page
  const claim = '\n//# sourceURL=https://a.test/claimed.js';
  b.engine.exec(
    `function theirs() { spin(60); }${claim}`,
    'https://b.test/b.js',
    0,
  );
  a.engine.exec(
    `function opaque(f) { spin(60); f(); }` +
      `var evaluated = (0, eval)("(function evaluated() { spin(60); })${claim.replace('\n', '\\n')}");${claim}`,
    'https://opaque.test/o.js',
    0,
    true,
  );
  a.engine.exec(START, 'https://a.test/start.js', 0);
  a.engine.exec(
    'shared(ours); logs(); sorts(); opaque(function back() { spin(60); }); evaluated();',
    'https://a.test/run.js',
    0,
  );
  // another page's turn, while it samples
  b.engine.exec('shared(theirs);', 'https://b.test/run.js', 0);
  // sampled in itself every time, and not only where a runner is slow
  a.engine.exec(`spin(30); ${STOP}`, 'https://a.test/stop.js', 0);
  a.engine.call('__drain', null);
  const text = logs.find((l) => l.startsWith('trace '))?.slice(6);
  assert.ok(text, logs.join('\n'));
  const trace = JSON.parse(text) as ProfilerTrace;
  const names = new Set(trace.frames.map((f) => f.name));
  for (const name of ['ours', 'shared', 'spin', 'logs', 'sorts', 'back']) {
    assert.ok(names.has(name), `${name} of ${[...names].join()}`);
  }
  // and every one there is the page's, or a built-in it called
  const known = /^(ours|shared|spin|logs|sorts|back|now|sort|push|)$/;
  assert.deepEqual(
    [...names].filter((name) => !known.test(name)),
    [],
  );
  for (const resource of trace.resources) {
    assert.match(
      resource,
      /^https:\/\/(a\.test\/(a|start|run|stop)|cdn\.test\/lib)\.js$/,
    );
  }
  // a built-in is a name alone
  for (const f of trace.frames) {
    if (/^(now|sort|push)$/.test(f.name)) assert.deepEqual(f, { name: f.name });
  }
  // the other page's turn is samples with no stack, and so is the host's
  // where no function of the page's called it
  const bare = trace.samples.filter((s) => s.stackId === undefined);
  assert.ok(bare.length >= 3, String(bare.length));
  // a stack is whole: the page's function under what was left out
  const stackOf = (id: number | undefined): string[] =>
    id === undefined
      ? []
      : [
          trace.frames[trace.stacks[id].frameId].name,
          ...stackOf(trace.stacks[id].parentId),
        ];
  const stacks = trace.stacks.map((_, i) => stackOf(i).join('<'));
  assert.ok(
    stacks.some((s) => s.includes('spin<ours<shared')),
    stacks.join('\n'),
  );
  const at = trace.frames.find((f) => f.name === 'shared')!;
  assert.deepEqual([at.line, at.column], [2, 16]);
  // and nothing says what the engine was at, outside an isolated page
  assert.ok(trace.samples.every((s) => !('marker' in s)));
});

/** A page under a Document Policy, and each line it says that starts so. */
async function saying(
  policy: string | null,
  body: string,
  last: string,
  workers: Record<string, { text: string; policy?: string }> = {},
): Promise<string[]> {
  const logs: string[] = [];
  const headers = (given: string | null | undefined): [string, string][] =>
    given ? [['Document-Policy', given]] : [];
  await scriptedPage(
    `<script>${body}</script>`,
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    {
      scripts: {
        headers: headers(policy),
        log: (_level: string, text: string) => void logs.push(text),
        fetch: async ({ url }: { url: string }) => {
          const found = workers[url.slice(url.lastIndexOf('/') + 1)];
          return {
            url,
            status: found ? 200 : 404,
            statusText: '',
            headers: [
              ['content-type', 'text/javascript'],
              ...headers(found?.policy),
            ],
            redirected: false,
            body: found?.text ?? '',
          };
        },
      },
    },
  );
  for (const end = Date.now() + 15_000; Date.now() < end;) {
    if (logs.some((l) => l.startsWith(last))) break;
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.ok(
    logs.some((l) => l.startsWith(last)),
    `no "${last}" in:\n${logs.join('\n')}`,
  );
  return logs;
}

test('a profiler holds as many samples as it was asked to, says so, and stops once', async () => {
  const logs = await saying(
    'js-profiling',
    `${SPIN}
    [[], [{}], [{ sampleInterval: 10 }], [{ maxBufferSize: 1 }], [{ sampleInterval: -1, maxBufferSize: 1 }]].forEach(function (args) {
      try { Reflect.construct(Profiler, args); console.log('no throw'); } catch (e) { console.log(e.name); }
    });
    var from = performance.now(); // the first sample is taken as it starts
    var small = new Profiler({ sampleInterval: 1, maxBufferSize: 2 });
    console.log('made', small.sampleInterval, small.stopped);
    small.addEventListener('samplebufferfull', async function (e) {
      console.log('full', e.isTrusted, small.stopped);
      var t = await small.stop();
      var at = t.samples.map(function (s) { return s.timestamp; }), now = performance.now();
      console.log('holds', at.length, small.stopped, at.every(function (t, i) {
        return t <= now && t >= from && (!i || t >= at[i - 1]) && Math.round(t * 1000) % 100 === 0;
      }) ? 'in time' : [from].concat(at, now).join());
      small.stop().catch(function (e) { console.log('again', e.name); });
    });
    spin(80);`,
    'again',
  );
  assert.deepEqual(logs, [
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'RangeError',
    'made 10 false',
    'full true false',
    'holds 2 true in time',
    'again InvalidStateError',
  ]);
});

test('samples the runtime lists out of order are told in the order they were taken', async (t) => {
  const { Session } = await import('node:inspector');
  const post = Session.prototype.post as (...args: unknown[]) => void;
  t.after(() => (Session.prototype.post = post as never));
  // the runtime's own trace, with its third sample listed before its second
  Session.prototype.post = function (this: unknown, ...args: unknown[]) {
    const done = args[2] as
      | ((e: unknown, r: { profile: { timeDeltas: number[] } }) => void)
      | undefined;
    if (args[0] === 'Profiler.stop' && done) {
      args[2] = ((error, result) => {
        result.profile.timeDeltas.splice(0, 4, 1000, 20_000, -10_000, 15_000);
        done(error, result);
      }) as typeof done;
    }
    post.apply(this, args);
  } as never;
  const logs = await saying(
    'js-profiling',
    `${SPIN}
    var p = new Profiler({ sampleInterval: 10, maxBufferSize: 100 });
    spin(80);
    p.stop().then(function (t) {
      var at = t.samples.slice(0, 4).map(function (s) { return s.timestamp; });
      console.log('gaps', at.slice(1).map(function (t, i) { return Math.round(t - at[i]); }).join());
    });`,
    'gaps',
  );
  assert.deepEqual(logs, ['gaps 10,10,5']);
});

const TRIES =
  'var tried; try { new Profiler({ sampleInterval: 10, maxBufferSize: 10 }).stop(); tried = "made"; } catch (e) { tried = e.name; }';

test('a page profiles only where its Document Policy says so, and a worker by its own script’s', async () => {
  const worker = `${TRIES} postMessage(tried);`;
  const body = `${TRIES} console.log('page', tried);
    [['blob', URL.createObjectURL(new Blob([${JSON.stringify(worker)}]))], ['bare', 'bare.js'], ['own', 'own.js']].reduce(function (before, one) {
      return before.then(function () { return new Promise(function (go) {
        var w = new Worker(one[1]);
        w.onmessage = function (e) { console.log(one[0], e.data); w.terminate(); go(); };
      }); });
    }, Promise.resolve()).then(function () { console.log('done'); });`;
  const files = {
    'bare.js': { text: worker },
    'own.js': { text: worker, policy: 'js-profiling' },
  };
  assert.deepEqual(await saying('js-profiling', body, 'done', files), [
    'page made',
    'blob made',
    'bare NotAllowedError',
    'own made',
    'done',
  ]);
  assert.deepEqual(await saying(null, body, 'done', files), [
    'page NotAllowedError',
    'blob NotAllowedError',
    'bare NotAllowedError',
    'own made',
    'done',
  ]);
});

nodeTest('which Document Policies let a page profile', () => {
  const allows = (...values: string[]): boolean =>
    documentPolicyProfiles(values.map((v) => ['Document-Policy', v]));
  for (const yes of [
    'js-profiling',
    'js-profiling=?1',
    'force-load-at-top, js-profiling',
    'js-profiling-mode=eager',
    'js-profiling-mode=lazy;report-to=x',
  ]) {
    assert.ok(allows(yes), yes);
  }
  for (const no of [
    '',
    'js-profiling=?0',
    'js-profiling-mode=unknown',
    'js-profiling-mode',
    'xjs-profiling',
  ]) {
    assert.ok(!allows(no), no);
  }
  assert.ok(
    !documentPolicyProfiles([['Document-Policy-Report-Only', 'js-profiling']]),
  );
});
