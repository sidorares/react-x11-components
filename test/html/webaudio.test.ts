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
