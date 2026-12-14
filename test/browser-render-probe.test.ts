// The example browser's Rendering probe (`examples/browser/devtools/
// render-probe.ts`): that nothing of it is on a frame's path until a probe
// is switched on — the nodes it watches have no wrapper of its own and the
// prototypes are never touched — that switching every probe off takes it
// all away again, and that what it reports of a frame is what the frame
// did: a scroll that blitted, one a claim of the viewport poisoned, and
// the damage by what it was for.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup } from 'react-x11/test';

import {
  DOCUMENT_METHODS,
  RenderProbe,
  WINDOW_METHODS,
  describeFrame,
} from '../examples/browser/devtools/render-probe.js';
import type { ProbeFrame } from '../examples/browser/devtools/render-probe.js';
import { PageAgent } from '../examples/browser/remote/agent.js';
import { NetworkTap } from '../examples/browser/remote/network.js';
import { connectWebSocket } from '../examples/browser/remote/websocket.js';
import type { WebSocketConnection } from '../examples/browser/remote/websocket.js';
import type { HtmlHandle } from '../src/html/index.js';
import { FONTS, paneOf, renderScrolled } from './html/harness.js';

afterEach(cleanup);

/** A document many panes tall, of blocks a scroll can copy. */
const TALL =
  '<style>body{margin:0}p{margin:0;height:40px}' +
  'p:nth-child(odd){background:#cde}</style>' +
  Array.from({ length: 80 }, (_, i) => `<p>row ${i}</p>`).join('');

type Node = Record<string, unknown>;

/** The own properties of the names the probe wraps, on a node. */
function ownWrapped(node: Node, names: readonly string[]): string[] {
  return names.filter((name) =>
    // `_frame` is the `<Html>` node's own arrow property whatever the probe
    // does: what matters for it is that it is the one it was
    Object.prototype.hasOwnProperty.call(node, name),
  );
}

async function page() {
  const { el, result } = await renderScrolled(TALL, 300);
  await act();
  const doc = el as unknown as Node;
  const win = doc.root as Node;
  return { doc, win, result, pane: paneOf(el) };
}

test('nothing of the probe is on the frame path until a probe is on, and switching them off takes it all away', async (t) => {
  if (!FONTS) return t.skip('needs the in-process server');
  const { doc, win, pane } = await page();
  const winProto = Object.getPrototypeOf(win) as Node;
  const docProto = Object.getPrototypeOf(doc) as Node;
  // what the prototypes hold, by identity, before anything
  const protoBefore = new Map<string, unknown>();
  for (const name of WINDOW_METHODS)
    protoBefore.set(`w${name}`, winProto[name]);
  for (const name of DOCUMENT_METHODS)
    protoBefore.set(`d${name}`, docProto[name]);
  const ownFrame = doc._frame;

  const probe = new RenderProbe();
  probe.attach(doc);
  assert.deepEqual(ownWrapped(win, WINDOW_METHODS), [], 'attached, off');
  assert.equal(doc._frame, ownFrame);
  assert.deepEqual(
    ownWrapped(doc, DOCUMENT_METHODS).filter((n) => n !== '_frame'),
    [],
  );
  // frames with every probe off record nothing
  await act(() => pane.scrollTo({ y: 120 }));
  await act();
  assert.equal(probe.frames.length, 0);

  probe.set({
    paint: true,
    blit: true,
    animation: true,
    shifts: true,
    layers: true,
    fps: true,
  });
  assert.deepEqual(
    ownWrapped(win, WINDOW_METHODS).sort(),
    [...WINDOW_METHODS].sort(),
    'every window method wrapped once on',
  );
  assert.notEqual(doc._frame, ownFrame, 'the frame wrapped');
  for (const name of WINDOW_METHODS) {
    assert.equal(winProto[name], protoBefore.get(`w${name}`), name);
  }

  probe.set({
    paint: false,
    blit: false,
    animation: false,
    shifts: false,
    layers: false,
    fps: false,
  });
  assert.deepEqual(ownWrapped(win, WINDOW_METHODS), [], 'off again');
  assert.equal(doc._frame, ownFrame, 'its own frame back');
  assert.deepEqual(
    ownWrapped(doc, DOCUMENT_METHODS).filter((n) => n !== '_frame'),
    [],
  );
  for (const name of WINDOW_METHODS) {
    assert.equal(winProto[name], protoBefore.get(`w${name}`), name);
  }
  for (const name of DOCUMENT_METHODS) {
    assert.equal(docProto[name], protoBefore.get(`d${name}`), name);
  }
  // and a probe switched on alone wraps only what it needs
  probe.set({ animation: true });
  assert.deepEqual(ownWrapped(win, WINDOW_METHODS).sort(), [
    '_takeDamage',
    'invalidate',
  ]);
  probe.set({ animation: false });
  assert.deepEqual(ownWrapped(win, WINDOW_METHODS), []);
});

test('a scroll that blits is reported with its strip, and one a claim of the viewport poisons names the claim', async (t) => {
  if (!FONTS) return t.skip('needs the in-process server');
  const { doc, win, pane } = await page();
  const probe = new RenderProbe();
  probe.attach(doc);
  probe.set({ paint: true, blit: true });
  const frames: ProbeFrame[] = [];
  probe.onFrame((f) => frames.push(f));

  await act(() => pane.scrollTo({ y: 40 }));
  await act();
  const blitted = frames.find((f) => f.blit);
  assert.ok(blitted, `a frame with a blit: ${frames.map(describeFrame)}`);
  assert.equal(blitted.blit!.result, 'blitted', describeFrame(blitted));
  assert.equal(blitted.blit!.dy, -40);
  assert.ok(
    blitted.damage?.some((d) => d.kind === 'strip' && d.height >= 40),
    `the exposed strip: ${JSON.stringify(blitted.damage)}`,
  );

  frames.length = 0;
  const vp = (pane as unknown as { abs: Node }).abs;
  await act(() => {
    pane.scrollTo({ y: 80 });
    (win.invalidate as (...a: unknown[]) => void)(false, { ...vp }, 'content');
  });
  await act();
  const poisoned = frames.find((f) => f.blit);
  assert.ok(poisoned, `a frame with a blit: ${frames.map(describeFrame)}`);
  assert.equal(poisoned.blit!.result, 'poisoned', describeFrame(poisoned));
  assert.equal(poisoned.blit!.gate, 'claim');
  assert.equal(poisoned.blit!.claim?.reason, 'content');
  assert.match(poisoned.blit!.claim!.stack, /browser-render-probe\.test/);
  assert.equal(poisoned.blit!.claim!.byOverlay, false);
  probe.set({ paint: false, blit: false });
});

/** A protocol client: commands answered by id, events kept. */
class Cdp {
  private _next = 0;
  private readonly _waiting = new Map<number, (m: Node) => void>();
  readonly events: { method: string; params: Node }[] = [];
  constructor(readonly socket: WebSocketConnection) {
    socket.onMessage((text) => {
      const message = JSON.parse(text) as Node;
      if (typeof message.id === 'number') {
        this._waiting.get(message.id)?.(message);
        this._waiting.delete(message.id);
      } else this.events.push(message as never);
    });
  }
  async send(method: string, params: Node = {}): Promise<Node> {
    const id = ++this._next;
    const reply = await new Promise<Node>((resolve) => {
      this._waiting.set(id, resolve);
      this.socket.send(JSON.stringify({ id, method, params }));
    });
    if (reply.error)
      throw new Error(`${method}: ${JSON.stringify(reply.error)}`);
    return reply.result as Node;
  }
  async event(method: string, ms = 3000) {
    const end = Date.now() + ms;
    for (;;) {
      const found = this.events.find((e) => e.method === method);
      if (found) return found;
      if (Date.now() > end) throw new Error(`no ${method}`);
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
  }
}

test('the probes switch over the protocol: Overlay’s rendering switches, LayerTree’s layers and paints, and ReactX11.renderFrame', async (t) => {
  if (!FONTS) return t.skip('needs the in-process server');
  const { el, result } = await renderScrolled(TALL, 300);
  await act();
  const doc = el as unknown as Node;
  const win = doc.root as Node;
  const pane = paneOf(el);
  const probe = new RenderProbe(() => doc);
  const handle = {
    elementRect: () => null,
    title: '',
  } as unknown as HtmlHandle;
  const agent = new PageAgent({
    targetId: 'tab-1',
    handle: () => handle,
    viewport: () => pane as never,
    zoom: () => 1,
    url: () => 'https://example.test/',
    title: () => '',
    scripted: () => false,
    navigate: () => {},
    reload: () => {},
    go: () => {},
    history: () => ({ entries: [], index: 0 }),
    emulation: () => ({ preludes: [] }),
    emulate: () => {},
    bringToFront: () => {},
    network: new NetworkTap(),
    renderProbe: () => probe,
  });
  const port = await agent.listen();
  const cdp = new Cdp(await connectWebSocket(`ws://127.0.0.1:${port}/`));
  t.after(() => {
    cdp.socket.close();
    agent.close();
  });
  void result;

  await cdp.send('Overlay.setShowPaintRects', { result: true });
  assert.equal(probe.switches.paint, true);
  assert.ok(Object.prototype.hasOwnProperty.call(win, '_takeDamage'));
  await cdp.send('Overlay.setShowPaintRects', { result: false });
  assert.equal(probe.on, false);
  assert.deepEqual(ownWrapped(win, WINDOW_METHODS), [], 'off over CDP');

  await cdp.send('Overlay.setShowScrollBottleneckRects', { show: true });
  await cdp.send('Overlay.setShowDebugBorders', { show: true });
  await cdp.send('Overlay.setShowLayoutShiftRegions', { result: true });
  assert.deepEqual(
    { ...probe.switches },
    {
      paint: false,
      blit: true,
      animation: true,
      shifts: true,
      layers: false,
      fps: false,
    },
  );
  const set = await cdp.send('ReactX11.setRenderProbes', { paint: true });
  assert.equal((set.switches as Node).paint, true);

  await cdp.send('LayerTree.enable');
  const tree = await cdp.event('LayerTree.layerTreeDidChange');
  const layers = tree.params.layers as Node[];
  assert.equal(layers[0].layerId, 'document');
  assert.equal(layers[0].width, 400);

  await act(() => pane.scrollTo({ y: 40 }));
  await act();
  const painted = await cdp.event('LayerTree.layerPainted');
  assert.equal(painted.params.layerId, 'document');
  const clip = painted.params.clip as Node;
  assert.equal(typeof clip.height, 'number');
  const frame = await cdp.event('ReactX11.renderFrame');
  const blitted = cdp.events
    .filter((e) => e.method === 'ReactX11.renderFrame')
    .map((e) => e.params.frame as ProbeFrame)
    .find((f) => f.blit);
  assert.ok(blitted, JSON.stringify(frame.params));
  assert.equal(blitted.blit!.result, 'blitted');
  const kept = await cdp.send('ReactX11.getRenderFrames');
  assert.ok((kept.frames as unknown[]).length >= 1);

  await assert.rejects(
    cdp.send('ReactX11.getFrameStats'),
    /not being measured/,
  );
  await cdp.send('Overlay.setShowFPSCounter', { show: true });
  await act(() => pane.scrollTo({ y: 120 }));
  await act();
  const stats = await cdp.send('ReactX11.getFrameStats', { windowMs: 60000 });
  assert.ok((stats.timings as unknown[]).length >= 1, JSON.stringify(stats));
  assert.ok(((stats.stats as Node).frames as number) >= 1);
  await cdp.send('Overlay.setShowFPSCounter', { show: false });
  assert.equal(probe.timings.length, 0);

  await cdp.send('LayerTree.disable');
  assert.equal(probe.switches.layers, false);
  await cdp.send('ReactX11.setRenderProbes', {
    paint: false,
    blit: false,
    animation: false,
    shifts: false,
  });
  assert.equal(probe.on, false);
  assert.deepEqual(ownWrapped(win, WINDOW_METHODS), []);
  assert.deepEqual(
    ownWrapped(doc, DOCUMENT_METHODS).filter((n) => n !== '_frame'),
    [],
  );
});

test('the animation probe counts the frames restyled in place and names the animations the clock paints', async (t) => {
  if (!FONTS) return t.skip('needs the in-process server');
  const { el } = await renderScrolled(
    '<style>@keyframes c{from{background:#f00}to{background:#00f}}' +
      '#a{width:50px;height:50px;animation:c 1s infinite alternate}</style>' +
      '<div id=a></div>',
    300,
  );
  await act();
  const probe = new RenderProbe(() => el);
  probe.set({ animation: true });
  const frames: ProbeFrame[] = [];
  probe.onFrame((f) => frames.push(f));
  const end = Date.now() + 3000;
  while (!frames.some((f) => f.animation?.restyled) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 30)));
  }
  assert.ok(
    frames.some((f) => f.animation && f.animation.restyled > 0),
    `a frame restyled in place: ${frames.map(describeFrame)}`,
  );
  const { lifted, clocked } = probe.animations();
  assert.equal(lifted.length, 0, 'no presenter lifts anything here');
  assert.equal(clocked.length, 1);
  assert.equal(clocked[0].pseudo, '');
  probe.set({ animation: false });
});

test('the frame rate probe times each frame that painted, the page’s apart, and wraps only the frame', async (t) => {
  if (!FONTS) return t.skip('needs the in-process server');
  const { doc, win, pane } = await page();
  const probe = new RenderProbe(() => doc);
  probe.set({ fps: true });
  assert.deepEqual(ownWrapped(win, WINDOW_METHODS).sort(), [
    '_flushFrame',
    '_takeDamage',
    'invalidate',
  ]);
  for (const y of [40, 80, 120]) {
    await act(() => pane.scrollTo({ y }));
    await act();
  }
  assert.ok(probe.timings.length >= 3, JSON.stringify(probe.timings));
  assert.ok(probe.timings.every((f) => f.ms >= 0));
  assert.ok(
    probe.timings.some((f) => f.page),
    'a scroll repaints the page',
  );
  const stats = probe.frameStats(60000);
  assert.ok(stats.frames >= 3);
  assert.ok(stats.worst >= stats.p95 && stats.p95 >= stats.median);
  // a frame that is not the page's: a repaint beside the document only
  const before = probe.timings.length;
  await act(() =>
    (win.invalidate as (...a: unknown[]) => void)(
      false,
      { x: 0, y: 330, width: 50, height: 20 },
      'content',
    ),
  );
  await act();
  const last = probe.timings[probe.timings.length - 1];
  if (probe.timings.length > before) assert.equal(last.page, false);
  assert.equal(probe.frames.length, 0, 'fps alone keeps no frame log');
  probe.set({ fps: false });
  assert.deepEqual(ownWrapped(win, WINDOW_METHODS), []);
  assert.equal(probe.timings.length, 0);
});
