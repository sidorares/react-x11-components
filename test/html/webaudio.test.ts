// Web Audio (`src/html/scripts/webaudio.ts`): the whole API, silent, as a
// page's scripts see it — its contexts and nodes, their errors, and what
// their document's being discarded does to them.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, findById, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

function textOf(node: { children?: unknown[]; data?: string } | null): string {
  if (!node) return '';
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map((n) => textOf(n as never)).join('');
}

/** What a document whose script is `code` said through `out(value)`, as
 *  JSON. */
async function said(code: string): Promise<unknown> {
  let handle!: ReturnType<typeof useHtmlHandle>;
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source:
        '<body><p id="out"></p><script>' +
        'function out(v) { document.getElementById("out").textContent = JSON.stringify(v); }' +
        'function name(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'function settles(p) { return p.then(function () { return "resolved"; },' +
        '  function (e) { return e.name; }); }' +
        '(async function () { try {' +
        code +
        '} catch (e) { out("threw " + e.name + ": " + e.message); } })();' +
        '</script></body>',
      partial: false,
      ref: handle.ref,
      baseUrl: 'https://example.test/',
      scripts: {},
    });
  }
  await renderX11(
    h(Doc),
    FONTS ? { width: 320, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const deadline = Date.now() + 8000;
  for (;;) {
    await act(() => new Promise((r) => setTimeout(r, 15)));
    const text = textOf(findById(handle.document, 'out') as never);
    if (text) return JSON.parse(text);
    assert.ok(Date.now() < deadline, 'the page said nothing');
  }
}

test('a context of a frame taken out is closed, and what it is asked rejects, as its document is no longer fully active', async () => {
  // WPT's webaudio audionode-iframe, promise-methods-after-discard,
  // startrendering-after-discard, *-detached-execution-context and
  // audiocontext-not-fully-active ("removed frame")
  const r = await said(`
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const win = frame.contentWindow;
    const { AudioContext: FrameAudioContext, OfflineAudioContext: FrameOffline } = win;
    const context = new FrameAudioContext();
    const offline = new FrameOffline({ length: 1, sampleRate: 48000 });
    const r = [
      FrameAudioContext === AudioContext,
      context instanceof AudioContext,
      context instanceof FrameAudioContext,
      offline instanceof OfflineAudioContext,
    ];
    context.createOscillator().connect(context.destination);
    frame.remove();
    r.push(context.state);
    r.push(await settles(context.suspend()), await settles(context.resume()),
      await settles(context.close()),
      await settles(context.decodeAudioData(new ArrayBuffer(1))),
      await settles(offline.startRendering()),
      await settles(offline.decodeAudioData(new ArrayBuffer(1))));
    r.push(name(() => new FrameAudioContext()),
      name(() => new FrameOffline(1, 1, 48000)));
    // the page's own are the page's, which nothing discarded
    const own = new AudioContext();
    r.push(await settles(own.suspend()), own.state,
      await settles(new OfflineAudioContext(1, 1, 48000).startRendering()));
    out(r);
  `);
  assert.deepEqual(r, [
    false,
    true,
    true,
    true,
    'closed',
    ...Array(6).fill('InvalidStateError'),
    'InvalidStateError',
    'InvalidStateError',
    'resolved',
    'suspended',
    'resolved',
  ]);
});

test('a context of a frame still in the document runs as the page’s does', async () => {
  const r = await said(`
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const context = new frame.contentWindow.AudioContext();
    await new Promise((go) => { context.onstatechange = go; });
    const r = [context.state];
    r.push(await settles(context.suspend()), context.state,
      await settles(context.close()), context.state);
    const offline = new frame.contentWindow.OfflineAudioContext(1, 128, 44100);
    r.push((await offline.startRendering()).length);
    out(r);
  `);
  assert.deepEqual(r, [
    'running',
    'resolved',
    'suspended',
    'resolved',
    'closed',
    128,
  ]);
});

test('a parameter’s values are floats, and a number past the largest float is a TypeError', async () => {
  // WPT's webaudio pannernode-setposition-throws, ctor-panner,
  // dynamicscompressor-basic, audioparam-nominal-range and
  // audioparam-exceptional-values (Web IDL 3.2.5; Web Audio 1, 1.6.1)
  const r = await said(`
    const name = (f) => { try { f(); return 'none'; } catch (e) { return e.name; } };
    const FLT_MAX = 3.4028234663852886e38;
    const c = new OfflineAudioContext(1, 128, 8000);
    const panner = new PannerNode(c, { positionX: Math.SQRT2 });
    const gain = new GainNode(c);
    const before = [panner.positionX.value, panner.positionY.value];
    const r = [
      panner.positionX.value === Math.fround(Math.SQRT2),
      new DynamicsCompressorNode(c).attack.value === Math.fround(0.003),
      new BiquadFilterNode(c).gain.maxValue === Math.fround(40 * Math.fround(Math.log10(FLT_MAX))),
      name(() => panner.setPosition(1, 2 * FLT_MAX, 0)),
      // nothing set where one of them is refused
      panner.positionX.value === before[0] && panner.positionY.value === before[1],
      name(() => c.listener.setOrientation(0, 0, -1, 0, -2 * FLT_MAX, 0)),
      name(() => { gain.gain.value = 2 * FLT_MAX; }),
      name(() => gain.gain.setValueAtTime(FLT_MAX, 0)),
      // a value a float holds no more than 0 is 0, which a ramp cannot reach
      name(() => gain.gain.exponentialRampToValueAtTime(1e-100, 1)),
      name(() => new GainNode(c, { gain: Infinity })),
    ];
    gain.gain.value = 0.1;
    r.push(gain.gain.value === Math.fround(0.1));
    out(r);
  `);
  assert.deepEqual(r, [
    true,
    true,
    true,
    'TypeError',
    true,
    'TypeError',
    'TypeError',
    'none',
    'RangeError',
    'TypeError',
    true,
  ]);
});

test('a processor registers the parameters its descriptors say, checked as Web Audio checks them, from a module of a blob URL', async () => {
  // WPT's webaudio audioworklet-audioparam-range, -audioparam-iterable,
  // audioworkletglobalscope-sample-rate, k-rate-audioworklet and
  // audioworkletnode-constructor-no-coop-coep (Web Audio 1, 1.32.2.1)
  const r = await said(`
    const module = (code, type = 'application/javascript') =>
      URL.createObjectURL(new Blob([code], { type }));
    const ctx = new OfflineAudioContext(1, 128, 8000);
    const made = (name, options) => { try { new AudioWorkletNode(ctx, name, options); return 'made'; } catch (e) { return e.name; } };
    const r = [await settles(ctx.audioWorklet.addModule(module('registerProcessor("text", class {});', 'text/plain')))];
    r.push(made('text'));
    await ctx.audioWorklet.addModule(module(\`
      const outcome = (what, f) => {
        try { f(); } catch (e) { registerProcessor(what + ' ' + e.name, class {}); }
      };
      registerProcessor('params', class extends AudioWorkletProcessor {
        static get parameterDescriptors() {
          return new Set([{ name: 'gain', defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
            { name: 'half', maxValue: sampleRate / 2 }]);
        }
      });
      outcome('range', () => registerProcessor('range', class {
        static get parameterDescriptors() { return [{ name: 'x', defaultValue: 3, maxValue: 2 }]; } }));
      outcome('twice', () => registerProcessor('twice', class {
        static get parameterDescriptors() { return [{ name: 'x' }, { name: 'x' }]; } }));
      outcome('number', () => registerProcessor('number', class {
        static get parameterDescriptors() { return 4; } }));
      outcome('nameless', () => registerProcessor('nameless', class {
        static get parameterDescriptors() { return [{}]; } }));
      outcome('arrow', () => registerProcessor('arrow', () => {}));
      outcome('empty', () => registerProcessor('', class {}));
      outcome('again', () => registerProcessor('params', class {}));
    \`));
    for (const name of ['range', 'twice', 'number', 'nameless', 'arrow']) r.push(made(name));
    r.push(['range InvalidStateError', 'twice NotSupportedError', 'number TypeError',
      'nameless TypeError', 'arrow TypeError', 'empty NotSupportedError', 'again NotSupportedError']
      .map((name) => made(name)).join(' '));
    const node = new AudioWorkletNode(ctx, 'params', { parameterData: { gain: 0.25, other: 3 } });
    const gain = node.parameters.get('gain');
    const half = node.parameters.get('half');
    r.push([...node.parameters.keys()].join(' '), node.parameters.size,
      [gain.defaultValue, gain.minValue, gain.maxValue, gain.automationRate, gain.value].join(' '),
      [half.defaultValue, half.maxValue, half.automationRate].join(' '),
      node.parameters[Symbol.iterator] === node.parameters.entries);
    const memory = new WebAssembly.Memory({ shared: true, initial: 1, maximum: 1 });
    r.push(made('params', { processorOptions: { buffer: memory.buffer } }),
      made('params', { processorOptions: { a: [1, 'b'] } }));
    out(r);
  `);
  assert.deepEqual(r, [
    'AbortError',
    'InvalidStateError',
    ...Array(5).fill('InvalidStateError'),
    'made made made made made made made',
    'gain half',
    2,
    '0.5 0 1 k-rate 0.25',
    '0 4000 a-rate',
    true,
    'DataCloneError',
    'made',
  ]);
});

test('a context’s suspend, resume and close settle before statechange tells of them, a task later', async () => {
  // WPT's webaudio audiocontext-suspend-resume-close (testAudioContext) and
  // suspend-after-construct: the promise first, then the state, then the
  // event in a task of its own (Web Audio 1, 1.2.3)
  const r = await said(`
    const ctx = new AudioContext();
    const r = [];
    let told = 0;
    const telling = (n) => new Promise((go) => {
      ctx.onstatechange = () => { r.push('statechange ' + ctx.state); if (++told === n) go(); };
    });
    const changes = telling(2);
    const resume = ctx.resume().then(() => r.push('resumed ' + ctx.state));
    const suspend = ctx.suspend().then(() => r.push('suspended ' + ctx.state));
    await resume; await suspend; await changes;
    const closed = telling(3);
    const close = ctx.close().then(() => r.push('closed ' + ctx.state));
    // a second close is refused at once, before the first is done
    r.push(await settles(ctx.close()), await settles(ctx.resume()));
    await close; await closed;
    out(r);
  `);
  assert.deepEqual(r, [
    'resumed running',
    'suspended suspended',
    // the change to running is told once the suspension is done, as it
    // was the task before it that made it
    'statechange suspended',
    'statechange suspended',
    'InvalidStateError',
    'InvalidStateError',
    'closed closed',
    'statechange closed',
  ]);
});

test('an offline context runs, suspends where it was asked to, resumes, and ends a quantum on, closed after its promise and before complete', async () => {
  // WPT's webaudio current-time-block-size, audiocontext-suspend-resume and
  // audiocontext-suspend-resume-close (testOfflineAudioContext)
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 1000, 12800);
    const r = [];
    ctx.onstatechange = () => r.push('statechange ' + ctx.state + ' ' + ctx.currentTime * 12800);
    ctx.oncomplete = () => r.push('complete ' + ctx.state);
    // before it renders: resume refused, a suspension of no time a TypeError
    r.push(await settles(ctx.resume()), await settles(ctx.suspend()),
      await settles(ctx.suspend(-1)), await settles(ctx.suspend(1000 / 12800)));
    const at = ctx.suspend(200 / 12800).then(() => {
      r.push('suspended at ' + ctx.currentTime * 12800 + ' ' + ctx.state);
      // the same quantum twice, and one gone by
      return Promise.all([settles(ctx.suspend(256 / 12800)), settles(ctx.suspend(0))]);
    }).then((two) => { r.push(two.join(' ')); return ctx.resume(); })
      .then(() => r.push('resumed ' + ctx.state));
    const rendered = ctx.startRendering().then((b) => r.push('rendered ' + b.length + ' ' + ctx.state));
    r.push(ctx.state);
    await at; await rendered;
    await new Promise((go) => setTimeout(go, 0));
    r.push(ctx.currentTime * 12800, await settles(ctx.resume()), await settles(ctx.suspend(0)),
      await settles(ctx.startRendering()));
    out(r);
  `);
  assert.deepEqual(r, [
    'InvalidStateError',
    'TypeError',
    'InvalidStateError',
    'InvalidStateError',
    'suspended',
    'statechange running 0',
    'suspended at 256 suspended',
    'InvalidStateError InvalidStateError',
    'statechange suspended 256',
    'resumed running',
    'statechange running 256',
    'complete closed',
    'rendered 1000 closed',
    'statechange closed 1024',
    1024,
    'InvalidStateError',
    'InvalidStateError',
    'InvalidStateError',
  ]);
});

test('each node’s channel count, mode and interpretation take what Web Audio lets it, and refuse the rest with its error', async () => {
  // WPT's webaudio destination, ctor-channelsplitter, ctor-channelmerger,
  // ctor-dynamicscompressor, ctor-convolver, ctor-panner,
  // ctor-stereopanner, stereopannernode-basic, audiochannelmerger-basic and
  // ctor-offlineaudiocontext (Web Audio 1, 1.5.4)
  const r = await said(`
    const set = (node, key, value) => { try { node[key] = value; return node[key]; } catch (e) { return e.name; } };
    const make = (f) => { try { f(); return 'made'; } catch (e) { return e.name; } };
    const ac = new AudioContext();
    const off = new OfflineAudioContext(3, 128, 8000);
    const splitter = new ChannelSplitterNode(off, { numberOfOutputs: 4 });
    const merger = new ChannelMergerNode(off);
    const r = {
      destination: [ac.destination.maxChannelCount, set(ac.destination, 'channelCount', 3),
        set(ac.destination, 'channelCount', 0), set(ac.destination, 'channelCount', 1)],
      offline: [off.destination.channelCount, off.destination.maxChannelCount,
        set(off.destination, 'channelCount', 3), set(off.destination, 'channelCount', 2),
        set(off.destination, 'channelCountMode', 'max')],
      splitter: [splitter.channelCount, splitter.channelInterpretation,
        set(splitter, 'channelCount', 7), set(splitter, 'channelCountMode', 'max'),
        set(splitter, 'channelInterpretation', 'speakers'), set(splitter, 'channelInterpretation', 'bogus'),
        make(() => new ChannelSplitterNode(off, { channelCount: 3 })),
        make(() => new ChannelSplitterNode(off, { channelInterpretation: 'speakers' }))],
      merger: [set(merger, 'channelCount', 3), set(merger, 'channelCountMode', 'max'),
        make(() => new ChannelMergerNode(off, { channelCount: 2 }))],
      stereo: [],
      script: [],
    };
    for (const Node of [DynamicsCompressorNode, ConvolverNode, PannerNode, StereoPannerNode]) {
      const node = new Node(off);
      r.stereo.push([node.channelCountMode, set(node, 'channelCountMode', 'max'), node.channelCountMode,
        set(node, 'channelCount', 3), set(node, 'channelCount', 1),
        make(() => new Node(off, { channelCountMode: 'max' })),
        make(() => new Node(off, { channelCountMode: 'bogus' }))].join(' '));
    }
    const script = ac.createScriptProcessor(256, 1, 1);
    r.script.push(set(script, 'channelCount', 2), set(script, 'channelCountMode', 'max'));
    out(r);
  `);
  assert.deepEqual(r, {
    destination: [2, 'IndexSizeError', 'NotSupportedError', 1],
    offline: [3, 3, 3, 'InvalidStateError', 'InvalidStateError'],
    splitter: [
      4,
      'discrete',
      'InvalidStateError',
      'InvalidStateError',
      'InvalidStateError',
      'discrete',
      'InvalidStateError',
      'InvalidStateError',
    ],
    merger: ['InvalidStateError', 'InvalidStateError', 'InvalidStateError'],
    stereo: Array(4).fill(
      'clamped-max NotSupportedError clamped-max NotSupportedError 1 NotSupportedError TypeError',
    ),
    script: ['NotSupportedError', 'NotSupportedError'],
  });
});

test('a node’s processor is made in its worklet’s scope with its options and a port to it, and the scope’s own port is the worklet’s', async () => {
  // WPT's webaudio audioworkletprocessor-options, processor-construction-port,
  // audioworklet-registerprocessor-constructor, -registerprocessor-dynamic,
  // audioworkletglobalscope-creation-time, audioworklet-messageport and
  // audioworkletnode-onerror (Web Audio 1, 1.32.4.2)
  const r = await said(`
    const module = (code) =>
      URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    const ctx = new OfflineAudioContext(1, 128, 8000);
    const heard = (port) => new Promise((go) => { port.onmessage = (e) => go(e.data); });
    const r = [ctx.audioWorklet.port instanceof MessagePort];
    const told = heard(ctx.audioWorklet.port);
    await ctx.audioWorklet.addModule(module(\`
      port.postMessage({ type: 'evaluated', rate: sampleRate });
      port.onmessage = (e) => port.postMessage(['echo', e.data]);
      registerProcessor('echo', class extends AudioWorkletProcessor {
        constructor(options) {
          super();
          this.port.postMessage({ options, frame: currentFrame });
          this.port.onmessage = (e) => {
            if (e.data === 'register') registerProcessor('later', class extends AudioWorkletProcessor {});
            this.port.postMessage({ back: e.data, buffer: new Float32Array([1, 2]) });
          };
        }
      });
      registerProcessor('twice', class extends AudioWorkletProcessor {
        constructor() {
          super();
          let name = 'none';
          try { new AudioWorkletProcessor(); } catch (e) { name = e.name; }
          this.port.postMessage(name);
        }
      });
      registerProcessor('throws', class extends AudioWorkletProcessor {
        constructor() { super(); throw new RangeError('no'); }
      });
    \`));
    r.push(JSON.stringify(await told));
    const echo = heard(ctx.audioWorklet.port);
    ctx.audioWorklet.port.postMessage({ a: [1, 'b'] });
    r.push(JSON.stringify(await echo));
    const node = new AudioWorkletNode(ctx, 'echo', { processorOptions: { n: 1, list: [0, 1] } });
    const made = await heard(node.port);
    r.push(JSON.stringify(made));
    const back = heard(node.port);
    node.port.postMessage('register');
    const reply = await back;
    r.push(reply.back, reply.buffer instanceof Float32Array, reply.buffer.join(' '));
    r.push(name(() => new AudioWorkletNode(ctx, 'later')));
    r.push(await heard(new AudioWorkletNode(ctx, 'twice').port));
    const throws = new AudioWorkletNode(ctx, 'throws');
    const error = await new Promise((go) => { throws.onprocessorerror = go; });
    r.push(error instanceof ErrorEvent, error.message, error.lineno > 0 && error.colno > 0,
      error.filename.startsWith('blob:'));
    const blobbed = new AudioWorkletNode(ctx, 'echo', { processorOptions: { blob: new Blob(['x']) } });
    r.push((await new Promise((go) => { blobbed.onprocessorerror = go; })).type);
    out(r);
  `);
  assert.deepEqual(r, [
    true,
    '{"type":"evaluated","rate":8000}',
    '["echo",{"a":[1,"b"]}]',
    '{"options":{"numberOfInputs":1,"numberOfOutputs":1,"processorOptions":{"n":1,"list":[0,1]}},"frame":0}',
    'register',
    true,
    '1 2',
    'none',
    'TypeError',
    true,
    'no',
    true,
    true,
    'processorerror',
  ]);
});

test('what a worklet’s port posts reaches the page made in the page’s realm, and what a scope cannot clone, a function, never leaves it', async () => {
  // the scope is a context of the host's (`worklet-scope.ts`): a message
  // crosses as a string and is made again here, so nothing it hands over
  // is an object of another realm, and an error the host made for it (an
  // `import()` refused) arrives as one of the page's
  const r = await said(`
    const module = (code) =>
      URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    const ctx = new OfflineAudioContext(1, 128, 8000);
    await ctx.audioWorklet.addModule(module(\`
      registerProcessor('leaks', class extends AudioWorkletProcessor {
        constructor() {
          super();
          let refused = 'none';
          try { this.port.postMessage({ f: () => 1 }); } catch (e) { refused = e.name; }
          this.port.postMessage({ plain: [1, 'two'], refused });
          this.port.postMessage(new RangeError('made there'));
          import('./x.js').catch((e) => this.port.postMessage(e));
        }
      });
    \`));
    const node = new AudioWorkletNode(ctx, 'leaks');
    const got = [];
    await new Promise((go) => {
      node.port.onmessage = (e) => { got.push(e.data); if (got.length === 3) go(); };
    });
    const ours = (v) => v.constructor === Object || v.constructor === RangeError ||
      v.constructor === TypeError;
    const reaches = (v) => String(v.constructor.constructor('return typeof process')());
    out([JSON.stringify(got[0]), ours(got[0]), Array.isArray(got[0].plain),
      got[1] instanceof RangeError, got[1].message, ours(got[1]), reaches(got[1]),
      got[2] instanceof TypeError, ours(got[2]), reaches(got[2])]);
  `);
  assert.deepEqual(r, [
    '{"plain":[1,"two"],"refused":"DataCloneError"}',
    true,
    true,
    true,
    'made there',
    true,
    'undefined',
    true,
    true,
    'undefined',
  ]);
});

test('the host takes a string or a number from a worklet scope’s hook and nothing else, and never coerces an object one answers', async () => {
  // the scope's own hooks are fixed before any module runs, so this one is
  // put in from outside, standing in for a hook that ever slipped: what it
  // answers is no string, and the host never runs its `toString`
  const vm = await import('node:vm');
  const { PageWorklets } =
    await import('../../src/html/scripts/worklet-host.js');
  const worklets = new PageWorklets({
    fetch: async () => null,
    compiles: () => ({ strings: false, wasm: false }),
  });
  type Hooked = {
    _scope(id: number, kind: string, sampleRate: number): { context: object };
    _hook(scope: object, name: string, args: unknown[]): unknown;
  };
  const host = worklets as unknown as Hooked;
  const scope = host._scope(1, 'audio', 8000);
  vm.runInContext(
    `globalThis.coerced = false;
     globalThis.__answer = () => ({ toString() { coerced = true; return 'ok'; } });
     globalThis.__said = () => 'said';
     globalThis.__count = () => 7;`,
    scope.context as never,
  );
  assert.equal(host._hook(scope, '__answer', []), null);
  assert.equal(vm.runInContext('coerced', scope.context as never), false);
  assert.equal(host._hook(scope, '__said', []), 'said');
  assert.equal(host._hook(scope, '__count', []), 7);
});
