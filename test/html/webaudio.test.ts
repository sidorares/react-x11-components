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
