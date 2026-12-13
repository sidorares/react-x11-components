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
