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
