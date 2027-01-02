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
async function said(
  code: string,
  scripts: Record<string, unknown> = {},
): Promise<unknown> {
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
      scripts,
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

test('a frame’s constructor kept from before it navigated makes nothing, as its document is no longer fully active, and its window has new ones', async () => {
  // WPT's audiocontext-not-fully-active ("navigated frame"): HTML gives a
  // document that is no initial about:blank's successor a new window
  // (7.4.6.2), whose constructors the old ones are not
  const r = await said(`
    const frame = document.createElement('iframe');
    const loaded = () => new Promise((go) => (frame.onload = go));
    frame.srcdoc = '<p>one';
    document.body.appendChild(frame);
    await loaded();
    const kept = frame.contentWindow.AudioContext;
    const ok = new kept() instanceof AudioContext;
    frame.srcdoc = '<p>two';
    await loaded();
    const fresh = frame.contentWindow.AudioContext;
    out([ok, name(() => new kept()), fresh !== kept, new fresh() instanceof AudioContext]);
  `);
  assert.deepEqual(r, [true, 'InvalidStateError', true, true]);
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

test('cancelScheduledValues takes away a value curve its time falls inside, and keeps an event at the curve’s start', async () => {
  // Web Audio 1, 1.6.2, as WPT's cancel-scheduled-values has it
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 4096, 4096);
    const source = new ConstantSourceNode(ctx);
    const gain = new GainNode(ctx);
    source.connect(gain).connect(ctx.destination);
    gain.gain.setValueAtTime(0.5, 0);
    gain.gain.setValueAtTime(1.5, 0.25);
    gain.gain.setValueCurveAtTime([1, -1], 0.25, 0.25);
    gain.gain.cancelScheduledValues(0.3);
    source.start();
    const data = (await ctx.startRendering()).getChannelData(0);
    out([data[400], data[1200], data[2400]]);
  `);
  assert.deepEqual(r, [0.5, 1.5, 1.5]);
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
    // running as startRendering returns, and told so a task later
    'running',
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

test('an offline context renders its graph a quantum at a time: sources, gains, delays, parameters with their inputs, and channels mixed as speakers do', async () => {
  // Web Audio 1, 2.4 and 1.5.5: a constant source through a gain whose
  // parameter a second source drives, a buffer source played at half speed
  // through a delay, and a mono source up-mixed into a stereo destination
  const r = await said(`
    const rate = 8000;
    const ctx = new OfflineAudioContext(2, 512, rate);
    const one = new ConstantSourceNode(ctx, { offset: 0.5 });
    const gain = new GainNode(ctx, { gain: 1 });
    const drive = new ConstantSourceNode(ctx, { offset: 1 });
    drive.connect(gain.gain);
    one.connect(gain).connect(ctx.destination);
    one.start(64 / rate);
    one.stop(128 / rate);
    drive.start();
    const buffer = new AudioBuffer({ length: 4, sampleRate: rate });
    buffer.getChannelData(0).set([0, 1, 2, 3]);
    const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: 0.5 });
    // a time a float holds exactly, 250 frames
    const delay = new DelayNode(ctx, { delayTime: 1 / 32 });
    source.connect(delay).connect(ctx.destination);
    source.start();
    const ramp = new ConstantSourceNode(ctx, { offset: 0 });
    ramp.offset.setValueAtTime(0, 384 / rate);
    ramp.offset.linearRampToValueAtTime(1, 388 / rate);
    ramp.connect(ctx.destination);
    ramp.start();
    const b = await ctx.startRendering();
    const l = b.getChannelData(0);
    const right = b.getChannelData(1);
    out([l[63], l[64], l[127], l[128], Array.from(l.slice(250, 258)),
      Array.from(l.slice(384, 389)), right[64] === l[64]]);
  `);
  assert.deepEqual(r, [
    0,
    // 0.5 at a gain of 1 plus the 1 driving it
    1,
    1,
    0,
    // half speed: each frame of the buffer and the halfway point between,
    // and past the last the line through the last two going on
    [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
    [0, 0.25, 0.5, 0.75, 1],
    true,
  ]);
});

test('a context renders in quanta of its renderSizeHint, which is checked as Web Audio checks it', async () => {
  // Web Audio 1, AudioContextOptions: a number is honoured from 1 to six
  // seconds of frames, a keyword is 128, and a script processor's buffer is
  // a whole number of quanta
  const r = await said(`
    const sizes = [undefined, 'default', 'hardware', 13, 500].map((hint) =>
      new OfflineAudioContext({ length: 100, sampleRate: 8000, renderSizeHint: hint })
        .renderQuantumSize);
    const refused = [0, -1, 48001].map((hint) => name(() =>
      new OfflineAudioContext({ length: 100, sampleRate: 8000, renderSizeHint: hint })));
    const odd = new OfflineAudioContext({ length: 1000, sampleRate: 8000, renderSizeHint: 100 });
    const processor = name(() => odd.createScriptProcessor(256, 1, 1));
    // a render of quanta of 100 frames comes to what one of 128 does
    const render = async (hint) => {
      const ctx = new OfflineAudioContext({ length: 1000, sampleRate: 8000, renderSizeHint: hint });
      const one = new ConstantSourceNode(ctx, { offset: 0.25 });
      one.connect(ctx.destination);
      one.start(130 / 8000);
      one.stop(770 / 8000);
      const data = (await ctx.startRendering()).getChannelData(0);
      return [data[129], data[130], data[769], data[770]];
    };
    out([sizes, refused, processor, await render(100), await render(undefined)]);
  `);
  assert.deepEqual(r, [
    [128, 128, 128, 13, 500],
    ['NotSupportedError', 'NotSupportedError', 'NotSupportedError'],
    'NotSupportedError',
    [0, 0.25, 0.25, 0],
    [0, 0.25, 0.25, 0],
  ]);
});

test('a context’s playback stats hold still within a task and move after an await', async () => {
  // Web Audio 1, AudioPlaybackStats: the same object each read, all 0
  // before it plays, and a read's numbers kept until a microtask
  const r = await said(`
    const ctx = new AudioContext();
    const stats = ctx.playbackStats;
    const before = stats.toJSON();
    await new Promise((go) => setTimeout(go, 200));
    const played = stats.totalDuration;
    const start = performance.now();
    while (performance.now() - start < 60);
    const held = stats.totalDuration === played;
    await Promise.resolve();
    const moved = stats.totalDuration > played;
    out([ctx.playbackStats === stats, Object.values(before), played > 0, held, moved,
      Object.keys(stats.toJSON()), Object.prototype.toString.call(stats)]);
  `);
  assert.deepEqual(r, [
    true,
    [0, 0, 0, 0, 0, 0],
    true,
    true,
    true,
    [
      'underrunDuration',
      'underrunEvents',
      'totalDuration',
      'averageLatency',
      'minimumLatency',
      'maximumLatency',
    ],
    '[object AudioPlaybackStats]',
  ]);
});

test('a context plays to a sink it is told of, suspended around a change, and refuses a device there is not', async () => {
  // Web Audio 1, 1.2.3 and 1.2.4: the default sink is the empty string, a
  // silent one an AudioSinkInfo, and a change resolves before sinkchange
  const r = await said(`
    const ctx = new AudioContext();
    await new Promise((go) => ctx.addEventListener('statechange', go, { once: true }));
    const events = [];
    ctx.onstatechange = () => events.push('statechange ' + ctx.state);
    ctx.onsinkchange = () => events.push('sinkchange ' + ctx.sinkId.type);
    const before = ctx.sinkId;
    await ctx.setSinkId({ type: 'none' }).then(() => events.push('resolved'));
    // until the context runs again, which it says from a timer of its own
    // after the change: a fixed wait could come first on a loaded runner
    for (let tries = 0; tries < 200 && !events.includes('statechange running'); tries += 1) {
      await new Promise((go) => setTimeout(go, 10));
    }
    const refused = [
      await settles(ctx.setSinkId('no-such-device')),
      await settles(ctx.setSinkId({ type: 'loud' })),
    ];
    const told = events.slice();
    const pending = settles(ctx.setSinkId(''));
    await ctx.close();
    const erred = new AudioContext({ sinkId: 'no-such-device' });
    const error = await new Promise((go) => { erred.onerror = () => go('error'); });
    out([before, told, refused, await pending, erred.sinkId,
      error, Object.prototype.toString.call(ctx.sinkId)]);
  `);
  assert.deepEqual(r, [
    '',
    [
      'resolved',
      'statechange suspended',
      'sinkchange none',
      'statechange running',
    ],
    ['NotFoundError', 'TypeError'],
    'InvalidStateError',
    '',
    'error',
    '[object AudioSinkInfo]',
  ]);
});

test('an offline context renders a chunk at a time, each its own frames, and close aborts what is queued', async () => {
  // incremental rendering: a chunk is rounded up to whole quanta and cut to
  // what is left of a length, a null length has no end, and a render asked
  // for once every frame is taken is an InvalidStateError
  const r = await said(`
    const make = (length) =>
      new OfflineAudioContext({ length, sampleRate: 8000, renderSizeHint: 100 });
    const ctx = make(450);
    const ramp = new AudioBuffer({ length: 450, sampleRate: 8000 });
    ramp.getChannelData(0).set(Float32Array.from({ length: 450 }, (_, i) => i));
    const source = new AudioBufferSourceNode(ctx, { buffer: ramp });
    source.connect(ctx.destination);
    source.start();
    const chunks = [ctx.startRendering(150), ctx.startRendering(), ];
    const refused = await settles(ctx.startRendering(1));
    const buffers = await Promise.all(chunks);
    const shape = buffers.map((b) => [b.length, b.getChannelData(0)[0], b.getChannelData(0)[b.length - 1]]);
    const open = make(null);
    const first = (await open.startRendering()).length;
    const queued = settles(open.startRendering(5));
    await open.close();
    out([shape, refused, ctx.state, open.length, first, await queued, open.state]);
  `);
  assert.deepEqual(r, [
    [
      [200, 0, 199],
      [250, 200, 449],
    ],
    'InvalidStateError',
    'closed',
    null,
    100,
    'AbortError',
    'closed',
  ]);
});

test('an offline context’s length is null where its options give none, and its sample rate is required', async () => {
  // OfflineAudioContextOptions: unsigned long? length = null
  const r = await said(`
    const ctx = new OfflineAudioContext({ sampleRate: 12345 });
    out([ctx.length, ctx.sampleRate, name(() => new OfflineAudioContext({ length: 42 }))]);
  `);
  assert.deepEqual(r, [null, 12345, 'TypeError']);
});

test('a context’s destination has one input and one output, as Web Audio’s table has it', async () => {
  const r = await said(`
    const offline = new OfflineAudioContext(1, 128, 8000);
    const d = offline.destination;
    out([d.numberOfInputs, d.numberOfOutputs, name(() => d.connect())]);
  `);
  assert.deepEqual(r, [1, 1, 'TypeError']);
});

test('a buffer copies to and from no view on shared memory, as its arguments take no [AllowShared]', async () => {
  const r = await said(`
    const buffer = new AudioBuffer({ length: 4, sampleRate: 8000 });
    const shared = new Float32Array(
      new WebAssembly.Memory({ shared: true, initial: 1, maximum: 1 }).buffer);
    const plain = new Float32Array(4);
    out([
      name(() => buffer.copyFromChannel(shared, 0)),
      name(() => buffer.copyToChannel(shared, 0)),
      name(() => buffer.copyFromChannel(plain, 0)),
    ]);
  `);
  assert.deepEqual(r, ['TypeError', 'TypeError', 'none']);
});

test('a parameter that comes to no number is its default, and an event set for a time gone by is set for now', async () => {
  // Web Audio 1, 1.6.2 and 1.6.3, as WPT's nan-param and
  // retrospective-setValueAtTime have them
  const r = await said(`
    const rate = 8000;
    const ctx = new OfflineAudioContext(1, 256, rate);
    const source = new ConstantSourceNode(ctx, { offset: 1 });
    const gain = new GainNode(ctx);
    gain.gain.value = 0.25;
    // NaN reaches the parameter through its input, from a buffer's samples
    const nanBuffer = new AudioBuffer({ length: 256, sampleRate: rate });
    nanBuffer.getChannelData(0).fill(NaN);
    const nan = new AudioBufferSourceNode(ctx, { buffer: nanBuffer });
    nan.connect(gain.gain);
    source.connect(gain).connect(ctx.destination);
    source.start();
    nan.start(64 / rate);
    const later = new ConstantSourceNode(ctx, { offset: 1 });
    const step = new GainNode(ctx, { gain: 1 });
    later.connect(step).connect(ctx.destination);
    later.start();
    ctx.suspend(128 / rate).then(() => {
      // half the time that has gone by: now
      step.gain.setValueAtTime(3, ctx.currentTime / 2);
      ctx.resume();
    });
    const b = (await ctx.startRendering()).getChannelData(0);
    out([b[0], b[64], b[127], b[128]]);
  `);
  // 0.25 + 1, then the gain's default of 1 + 1, then 1 + 3
  assert.deepEqual(r, [1.25, 2, 2, 4]);
});

test('a linear ramp from one value is its default and a ramp of the difference, to the float', async () => {
  // Web Audio 1, 1.6.4, as WPT's k-rate-audiobuffersource-connections has
  // it: a playbackRate ramped from 1 to 2 plays as one held at 1 with a
  // constant source ramped from 0 to 1 added in, sample for sample, where
  // the step the ramp takes is rounded to a float before it is added
  const r = await said(`
    const ctx = new OfflineAudioContext(2, 2000, 8000);
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    merger.connect(ctx.destination);
    const ramp = new AudioBuffer({ length: 2000, sampleRate: 8000 });
    const data = ramp.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = i / data.length;
    const ref = new AudioBufferSourceNode(ctx, { buffer: ramp });
    const tst = new AudioBufferSourceNode(ctx, { buffer: ramp });
    ref.playbackRate.setValueAtTime(1, 0);
    ref.playbackRate.linearRampToValueAtTime(2, 0.25);
    const mod = new ConstantSourceNode(ctx, { offset: 0 });
    mod.offset.setValueAtTime(0, 0);
    mod.offset.linearRampToValueAtTime(1, 0.25);
    mod.connect(tst.playbackRate);
    ref.connect(merger, 0, 0);
    tst.connect(merger, 0, 1);
    ref.start();
    tst.start();
    mod.start();
    const out_ = await ctx.startRendering();
    const a = out_.getChannelData(0);
    const b = out_.getChannelData(1);
    let differ = 0;
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) differ += 1;
    out(differ);
  `);
  assert.equal(r, 0);
});

test('a ramp whose end has gone by ends now, as a ramp to the time the context is at', async () => {
  // Web Audio 1, 1.6.2, as WPT's retrospective ramps have it
  const r = await said(`
    const render = async (endOf) => {
      const ctx = new OfflineAudioContext(1, 1024, 8000);
      const source = new ConstantSourceNode(ctx);
      const gain = new GainNode(ctx);
      source.connect(gain).connect(ctx.destination);
      ctx.suspend(128 / 8000).then(() => {
        gain.gain.linearRampToValueAtTime(0.1, endOf(ctx.currentTime));
        gain.gain.exponentialRampToValueAtTime(0.9, 1024 / 8000);
        ctx.resume();
      });
      source.start();
      return Array.from((await ctx.startRendering()).getChannelData(0).slice(128));
    };
    const late = await render((now) => now / 2);
    const now = await render((now) => now);
    out(late.every((v, i) => v === now[i]) && late[0] !== late[800]);
  `);
  assert.equal(r, true);
});

test('an oscillator refuses a periodicWave that is no PeriodicWave, null among them', async () => {
  // Web IDL: OscillatorOptions' periodicWave is a PeriodicWave, not nullable
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 128, 8000);
    out([
      name(() => new OscillatorNode(ctx, { periodicWave: null })),
      name(() => new OscillatorNode(ctx, { periodicWave: {} })),
      name(() => new OscillatorNode(ctx, { periodicWave: new PeriodicWave(ctx) })),
    ]);
  `);
  assert.deepEqual(r, ['TypeError', 'TypeError', 'none']);
});

test('an oscillator past Nyquist is silent, and a buffer source’s rate takes what is connected to its parameters', async () => {
  // Web Audio 1, 1.27 and 1.9.4: detune takes the oscillator over Nyquist
  // from frame 128 on; a constant source of 0.5 into playbackRate, whose
  // own value is 0, plays the buffer at half speed
  const r = await said(`
    const rate = 8000;
    const ctx = new OfflineAudioContext(1, 256, rate);
    const tone = new OscillatorNode(ctx, { frequency: 1000 });
    tone.detune.setValueAtTime(2400, 128 / rate);
    tone.connect(ctx.destination);
    tone.start();
    const toneOut = await ctx.startRendering();
    const second = new OfflineAudioContext(1, 128, rate);
    const buffer = new AudioBuffer({ length: 4, sampleRate: rate });
    buffer.getChannelData(0).set([0, 1, 2, 3]);
    const source = new AudioBufferSourceNode(second, { buffer, playbackRate: 0 });
    const half = new ConstantSourceNode(second, { offset: 0.5 });
    half.connect(source.playbackRate);
    source.connect(second.destination);
    half.start();
    source.start();
    const played = await second.startRendering();
    out([toneOut.getChannelData(0).slice(128).every((x) => x === 0),
      toneOut.getChannelData(0)[1] !== 0, Array.from(played.getChannelData(0).slice(0, 4))]);
  `);
  assert.deepEqual(r, [true, true, [0, 0.5, 1, 1.5]]);
});

test('buffers played one after another meet where the wave does, whatever their rate and however near a frame each starts', async () => {
  // Web Audio 1, 1.9.5, as WPT's sub-sample-buffer-stitching has it: a
  // start of k / 44100 seconds is a hair past frame k, which ended the
  // source unplayed, and a buffer at another rate runs on past its last
  // frame along the line through its last two
  const r = await said(`
    const stitched = async (bufferRate) => {
      const ctx = new OfflineAudioContext(1, 3000, 44100);
      const omega = (2 * Math.PI * 440) / bufferRate;
      for (let k = 0; k < 3000; k += 30) {
        const buffer = new AudioBuffer({ length: 30, sampleRate: bufferRate });
        const data = new Float32Array(30);
        for (let i = 0; i < 30; i += 1) data[i] = Math.sin(omega * (k + i));
        buffer.copyToChannel(data, 0);
        const src = new AudioBufferSourceNode(ctx, { buffer });
        src.connect(ctx.destination);
        src.start(k / bufferRate);
      }
      const out = (await ctx.startRendering()).getChannelData(0);
      let worst = 0;
      for (let i = 0; i < 2900; i += 1) {
        worst = Math.max(worst, Math.abs(out[i] - Math.sin((2 * Math.PI * 440 * i) / 44100)));
      }
      return worst;
    };
    out([(await stitched(44100)) < 1e-4, (await stitched(43800)) < 4e-3]);
  `);
  assert.deepEqual(r, [true, true]);
});

test('a buffer source played backwards loops the way it plays, and enters its buffer from past the end', async () => {
  // Web Audio 1, 1.9.5, as WPT's negative playback rates have it
  const r = await said(`
    const play = async (frames, setup) => {
      const ctx = new OfflineAudioContext(1, frames, 44100);
      const buffer = new AudioBuffer({ length: 8, sampleRate: 44100 });
      buffer.getChannelData(0).set([1, 2, 3, 4, 5, 6, 7, 8]);
      const source = new AudioBufferSourceNode(ctx, { buffer });
      source.playbackRate.value = -1;
      source.connect(ctx.destination);
      setup(source, 44100);
      return Array.from((await ctx.startRendering()).getChannelData(0));
    };
    out([
      // from past the loop's end, down into it
      await play(6, (s, r) => { s.loop = true; s.loopStart = 2 / r; s.loopEnd = 4 / r; s.start(0, 6 / r); }),
      // from before the loop's start, at its start
      await play(4, (s, r) => { s.loop = true; s.loopStart = 4 / r; s.loopEnd = 6 / r; s.start(0, 2 / r); }),
      // a loop whose start is after its end is the whole buffer
      await play(10, (s, r) => { s.loop = true; s.loopStart = 7 / r; s.loopEnd = 1 / r; s.start(0, 1 / r); }),
      // no loop, from past the buffer's end: silence, then down it
      await play(4, (s, r) => { s.start(0, 20 / r); }),
    ]);
  `);
  assert.deepEqual(r, [
    [7, 6, 5, 4, 3, 4],
    [5, 6, 5, 6],
    [2, 1, 8, 7, 6, 5, 4, 3, 2, 1],
    [0, 8, 7, 6],
  ]);
});

test('a looping buffer whose length in seconds comes back a hair long still wraps at its last frame', async () => {
  // (65201 / 48000) * 48000 is 65201.00000000001
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 65201 + 128, 48000);
    const buffer = new AudioBuffer({ length: 65201, sampleRate: 48000 });
    buffer.getChannelData(0).fill(0.5);
    const source = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    source.connect(ctx.destination);
    source.start();
    const data = (await ctx.startRendering()).getChannelData(0);
    out([data[65200], data[65201], data[65202]]);
  `);
  assert.deepEqual(r, [0.5, 0.5, 0.5]);
});

test('a grain that starts between frames ends where its duration does, not a frame after', async () => {
  // Web Audio 1, 1.9.5: sub-sample start, and a duration counted from it
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 128, 8000);
    const buffer = new AudioBuffer({ length: 128, sampleRate: 8000 });
    buffer.getChannelData(0).fill(1);
    const source = new AudioBufferSourceNode(ctx, { buffer });
    source.connect(ctx.destination);
    source.start(3.1 / 8000, 0, 34.1 / 8000);
    const data = (await ctx.startRendering()).getChannelData(0);
    out([data[3], data[4], data[37], data[38]]);
  `);
  assert.deepEqual(r, [0, 1, 1, 0]);
});

test('a buffer source started with no buffer ends at the next quantum, and a buffer given it after goes unplayed', async () => {
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 8000, 8000);
    const source = ctx.createBufferSource();
    source.connect(ctx.destination);
    let ended = -1;
    source.onended = () => { ended = ctx.currentTime; };
    source.start(0.5);
    ctx.suspend(0.25).then(() => {
      const late = ctx.createBuffer(1, 8000, 8000);
      late.getChannelData(0).fill(1);
      source.buffer = late;
      ctx.resume();
    });
    const data = (await ctx.startRendering()).getChannelData(0);
    out([ended, data[4000]]);
  `);
  // told at the suspension, a quantum boundary: 2048 frames
  assert.deepEqual(r, [0.256, 0]);
});

test('a buffer source that starts acquires its buffer’s content, and what is written through the arrays handed out before goes nowhere', async () => {
  // Web Audio 1, 1.4, "acquire the content": the arrays handed out
  // before are the page's still, and none of it
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 128, 8000);
    const buf = ctx.createBuffer(1, 128, 8000);
    const before = buf.getChannelData(0);
    before.fill(1);
    const source = new AudioBufferSourceNode(ctx, { buffer: buf });
    source.connect(ctx.destination);
    source.start();
    before.fill(0.5);
    const read = buf.getChannelData(0);
    const rendered = (await ctx.startRendering()).getChannelData(0);
    out([before[0], read !== before, read[0], read[127], rendered[0], rendered[127]]);
  `);
  assert.deepEqual(r, [0.5, true, 1, 1, 1, 1]);
});

test('an offline render hands an analyser its input down-mixed to mono, whether or not it reaches the destination', async () => {
  // Web Audio 1, 1.8: its time-domain data is the newest fftSize frames,
  // and its frequency data a peak at a sine's bin
  const r = await said(`
    const rate = 8192;
    const ctx = new OfflineAudioContext(1, 1024, rate);
    const tone = new OscillatorNode(ctx, { frequency: rate / 16 });
    const analyser = new AnalyserNode(ctx, { fftSize: 64, smoothingTimeConstant: 0 });
    // stereo into it: the analysis is of the two halved and summed
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    tone.connect(merger, 0, 0);
    tone.connect(merger, 0, 1);
    merger.connect(analyser);
    tone.start();
    await ctx.startRendering();
    const wave = new Float32Array(64);
    analyser.getFloatTimeDomainData(wave);
    const db = new Float32Array(32);
    analyser.getFloatFrequencyData(db);
    let peak = 0;
    for (let k = 1; k < 32; k += 1) if (db[k] > db[peak]) peak = k;
    // the newest frames are the last of the quanta rendered
    out([Math.round(Math.max(...wave) * 1000) / 1000, peak]);
  `);
  assert.deepEqual(r, [1, 4]);
});

test('a running context renders what its analyser hears, which holds still while the context is suspended', async () => {
  // Web Audio 1, 1.8: an oscillator heard in a realtime context, as
  // WPT's test-analyser-resume-after-suspended reads it
  const r = await said(`
    const ctx = new AudioContext();
    const oscillator = new OscillatorNode(ctx, { frequency: 441 });
    const analyser = new AnalyserNode(ctx);
    oscillator.connect(analyser);
    oscillator.start();
    const read = () => {
      const data = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      return data;
    };
    const wait = (ms) => new Promise((go) => setTimeout(go, ms));
    const same = (a, b) => a.every((v, i) => v === b[i]);
    await wait(120);
    const a = read();
    await wait(37);
    const b = read();
    await ctx.suspend();
    const c = read();
    await wait(60);
    const d = read();
    out([a.some((v) => Math.abs(v) > 0.5), same(a, b), same(c, d)]);
  `);
  assert.deepEqual(r, [true, false, true]);
});

test('a merger and a convolver are no input once nothing actively processing reaches them, a convolver after its tail', async () => {
  // Web Audio 1, 1.8, as WPT's channelmergernode and convolvernode
  // active-processing have it: a worklet's input has no channels once its
  // merger's sources, or its convolver's and that convolver's response,
  // have gone by
  const r = await said(`
    const module = URL.createObjectURL(new Blob([\`
      registerProcessor('count', class extends AudioWorkletProcessor {
        process(inputs, outputs) {
          for (const channel of outputs[0]) channel.fill(inputs[0].length);
          return true;
        }
      });
    \`], { type: 'application/javascript' }));
    const counted = async (through) => {
      const ctx = new OfflineAudioContext(1, 1024, 8000);
      await ctx.audioWorklet.addModule(module);
      const source = new OscillatorNode(ctx);
      source.connect(through(ctx)).connect(new AudioWorkletNode(ctx, 'count')).connect(ctx.destination);
      source.start();
      source.stop(256 / 8000);
      const c = (await ctx.startRendering()).getChannelData(0);
      return [c[0], c[300], c[400], c[600]];
    };
    out([
      await counted((ctx) => new ChannelMergerNode(ctx, { numberOfInputs: 3 })),
      await counted((ctx) => new ConvolverNode(ctx, {
        buffer: new AudioBuffer({ numberOfChannels: 2, length: 150, sampleRate: 8000 }),
      })),
    ]);
  `);
  assert.deepEqual(r, [
    [3, 0, 0, 0],
    [2, 2, 2, 0],
  ]);
});

/** A mono WAV of 16-bit samples, `seconds` long at `rate`, every sample
 *  `value`. */
function wavOf(seconds: number, rate: number, value: number): Uint8Array {
  const frames = Math.round(seconds * rate);
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i += 1) bytes[at + i] = s.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + frames * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) {
    view.setInt16(44 + i * 2, Math.round(value * 32767), true);
  }
  return bytes;
}

test("a media element source plays its element's audio, and silence for another origin's the page may not read", async () => {
  // Web Audio 1, 1.21, as WPT's mediaelementaudiosourcenode cors-check and
  // no-cors have it: what the element plays goes through the graph, and a
  // resource of another origin fetched with no CORS is silence
  const wav = wavOf(4, 8000, 0.5);
  const r = await said(
    `
    const ctx = new AudioContext();
    const heard = (src, cors) => {
      const audio = new Audio();
      audio.loop = true;
      if (cors) audio.crossOrigin = 'anonymous';
      audio.src = src;
      const analyser = new AnalyserNode(ctx);
      ctx.createMediaElementSource(audio).connect(analyser);
      audio.play().catch(() => {});
      return () => {
        const data = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(data);
        return Math.max(...data.map(Math.abs));
      };
    };
    const own = heard('tone.wav', false);
    const allowed = heard('https://other.test/allowed.wav', true);
    const other = heard('https://other.test/tone.wav', false);
    await ctx.resume();
    await new Promise((go) => setTimeout(go, 400));
    out([own() > 0.45, allowed() > 0.45, other()]);
  `,
    {
      fetch: async (request: { url: string }) => ({
        url: request.url,
        status: 200,
        statusText: 'OK',
        redirected: false,
        headers: [
          ['content-type', 'audio/wav'],
          ...(request.url.endsWith('allowed.wav')
            ? [['access-control-allow-origin', '*']]
            : []),
        ],
        body: '',
        bytes: wav,
      }),
    },
  );
  assert.deepEqual(r, [true, true, 0]);
});

test("a stream source renders its track into its context's graph, at its context's rate", async () => {
  // Web Audio 1, 1.24, as WPT's mediastreamaudiosourcenode-from-context-
  // with-different-rate has it: a tone from a context at one rate reaches a
  // processor in a context at another, where only an analyser heard it
  const r = await said(`
    const input = new AudioContext({ sampleRate: 48000 });
    const tone = new OscillatorNode(input, { frequency: 440 });
    const destination = input.createMediaStreamDestination();
    tone.connect(destination);
    tone.start();
    const ctx = new AudioContext({ sampleRate: 44100 });
    const processor = ctx.createScriptProcessor(1024, 1, 1);
    let peak = 0;
    processor.onaudioprocess = (e) => {
      for (const v of e.inputBuffer.getChannelData(0)) peak = Math.max(peak, Math.abs(v));
    };
    ctx.createMediaStreamSource(destination.stream).connect(processor);
    processor.connect(ctx.destination);
    await input.resume();
    await ctx.resume();
    await new Promise((go) => setTimeout(go, 600));
    out([ctx.sampleRate, peak > 0.9]);
  `);
  assert.deepEqual(r, [44100, true]);
});

test('a stream source hears the audio track whose id sorts first, for its life, whatever its stream comes to hold', async () => {
  // Web Audio 1, 1.24, as WPT's mediastreamaudiosourcenode-routing has it:
  // not the stream's first track, and still that track once it is taken
  // out of the stream
  const r = await said(`
    const ac = new AudioContext();
    const tone = (hz) => {
      const d = ac.createMediaStreamDestination();
      const o = new OscillatorNode(ac, { frequency: hz });
      o.connect(d);
      o.start();
      return d.stream.getAudioTracks()[0];
    };
    const low = tone(100), high = tone(1000);
    const [first, second] = low.id < high.id ? [low, high] : [high, low];
    const stream = new MediaStream([second, first]);
    await ac.resume();
    const analyser = new AnalyserNode(ac, { smoothingTimeConstant: 0 });
    ac.createMediaStreamSource(stream).connect(analyser);
    const bin = (track) => 1 + Math.round(((track === low ? 100 : 1000) * analyser.fftSize) / ac.sampleRate);
    // which tone is heard 40 dB over the other, read until one is: a
    // loaded runner can render ahead of what the host has given and hand
    // the analyser silence for a while, which is neither, so no single read
    // after a fixed wait is an answer
    const loudest = async () => {
      const f = new Float32Array(analyser.frequencyBinCount);
      for (let tries = 0; tries < 100; tries += 1) {
        await new Promise((go) => setTimeout(go, 50));
        analyser.getFloatFrequencyData(f);
        const a = f[bin(first)], b = f[bin(second)];
        if (a > b + 40) return 'first';
        if (b > a + 40) return 'second';
      }
      return 'neither';
    };
    const before = await loudest();
    stream.removeTrack(first);
    // past a window of what was heard before the track was taken out
    await new Promise((go) => setTimeout(go, 300));
    out([before, await loudest()]);
  `);
  assert.deepEqual(r, ['first', 'first']);
});

test('a track source renders the audio track it is handed, and takes nothing that is no audio track', async () => {
  // Web Audio 1, 1.25, as WPT's mediastreamaudiosourcenode-from-context-
  // with-different-rate and idlharness have it: there was no
  // MediaStreamTrackAudioSourceNode
  const r = await said(`
    const input = new AudioContext({ sampleRate: 48000 });
    const tone = new OscillatorNode(input, { frequency: 440 });
    const destination = input.createMediaStreamDestination();
    tone.connect(destination);
    tone.start();
    const ctx = new AudioContext({ sampleRate: 44100 });
    const processor = ctx.createScriptProcessor(1024, 1, 1);
    let peak = 0;
    processor.onaudioprocess = (e) => {
      for (const v of e.inputBuffer.getChannelData(0)) peak = Math.max(peak, Math.abs(v));
    };
    const source = ctx.createMediaStreamTrackSource(destination.stream.getAudioTracks()[0]);
    source.connect(processor);
    processor.connect(ctx.destination);
    await input.resume();
    await ctx.resume();
    await new Promise((go) => setTimeout(go, 600));
    const video = document.createElement('canvas').captureStream().getVideoTracks()[0];
    out([
      source instanceof MediaStreamTrackAudioSourceNode,
      MediaStreamTrackAudioSourceNode.length,
      'mediaStream' in source,
      peak > 0.9,
      name(() => new MediaStreamTrackAudioSourceNode(ctx, { mediaStreamTrack: {} })),
      name(() => ctx.createMediaStreamTrackSource(video)),
    ]);
  `);
  assert.deepEqual(r, [true, 2, false, true, 'TypeError', 'InvalidStateError']);
});

test('a stream source that runs dry holds until its cushion has come back, on a clock the test holds', async () => {
  // Web Audio 1, 1.24, as WPT's mediastreamaudiosourcenode-from-context-
  // with-different-rate has it: a source that played to the last frame the
  // host had given was silence and sound by turns, which a detector takes
  // for the stream going quiet. Driven here with the time, the timers and
  // the host's frames the test's own, since a count of dry runs on the wall
  // clock crossed any line on a loaded runner: the host gives 10 ms every
  // 10 ms but for a stall of 100 ms, whose frames never come, and the source
  // runs dry once and plays again only once it holds twice what it did
  const { installWebAudio } =
    await import('../../src/html/scripts/webaudio.js');
  const RATE = 48000;
  let time = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const given: Float32Array[] = [];
  let total = 0;
  const api = installWebAudio({
    call: (op: string, _source: unknown, since: number) => {
      if (op !== 'mdSince') return '';
      const from = since === Number.MAX_SAFE_INTEGER ? total : since;
      const all = new Float32Array(total);
      let at = 0;
      for (const chunk of given) {
        all.set(chunk, at);
        at += chunk.length;
      }
      const body = all.slice(from);
      return `${RATE},${total},${Buffer.from(body.buffer).toString('base64')}`;
    },
    DOMException,
    EventTarget,
    Event,
    setHandler: () => {},
    fire: (target: EventTarget, e: Event) => target.dispatchEvent(e),
    setTimer: (fn: () => void, ms: number) =>
      void timers.push({ at: time + ms, fn }),
    now: () => time,
    isStream: (s: { fake?: boolean }) => !!s?.fake,
    sourceOf: () => 1,
    bytesOfBase64: (text: string) =>
      new Uint8Array(Buffer.from(text, 'base64')),
  } as never) as Record<string, new (...args: unknown[]) => any>;
  const ctx = new api.AudioContext({ sampleRate: RATE });
  const track = { id: 'a', kind: 'audio', readyState: 'live', enabled: true };
  const stream = { fake: true, getAudioTracks: () => [track] };
  const processor = ctx.createScriptProcessor(256, 1, 1);
  let heard = false;
  let dry = 0;
  let run = 0;
  let longest = 0;
  processor.addEventListener('audioprocess', (e: any) => {
    for (const v of e.inputBuffer.getChannelData(0)) {
      if (v !== 0) {
        heard = true;
        run = 0;
      } else if (heard) {
        if (++run === 128) dry += 1;
        longest = Math.max(longest, run);
      }
    }
  });
  ctx.createMediaStreamSource(stream).connect(processor);
  processor.connect(ctx.destination);
  void ctx.resume();
  for (let ms = 0; ms < 2000; ms += 1) {
    time = ms;
    if (ms % 10 === 5 && (ms < 1000 || ms >= 1100)) {
      given.push(new Float32Array(RATE / 100).fill(0.5));
      total += RATE / 100;
    }
    for (;;) {
      timers.sort((x, y) => x.at - y.at);
      if (!timers.length || timers[0].at > time) break;
      timers.shift()!.fn();
    }
    await Promise.resolve();
  }
  assert.equal(ctx.state, 'running');
  assert.ok(heard, 'heard');
  assert.equal(dry, 1, 'ran dry at the stall alone');
  // the stall's 100 ms, then the cushion it doubled to filling again, where
  // with no cushion it played again as soon as a frame came: 99 ms
  assert.ok(longest / 48 > 120, `silent ${longest / 48} ms`);
});

test('an analyser takes its minimum and maximum decibels as a pair, each against the other as given', async () => {
  // Web Audio 1, 1.8.2: not each against the other's default
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 128, 8000);
    const a = new AnalyserNode(ctx, { minDecibels: -200, maxDecibels: -150 });
    out([a.minDecibels, a.maxDecibels,
      name(() => new AnalyserNode(ctx, { minDecibels: -20, maxDecibels: -30 }))]);
  `);
  assert.deepEqual(r, [-200, -150, 'IndexSizeError']);
});

test('a cycle with no delay in it is silent, a delay breaks one a quantum back, and the filters and a convolver run their equations', async () => {
  // Web Audio 1, 2.4 and 1.17: a gain fed back into itself is muted; a
  // constant fed back through a delay of no time adds itself a quantum on;
  // an IIR filter of feedforward [0.5, 0.5] averages, and a lowpass biquad
  // at Nyquist passes its input as it is
  const r = await said(`
    const rate = 8000;
    const render = async (build, length = 384) => {
      const ctx = new OfflineAudioContext(1, length, rate);
      build(ctx);
      return Array.from((await ctx.startRendering()).getChannelData(0));
    };
    const cycle = await render((ctx) => {
      const source = new ConstantSourceNode(ctx);
      const loop = new GainNode(ctx);
      source.connect(loop).connect(loop).connect(ctx.destination);
      source.start();
    });
    const delayed = await render((ctx) => {
      const source = new ConstantSourceNode(ctx, { offset: 1 });
      const sum = new GainNode(ctx);
      const delay = new DelayNode(ctx, { delayTime: 0 });
      source.connect(sum);
      sum.connect(delay).connect(sum);
      sum.connect(ctx.destination);
      source.start();
    });
    const averaged = await render((ctx) => {
      const buffer = new AudioBuffer({ length: 4, sampleRate: rate });
      buffer.getChannelData(0).set([2, 4, 6, 8]);
      const source = new AudioBufferSourceNode(ctx, { buffer });
      const iir = new IIRFilterNode(ctx, { feedforward: [0.5, 0.5], feedback: [1] });
      source.connect(iir).connect(ctx.destination);
      source.start();
    }, 128);
    const wire = await render((ctx) => {
      const buffer = new AudioBuffer({ length: 3, sampleRate: rate });
      buffer.getChannelData(0).set([1, -1, 0.5]);
      const source = new AudioBufferSourceNode(ctx, { buffer });
      const lowpass = new BiquadFilterNode(ctx, { frequency: rate / 2 });
      source.connect(lowpass).connect(ctx.destination);
      source.start();
    }, 128);
    // a response longer than a few quanta, convolved in frequency: an
    // impulse 300 frames in delays by 300, its scale held at 1
    const long = await render((ctx) => {
      const response = new AudioBuffer({ length: 400, sampleRate: rate });
      response.getChannelData(0)[300] = 1;
      const buffer = new AudioBuffer({ length: 2, sampleRate: rate });
      buffer.getChannelData(0).set([1, 0.5]);
      const source = new AudioBufferSourceNode(ctx, { buffer });
      const convolver = new ConvolverNode(ctx, { buffer: response, disableNormalization: true });
      source.connect(convolver).connect(ctx.destination);
      source.start();
    }, 512);
    out([cycle.some((x) => x !== 0), delayed[0], delayed[127], delayed[128],
      delayed[256], averaged.slice(0, 5), wire.slice(0, 3),
      long.slice(299, 303).map((x) => Math.round(x * 1e6) / 1e6)]);
  `);
  assert.deepEqual(r, [
    false,
    1,
    1,
    2,
    3,
    [1, 3, 5, 7, 4],
    [1, -1, 0.5],
    [0, 1, 0.5, 0],
  ]);
});

test('a delay puts out the channels of what it is putting out, one of silence before it has any', async () => {
  // Web Audio 1, 1.21: a stereo input delayed 256 frames is mono silence
  // until then, so a mono source mixed after it stays mono
  const r = await said(`
    const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: 512, sampleRate: 8192 });
    const splitter = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    splitter.connect(ctx.destination, 1);
    const gain = new GainNode(ctx);
    gain.connect(splitter);
    const delay = new DelayNode(ctx, { maxDelayTime: 1, delayTime: 256 / 8192 });
    delay.connect(gain);
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    merger.connect(delay);
    const left = new ConstantSourceNode(ctx, { offset: 0.125 });
    const right = new ConstantSourceNode(ctx, { offset: 0.5 });
    left.connect(merger, 0, 0);
    right.connect(merger, 0, 1);
    const mono = new ConstantSourceNode(ctx, { offset: 0.25 });
    mono.connect(gain);
    left.start(); right.start(); mono.start();
    const data = (await ctx.startRendering()).getChannelData(0);
    out([data[0], data[255], data[256], data[511]]);
  `);
  assert.deepEqual(r, [0, 0, 0.75, 0.75]);
});

test('a convolver whose input turns from stereo to mono goes on with its stereo tail, as linear as convolving each apart', async () => {
  // Web Audio 1, 1.19.4: the up-mixing in a convolver is linear, so its
  // history is kept, and up-mixed, as its input's channels change
  const r = await said(`
    const ctx = new OfflineAudioContext({ numberOfChannels: 4, length: 1024, sampleRate: 8192 });
    const merger4 = new ChannelMergerNode(ctx, { numberOfInputs: 4 });
    merger4.connect(ctx.destination);
    const splitA = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const splitB = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    splitA.connect(merger4, 0, 0); splitA.connect(merger4, 1, 1);
    splitB.connect(merger4, 0, 2); splitB.connect(merger4, 1, 3);
    const response = new AudioBuffer({ length: 200, sampleRate: 8192 });
    response.getChannelData(0).set(Float32Array.from({ length: 200 }, (_, i) => Math.cos(i / 7) / (1 + i)));
    const test = new ConvolverNode(ctx, { disableNormalization: true, buffer: response });
    test.connect(splitA);
    const sum = new GainNode(ctx);
    sum.connect(splitB);
    const stereoRef = new ConvolverNode(ctx, { disableNormalization: true, buffer: response,
      channelCount: 2, channelCountMode: 'explicit' });
    const monoRef = new ConvolverNode(ctx, { disableNormalization: true, buffer: response });
    stereoRef.connect(sum); monoRef.connect(sum);
    // silence that keeps the stereo reference actively processing, so the
    // reference stays stereo once its stereo input is taken away
    const keep = new ConstantSourceNode(ctx, { offset: 0 });
    keep.connect(stereoRef);
    keep.start();
    // stereo for 256 frames, then taken away
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    merger.connect(test);
    merger.connect(stereoRef);
    ctx.suspend(256 / 8192).then(() => {
      merger.disconnect();
      ctx.resume();
    });
    const l = new OscillatorNode(ctx, { frequency: 450 });
    const rr = new OscillatorNode(ctx, { frequency: 610 });
    const m = new OscillatorNode(ctx, { frequency: 330 });
    l.connect(merger, 0, 0); rr.connect(merger, 0, 1);
    m.connect(test); m.connect(monoRef);
    l.start(); rr.start(); m.start();
    const b = await ctx.startRendering();
    let most = 0;
    for (let c = 0; c < 2; c += 1) {
      const a = b.getChannelData(c), e = b.getChannelData(c + 2);
      for (let i = 0; i < b.length; i += 1) most = Math.max(most, Math.abs(a[i] - e[i]));
    }
    out(most < 1e-5);
  `);
  assert.equal(r, true);
});

test('an HRTF panner renders a source above other than one below, and an equal-power one renders them alike', async () => {
  // Web Audio 1, 6.2, as WPT's offline-hrtf-active-immediately and
  // panner-hrtf-negative-elevation have it: elevation reaches an HRTF
  // panner's output, here through Brown and Duda's pinna echoes
  const r = await said(`
    const render = async (model, y) => {
      const ctx = new OfflineAudioContext(2, 256, 44100);
      const impulse = new AudioBuffer({ length: 256, sampleRate: 44100 });
      impulse.getChannelData(0)[0] = 1;
      const source = new AudioBufferSourceNode(ctx, { buffer: impulse });
      source.connect(new PannerNode(ctx, {
        panningModel: model, rolloffFactor: 0, positionX: 0, positionY: y, positionZ: -1,
      })).connect(ctx.destination);
      source.start();
      return (await ctx.startRendering()).getChannelData(0);
    };
    const differ = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 0.01);
    out([
      differ(await render('HRTF', 1), await render('HRTF', -1)),
      differ(await render('equalpower', 1), await render('equalpower', -1)),
    ]);
  `);
  assert.deepEqual(r, [true, false]);
});

test('a panner pans a source by its azimuth from the listener with equal power, and holds it to its distance model and its cone', async () => {
  // Web Audio 1, 6: a source on the listener's right at a distance of 2,
  // by the inverse model with a reference of 1, is all in the right channel
  // at half its level; a source facing away beyond its cone is at its outer
  // gain
  const r = await said(`
    const rate = 8000;
    const render = async (options) => {
      const ctx = new OfflineAudioContext(2, 128, rate);
      const source = new ConstantSourceNode(ctx);
      const panner = new PannerNode(ctx, options);
      source.connect(panner).connect(ctx.destination);
      source.start();
      const b = await ctx.startRendering();
      return [b.getChannelData(0)[0], b.getChannelData(1)[0]].map((x) => Math.round(x * 1e4) / 1e4);
    };
    out([
      await render({ positionX: 2 }),
      await render({ positionX: -1 }),
      await render({ positionZ: -1, orientationZ: -1, coneInnerAngle: 10, coneOuterAngle: 20, coneOuterGain: 0.25 }),
    ]);
  `);
  const half = Math.round(Math.SQRT1_2 * 0.25 * 1e4) / 1e4;
  assert.deepEqual(r, [
    [0, 0.5],
    [1, 0],
    [half, half],
  ]);
});

test('cancelAndHoldAtTime ends a ramp under way where it is, and holds what came before an event at its time', async () => {
  // Web Audio 1, 1.6.2, as WPT's audioparam-cancel-and-hold has it
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 4096, 4096);
    const a = new ConstantSourceNode(ctx, { offset: 0 });
    a.offset.setValueAtTime(0, 0);
    a.offset.linearRampToValueAtTime(1, 1);
    a.offset.cancelAndHoldAtTime(0.5);
    a.connect(ctx.destination);
    a.start();
    const ramp = (await ctx.startRendering()).getChannelData(0);
    const ctx2 = new OfflineAudioContext(1, 4096, 4096);
    const c = new ConstantSourceNode(ctx2, { offset: 0 });
    c.offset.setValueAtTime(0.5, 0);
    c.offset.setValueCurveAtTime([-1, 1], 0.5, 0.1);
    c.offset.cancelAndHoldAtTime(0.5);
    c.connect(ctx2.destination);
    c.start();
    const curve = (await ctx2.startRendering()).getChannelData(0);
    out([ramp[1024], ramp[2048], ramp[4000], curve[2048], curve[2300]]);
  `);
  assert.deepEqual(r, [0.25, 0.5, 0.5, 0.5, 0.5]);
});

test('quad up-mixed to 5.1 puts its surrounds in 5.1’s and leaves centre and LFE silent', async () => {
  // Web Audio 1, 1.5.5's speakers up-mix
  const r = await said(`
    const ctx = new OfflineAudioContext(6, 128, 8000);
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 4 });
    const sources = [1, 2, 3, 4].map((v, k) => {
      const source = new ConstantSourceNode(ctx, { offset: v });
      source.connect(merger, 0, k);
      return source;
    });
    const gain = new GainNode(ctx, { channelCount: 6, channelCountMode: 'explicit' });
    merger.connect(gain).connect(ctx.destination);
    sources.forEach((source) => source.start());
    const b = await ctx.startRendering();
    out([0, 1, 2, 3, 4, 5].map((ch) => b.getChannelData(ch)[64]));
  `);
  assert.deepEqual(r, [1, 2, 0, 0, 3, 4]);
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

test('disconnect refuses an output or an input out of range before asking whether it is connected', async () => {
  // Web Audio 1, 1.5.3: IndexSizeError, then InvalidAccessError
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 128, 8000);
    const splitter = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const gain = new GainNode(ctx);
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    splitter.connect(gain, 0);
    out([
      name(() => splitter.disconnect(gain, 2)),
      name(() => splitter.disconnect(merger, 3, 0)),
      name(() => splitter.disconnect(merger, 0, 2)),
      name(() => splitter.disconnect(gain.gain, 2)),
      name(() => splitter.disconnect(gain, 1)),
    ]);
  `);
  assert.deepEqual(r, [
    'IndexSizeError',
    'IndexSizeError',
    'IndexSizeError',
    'IndexSizeError',
    'InvalidAccessError',
  ]);
});

test('a render calls a worklet processor’s process with its inputs, parameters and outputs, a realtime context’s as its clock goes, and a process that throws is processorerror and silence', async () => {
  // Web Audio 1, 1.32.4.3: the processor scales its input by a parameter
  // that holds over the quantum, so it is handed one value of it; another
  // throws at its third quantum
  const r = await said(`
    const module = URL.createObjectURL(new Blob([\`
      registerProcessor('scale', class extends AudioWorkletProcessor {
        static get parameterDescriptors() { return [{ name: 'by', defaultValue: 2 }]; }
        process(inputs, outputs, parameters) {
          const input = inputs[0][0];
          const by = parameters.by;
          if (input) outputs[0][0].set(input.map((x, i) => x * (by.length === 1 ? by[0] : by[i])));
          this.port.postMessage([currentFrame, inputs.length, inputs[0].length, by.length, Object.isFrozen(inputs)]);
          return true;
        }
      });
      registerProcessor('count', class extends AudioWorkletProcessor {
        process(inputs, outputs) {
          for (const channel of outputs[0]) channel.fill(inputs[0].length);
          return true;
        }
      });
      registerProcessor('fail', class extends AudioWorkletProcessor {
        process() {
          if (currentFrame >= 256) throw new Error('third');
          return true;
        }
      });
    \`], { type: 'application/javascript' }));
    const ctx = new OfflineAudioContext(1, 512, 8000);
    await ctx.audioWorklet.addModule(module);
    const source = new ConstantSourceNode(ctx, { offset: 0.5 });
    const scale = new AudioWorkletNode(ctx, 'scale');
    const said = [];
    scale.port.onmessage = (e) => said.push(e.data);
    source.connect(scale).connect(ctx.destination);
    source.start();
    const fail = new AudioWorkletNode(ctx, 'fail');
    const failed = new Promise((go) => { fail.onprocessorerror = (e) => go(e.message); });
    fail.connect(ctx.destination);
    // a source that has played out is no input of the counter's: a stereo
    // buffer of 131 frames is two channels for two quanta, then none
    const counting = new OfflineAudioContext(1, 512, 8000);
    await counting.audioWorklet.addModule(module);
    const stereo = new AudioBufferSourceNode(counting, {
      buffer: new AudioBuffer({ numberOfChannels: 2, length: 131, sampleRate: 8000 }),
    });
    stereo.connect(new AudioWorkletNode(counting, 'count')).connect(counting.destination);
    stereo.start();
    const counts = (await counting.startRendering()).getChannelData(0);
    const b = await ctx.startRendering();
    await new Promise((go) => setTimeout(go, 50));
    // a realtime context runs it too, as its clock goes, whatever it is
    // connected to
    const live = new AudioContext();
    await live.audioWorklet.addModule(module);
    await live.resume();
    const ticking = new AudioWorkletNode(live, 'scale');
    const ticked = await new Promise((go) => { ticking.port.onmessage = (e) => go(e.data[2]); });
    await live.close();
    out([b.getChannelData(0)[0], b.getChannelData(0)[511], said[0], said.length, await failed, ticked,
      [counts[0], counts[255], counts[256]]]);
  `);
  // an unconnected input is no channels
  assert.deepEqual(r, [1, 1, [0, 1, 1, 1, true], 4, 'third', 0, [2, 2, 0]]);
});

test('a running context tells a script processor connected to nothing each block, however its first frame falls in one', async () => {
  // Web Audio 1, 2.4 ("render a quantum" runs every node), as WPT's
  // audiocontext-suspend-resume-close has it: an unconnected processor was
  // never run, and a block written two blocks on past the ring's end threw
  // and stopped the render
  const r = await said(`
    const ctx = new AudioContext();
    await ctx.resume();
    const processor = ctx.createScriptProcessor(1024, 1, 1);
    let blocks = 0;
    processor.onaudioprocess = () => blocks++;
    const errors = [];
    window.onerror = (message) => errors.push(message);
    await new Promise((go) => setTimeout(go, 600));
    out([blocks > 10, errors]);
  `);
  assert.deepEqual(r, [true, []]);
});

test('a script processor is told each block of its input in a render, and what it writes plays two blocks on', async () => {
  // Web Audio 1, 1.34: a block of 256 frames, input a constant 0.25, the
  // handler adding 1; the first 512 frames are silence, the rest 1.25, and
  // each event's playbackTime is where what it fills plays
  const r = await said(`
    const rate = 8000;
    const ctx = new OfflineAudioContext(1, 1024, rate);
    const source = new ConstantSourceNode(ctx, { offset: 0.25 });
    const script = ctx.createScriptProcessor(256, 1, 1);
    const times = [];
    script.onaudioprocess = (e) => {
      times.push(e.playbackTime * rate);
      const input = e.inputBuffer.getChannelData(0);
      const output = e.outputBuffer.getChannelData(0);
      for (let k = 0; k < output.length; k += 1) output[k] = input[k] + 1;
    };
    source.connect(script).connect(ctx.destination);
    source.start();
    const b = await ctx.startRendering();
    const data = b.getChannelData(0);
    out([data.slice(0, 512).every((x) => x === 0), data.slice(512).every((x) => x === 1.25),
      times, typeof AudioProcessingEvent]);
  `);
  assert.deepEqual(r, [true, true, [512, 768, 1024, 1280], 'function']);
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

test('a worklet’s port moves buffers alone: an array or a typed array in its transfer list is a DataCloneError', async () => {
  // HTML 2.7.3, as WPT's audioworkletprocessor-process-frozen-array has it
  const r = await said(`
    const module = (code) =>
      URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    const ctx = new OfflineAudioContext(1, 128, 8000);
    await ctx.audioWorklet.addModule(module(\`
      registerProcessor('moves', class extends AudioWorkletProcessor {
        constructor() {
          super();
          const tries = (list) => {
            try { this.port.postMessage(1, list); return 'none'; } catch (e) { return e.name; }
          };
          const data = new Float32Array(4);
          this.port.postMessage([tries([[1]]), tries([data]), tries([data.buffer]),
            tries({ transfer: [data.buffer, data.buffer] })]);
        }
      });
    \`));
    const node = new AudioWorkletNode(ctx, 'moves');
    const got = [];
    await new Promise((go) => {
      node.port.onmessage = (e) => { if (Array.isArray(e.data)) { got.push(e.data); go(); } };
    });
    out(got[0]);
  `);
  assert.deepEqual(r, [
    'DataCloneError',
    'DataCloneError',
    'none',
    'DataCloneError',
  ]);
});

test("an audio worklet's stacks hold its own frames, and none of the host's", async () => {
  // as a page's are (`lockStacks`): a processor read the host's frames and
  // the install's absolute paths off any error it made, and could post
  // them to the page
  const r = await said(`
    const module = URL.createObjectURL(new Blob([\`
      const stacks = { module: new Error().stack };
      registerProcessor('stacks', class extends AudioWorkletProcessor {
        constructor() {
          super();
          stacks.constructor = new Error().stack;
          const held = {};
          Error.captureStackTrace(held);
          stacks.captured = held.stack;
          const before = Error.prepareStackTrace;
          Error.prepareStackTrace = (e, sites) =>
            'mine|' + sites.map((s) => String(s.getFileName())).join('|');
          stacks.formatted = new Error().stack;
          Error.prepareStackTrace = before;
          this.port.onmessage = () => {
            stacks.message = new Error().stack;
            this.port.postMessage(stacks);
          };
        }
        process() {
          stacks.process ??= new Error().stack;
          return true;
        }
      });
    \`], { type: 'application/javascript' }));
    const ctx = new OfflineAudioContext(1, 256, 8000);
    await ctx.audioWorklet.addModule(module);
    const node = new AudioWorkletNode(ctx, 'stacks');
    node.connect(ctx.destination);
    await ctx.startRendering();
    const stacks = await new Promise((go) => {
      node.port.onmessage = (e) => go(e.data);
      node.port.postMessage('stacks');
    });
    out(stacks);
  `);
  const stacks = r as Record<string, string>;
  const all = JSON.stringify(stacks, null, 1);
  assert.deepEqual(
    Object.keys(stacks).sort(),
    ['captured', 'constructor', 'formatted', 'message', 'module', 'process'],
    all,
  );
  for (const stack of Object.values(stacks)) {
    assert.doesNotMatch(
      stack,
      /node:|engine:|evalmachine|runInContext|file:|[(@| ]\/|[A-Z]:\\/,
      all,
    );
    assert.ok(!stack.includes(process.cwd()), all);
  }
  // each the module's own frames, at its blob URL
  assert.match(String(stacks.constructor), /blob:/, all);
  assert.ok(stacks.formatted.startsWith('mine|blob:'), all);
});

test("a worklet scope reads its context's frame between quanta, and its quantum's own in process", async () => {
  // Web Audio 1, AudioWorkletGlobalScope's currentFrame, as WPT's
  // audioworkletglobalscope-timing-info has it: a message the processor
  // takes while its context is suspended at frame 128 reads 128, and the
  // context's time, where it read the last quantum's start
  const r = await said(`
    const module = URL.createObjectURL(new Blob([\`
      registerProcessor('timing', class extends AudioWorkletProcessor {
        constructor() {
          super();
          this.seen = [];
          this.port.onmessage = () =>
            this.port.postMessage({ frame: currentFrame, time: currentTime, seen: this.seen });
        }
        process() {
          this.seen.push(currentFrame);
          return true;
        }
      });
    \`], { type: 'application/javascript' }));
    const ctx = new OfflineAudioContext(1, 512, 48000);
    await ctx.audioWorklet.addModule(module);
    const node = new AudioWorkletNode(ctx, 'timing');
    node.connect(ctx.destination);
    let said;
    ctx.suspend(128 / 48000).then(async () => {
      said = await new Promise((go) => {
        node.port.onmessage = (e) => go(e.data);
        node.port.postMessage('when');
      });
      said.context = ctx.currentTime;
      ctx.resume();
    });
    await ctx.startRendering();
    out([said.frame, said.time === said.context, said.seen]);
  `);
  assert.deepEqual(r, [128, true, [0]]);
});

test("a WebAssembly.Module crosses a worklet's ports both ways, and is instantiated on each side", async () => {
  // HTML's structured serialization, as WPT's audioworklet-messageport-wasm
  // has it: the scope is of the document's agent cluster, and a module
  // posted to either port was dropped, where it is made again from its
  // bytes
  const r = await said(`
    const module = URL.createObjectURL(new Blob([\`
      const back = (port, e) => {
        new WebAssembly.Instance(e.data);
        port.postMessage({ module: e.data });
      };
      port.onmessage = (e) => back(port, e);
      registerProcessor('wasm', class extends AudioWorkletProcessor {
        constructor() {
          super();
          this.port.onmessage = (e) => back(this.port, e);
        }
        process() { return true; }
      });
    \`], { type: 'application/javascript' }));
    const ctx = new OfflineAudioContext(1, 128, 8000);
    await ctx.audioWorklet.addModule(module);
    const empty = () => new WebAssembly.Module(
      new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
    const round = (port) => new Promise((go) => {
      port.onmessage = (e) => go(
        e.data.module instanceof WebAssembly.Module &&
        new WebAssembly.Instance(e.data.module) instanceof WebAssembly.Instance);
      port.postMessage(empty());
    });
    const node = new AudioWorkletNode(ctx, 'wasm');
    out([await round(ctx.audioWorklet.port), await round(node.port)]);
  `);
  assert.deepEqual(r, [true, true]);
});

test("a worklet's first quantum in a running context hears a source started at its start, and puts out its channels", async () => {
  // Web Audio 1, 1.32.4.3, as WPT's audioworkletnode-output-channel-count
  // has it: a source a frame long, started as the context starts, was
  // ended on the clock before the render reached it, and the render began
  // where the clock was at its first tick, past the source
  const r = await said(`
    const module = URL.createObjectURL(new Blob([\`
      registerProcessor('count', class extends AudioWorkletProcessor {
        process(inputs, outputs) {
          this.port.postMessage([inputs[0].length, outputs[0].length]);
          return false;
        }
      });
    \`], { type: 'application/javascript' }));
    const ctx = new AudioContext();
    await ctx.audioWorklet.addModule(module);
    const buffer = new AudioBuffer({
      numberOfChannels: 17,
      length: 1,
      sampleRate: ctx.sampleRate,
    });
    const source = new AudioBufferSourceNode(ctx, { buffer });
    const node = new AudioWorkletNode(ctx, 'count');
    const first = new Promise((go) => { node.port.onmessage = (e) => go(e.data); });
    source.connect(node).connect(ctx.destination);
    source.start();
    out(await first);
  `);
  assert.deepEqual(r, [17, 17]);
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
    now: () => performance.now(),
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

test("a worklet scope's hook is compiled once, however often it is called", async () => {
  // a processor is called a quantum at a time, and a script compiled with
  // an \`importModuleDynamically\` keeps no code cache: compiled at each
  // call, a few contexts at 96 kHz held the thread, and the render fell
  // further behind with each (WPT's mediastreamaudiosourcenode-from-
  // context-with-different-rate)
  const vm = await import('node:vm');
  const { PageWorklets } =
    await import('../../src/html/scripts/worklet-host.js');
  const worklets = new PageWorklets({
    fetch: async () => null,
    compiles: () => ({ strings: false, wasm: false }),
    now: () => performance.now(),
  });
  type Hooked = {
    _scope(id: number, kind: string, sampleRate: number): { context: object };
    _hook(scope: object, name: string, args: unknown[]): unknown;
  };
  const host = worklets as unknown as Hooked;
  const scope = host._scope(1, 'audio', 8000);
  vm.runInContext(
    'globalThis.calls = 0; globalThis.__count = () => ++calls;',
    scope.context as never,
  );
  const calls = (scope as { calls?: Map<string, unknown> }).calls;
  const seen: unknown[] = [];
  for (let i = 0; i < 5; i += 1) {
    host._hook(scope, '__count', [i]);
    seen.push(calls?.get('__count()'));
  }
  assert.equal(vm.runInContext('calls', scope.context as never), 5);
  // each call compiled once, and the same compiled script run each time
  assert.deepEqual([...(calls?.keys() ?? [])], ['__args', '__count()']);
  assert.ok(seen[0] && seen.every((x) => x === seen[0]));
});

test("a worklet's global scope has Event, a MessageEvent being one", async () => {
  // DOM 2.2, as WPT's audioworkletglobalscope-event-timestamp has it: an
  // Event is exposed to every global, and new Event().timeStamp threw a
  // ReferenceError in a processor's constructor
  const r = await said(`
    const module = URL.createObjectURL(new Blob([\`
      registerProcessor('events', class extends AudioWorkletProcessor {
        constructor() {
          super();
          const e = new Event('x', { cancelable: true });
          e.preventDefault();
          this.port.onmessage = (m) => this.port.postMessage(m instanceof Event);
          this.port.postMessage([typeof e.timeStamp, e.timeStamp >= 0, e.type, e.defaultPrevented]);
        }
        process() {
          return false;
        }
      });
    \`], { type: 'application/javascript' }));
    const ctx = new OfflineAudioContext(1, 128, 44100);
    await ctx.audioWorklet.addModule(module);
    const node = new AudioWorkletNode(ctx, 'events');
    const said = [];
    await new Promise((go) => {
      node.port.onmessage = (e) => {
        said.push(e.data);
        if (said.length === 1) node.port.postMessage('is it one');
        else go();
      };
    });
    out(said);
  `);
  assert.deepEqual(r, [['number', true, 'x', true], true]);
});

test('nothing is scheduled inside a value curve, and no curve meets another', async () => {
  // Web Audio 1, 1.6.2: an event inside a curve's interval, the value
  // setter while one plays, and a curve overlapping one are NotSupportedErrors
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 4096, 4096);
    const g = new GainNode(ctx);
    g.gain.setValueCurveAtTime([1, 2], 0, 0.5);
    const inside = [
      name(() => g.gain.setValueAtTime(1, 0.25)),
      name(() => g.gain.linearRampToValueAtTime(1, 0.25)),
      name(() => g.gain.setTargetAtTime(1, 0.25, 1)),
      name(() => { g.gain.value = 3; }),
      name(() => g.gain.setValueCurveAtTime([1, 2], 0, 0.25)),
      name(() => g.gain.setValueCurveAtTime([1, 2], 0.25, 0.5)),
    ];
    const after = [
      name(() => g.gain.setValueAtTime(1, 0.5)),
      name(() => g.gain.setValueCurveAtTime([1, 2], 0.75, 0.25)),
    ];
    out([inside, after]);
  `);
  assert.deepEqual(r, [Array(6).fill('NotSupportedError'), ['none', 'none']]);
});

test("an audio worklet's scope has the page's performance clock, which never goes back", async () => {
  // WPT's hr-time/audioworklet
  const r = await said(`
    const ctx = new OfflineAudioContext(1, 1280, 8000);
    const before = performance.now();
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([\`
      const loaded = performance.now();
      registerProcessor('clock', class extends AudioWorkletProcessor {
        constructor() {
          super();
          this.last = loaded; this.back = 0;
          this.port.postMessage([loaded, performance instanceof WorkletPerformance]);
        }
        process() {
          const t = performance.now();
          if (t < this.last) this.back += 1;
          this.last = t;
          this.port.postMessage([t, this.back]);
          return true;
        }
      });
    \`], { type: 'text/javascript' })));
    const node = new AudioWorkletNode(ctx, 'clock');
    const got = [];
    const all = new Promise((go) => { node.port.onmessage = (e) => { got.push(e.data); if (got.length === 11) go(); }; });
    node.connect(ctx.destination);
    await ctx.startRendering();
    await all;
    const after = performance.now();
    const [loaded, made] = got[0];
    const [last, back] = got[10];
    out([loaded >= before, loaded <= last, last <= after, back, made]);
  `);
  assert.deepEqual(r, [true, true, true, 0, true]);
});
