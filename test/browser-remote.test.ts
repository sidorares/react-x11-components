// The example browser's remote debugging (`examples/browser/remote/`): a
// tab's agent driven over a real WebSocket, as a Chrome DevTools Protocol
// client drives it — what it evaluates, presses, types and reads back, what
// it emulates and intercepts — and the browser's endpoint carrying a
// session to it.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { TestContext } from 'node:test';
import { useState } from 'react';
import { PNG } from 'pngjs';
import { act, cleanup, renderX11 } from 'react-x11/test';
import type { ScrollableNode } from 'react-x11';

import { Html, preloadHtmlScripts, useHtmlHandle } from '../src/html/index.js';
import type { HtmlHandle, HtmlTransport } from '../src/html/index.js';
import { PageAgent } from '../examples/browser/remote/agent.js';
import type { Emulation } from '../examples/browser/remote/agent.js';
import {
  RemoteDebuggingEndpoint,
  deviceMetrics,
} from '../examples/browser/remote/endpoint.js';
import {
  parseHostRules,
  resolveByRules,
} from '../examples/browser/host-rules.js';
import { nativeKeys } from '../examples/browser/remote/input.js';
import {
  NetworkTap,
  patternRegExp,
} from '../examples/browser/remote/network.js';
import { connectWebSocket } from '../examples/browser/remote/websocket.js';
import type { WebSocketConnection } from '../examples/browser/remote/websocket.js';
import { FONTS, h } from './html/harness.js';

afterEach(cleanup);

const PAGE = 'https://example.test/page.html';

/** A protocol client over one socket: commands answered by id, and the
 *  events it was sent, kept to wait on. */
class Client {
  private _next = 0;
  private readonly _waiting = new Map<
    number,
    (message: Record<string, unknown>) => void
  >();
  readonly events: {
    method: string;
    params: Record<string, unknown>;
    sessionId?: string;
  }[] = [];

  constructor(readonly socket: WebSocketConnection) {
    socket.onMessage((text) => {
      const message = JSON.parse(text) as Record<string, unknown>;
      if (typeof message.id === 'number') {
        this._waiting.get(message.id)?.(message);
        this._waiting.delete(message.id);
      } else {
        this.events.push(message as never);
      }
    });
  }

  /** The whole reply: `{ result }` or `{ error }`. */
  raw(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<Record<string, unknown>> {
    const id = ++this._next;
    return new Promise((resolve) => {
      this._waiting.set(id, resolve);
      this.socket.send(
        JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }),
      );
    });
  }

  async send(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<Record<string, unknown>> {
    const reply = await this.raw(method, params, sessionId);
    if (reply.error) {
      throw new Error(`${method}: ${JSON.stringify(reply.error)}`);
    }
    return reply.result as Record<string, unknown>;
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

interface Driven {
  client: Client;
  agent: PageAgent;
  handle: HtmlHandle;
  network: NetworkTap;
  emulation: () => Emulation;
}

/** A page in a pane 400 by 300 at the window's top left, with its agent
 *  listening and a client connected to it. */
async function driven(
  t: TestContext,
  source: string,
  options: { scale?: number; network?: NetworkTap } = {},
): Promise<Driven | null> {
  if (!FONTS || !(await preloadHtmlScripts())) {
    t.skip('needs the in-process server and the script engine');
    return null;
  }
  const out = {} as Driven;
  const network = options.network ?? new NetworkTap();
  let pane: ScrollableNode | null = null;
  let emulation: Emulation = { preludes: [] };
  let setEmulation: (e: Emulation) => void = () => {};
  function Page() {
    const handle = useHtmlHandle();
    out.handle = handle;
    const [shown, set] = useState(emulation);
    setEmulation = (e) => {
      emulation = e;
      set(e);
    };
    return h(
      'box',
      {
        ref: (node: unknown) => void (pane = node as ScrollableNode),
        style: { width: 400, height: 300, overflow: 'scroll' },
      },
      h(Html, {
        source,
        partial: false,
        baseUrl: PAGE,
        ref: handle.ref,
        scripts: { preludes: shown.preludes },
        preferredColorScheme: shown.colorScheme,
        reducedMotion: shown.reducedMotion,
      }),
    );
  }
  await renderX11(h(Page), {
    width: 440,
    height: 340,
    fonts: FONTS,
    scale: options.scale ?? 1,
  });
  const agent = new PageAgent({
    targetId: 'tab-1',
    handle: () => out.handle,
    viewport: () => pane,
    zoom: () => 1,
    url: () => PAGE,
    title: () => out.handle.title ?? '',
    scripted: () => true,
    navigate: () => {},
    reload: () => {},
    go: () => {},
    history: () => ({ entries: [{ url: PAGE, title: '' }], index: 0 }),
    // told from inside a command, between the turns `waitUntil` acts in
    emulation: () => emulation,
    emulate: (e) => setEmulation({ ...emulation, ...e }),
    bringToFront: () => {},
    network,
  });
  const port = await agent.listen();
  const client = new Client(await connectWebSocket(`ws://127.0.0.1:${port}/`));
  t.after(() => {
    client.socket.close();
    agent.close();
  });
  Object.assign(out, {
    client,
    agent,
    network,
    emulation: () => emulation,
  });
  // the page's scripts have run once its first frame is in
  await waitUntil(async () => {
    const r = await client.raw('Runtime.evaluate', { expression: 'ready' });
    return (
      (r.result as { result?: { value?: unknown } })?.result?.value === true
    );
  });
  return out;
}

async function waitUntil(ok: () => Promise<boolean> | boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('timed out');
    await act(() => new Promise((r) => setTimeout(r, 15)));
  }
}

const valueOf = (r: Record<string, unknown>) =>
  (r.result as { value?: unknown }).value;

test('Runtime.evaluate runs in the page, by value, by id, awaited and thrown', async (t) => {
  const page = await driven(
    t,
    '<p id=out>x</p><script>var ready = true; var greeting = "hi";</script>',
  );
  if (!page) return;
  const { client } = page;
  assert.equal(
    valueOf(
      await client.send('Runtime.evaluate', { expression: 'greeting + "!"' }),
    ),
    'hi!',
  );
  assert.equal(
    valueOf(await client.send('Runtime.evaluate', { expression: '6 * 7' })),
    42,
  );
  // NaN has no JSON, so it is unserializable
  const nan = await client.send('Runtime.evaluate', { expression: '0/0' });
  assert.equal(
    (nan.result as { unserializableValue?: string }).unserializableValue,
    'NaN',
  );
  // an object by value is its JSON
  assert.deepEqual(
    valueOf(
      await client.send('Runtime.evaluate', {
        expression: '({ a: 1, b: [2, "three"] })',
        returnByValue: true,
      }),
    ),
    { a: 1, b: [2, 'three'] },
  );
  // a promise, awaited, is what it settles to, a turn later
  assert.equal(
    valueOf(
      await client.send('Runtime.evaluate', {
        expression:
          'new Promise((r) => setTimeout(() => r(greeting.length), 20))',
        awaitPromise: true,
      }),
    ),
    2,
  );
  // what it throws is its exception, not the command's error
  const thrown = await client.send('Runtime.evaluate', {
    expression: 'nope.nope',
  });
  const details = thrown.exceptionDetails as {
    exception: { subtype?: string; description?: string };
  };
  assert.equal(details.exception.subtype, 'error');
  assert.match(String(details.exception.description), /ReferenceError/);
  // an element is an object kept by id, which callFunctionOn is called on
  const node = await client.send('Runtime.evaluate', {
    expression: 'document.getElementById("out")',
  });
  const remote = node.result as { subtype?: string; objectId?: string };
  assert.equal(remote.subtype, 'node');
  assert.ok(remote.objectId);
  assert.equal(
    valueOf(
      await client.send('Runtime.callFunctionOn', {
        functionDeclaration: 'function (suffix) { return this.id + suffix; }',
        objectId: remote.objectId,
        arguments: [{ value: '!' }],
        returnByValue: true,
      }),
    ),
    'out!',
  );
  const props = await client.send('Runtime.getProperties', {
    objectId: (
      (await client.send('Runtime.evaluate', { expression: '({ k: 5 })' }))
        .result as { objectId: string }
    ).objectId,
  });
  assert.deepEqual(
    (props.result as { name: string; value: { value: unknown } }[]).map((p) => [
      p.name,
      p.value.value,
    ]),
    [['k', 5]],
  );
});

test('Input presses where the page is, and types into its field', async (t) => {
  const page = await driven(
    t,
    '<style>body { margin: 0 } button { position: absolute; left: 100px; top: 50px; width: 80px; height: 30px }</style>' +
      '<button id=b onclick="clicks++">go</button>' +
      '<input id=i style="position:absolute; left: 10px; top: 150px; width: 200px">' +
      '<script>var ready = true; var clicks = 0;</script>',
  );
  if (!page) return;
  const { client } = page;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await client.send('Input.dispatchMouseEvent', {
      type,
      x: 140,
      y: 65,
      button: 'left',
      clickCount: 1,
    });
  }
  await waitUntil(
    async () =>
      valueOf(
        await client.send('Runtime.evaluate', { expression: 'clicks' }),
      ) === 1,
  );
  // a press beside the button clicks nothing
  for (const type of ['mousePressed', 'mouseReleased']) {
    await client.send('Input.dispatchMouseEvent', {
      type,
      x: 300,
      y: 65,
      button: 'left',
    });
  }
  await act(() => new Promise((r) => setTimeout(r, 50)));
  assert.equal(
    valueOf(await client.send('Runtime.evaluate', { expression: 'clicks' })),
    1,
  );
  // into the field: a press to focus it, keys, and text with no key
  for (const type of ['mousePressed', 'mouseReleased']) {
    await client.send('Input.dispatchMouseEvent', {
      type,
      x: 50,
      y: 160,
      button: 'left',
    });
  }
  for (const key of ['a', 'b']) {
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      text: key,
    });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key });
  }
  await client.send('Input.insertText', { text: 'cd' });
  await client.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: 'Backspace',
  });
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Backspace',
  });
  await waitUntil(
    async () =>
      valueOf(
        await client.send('Runtime.evaluate', {
          expression: 'document.getElementById("i").value',
        }),
      ) === 'abc',
  );
});

test('Page.captureScreenshot is a PNG of the viewport, in device pixels', async (t) => {
  const page = await driven(
    t,
    '<style>html, body { margin: 0; background: rgb(0, 128, 255) }</style>' +
      '<div style="width: 100px; height: 100px; background: rgb(255, 0, 0)"></div>' +
      '<script>var ready = true</script>',
  );
  if (!page) return;
  const shot = await page.client.send('Page.captureScreenshot', {
    format: 'png',
  });
  const png = PNG.sync.read(Buffer.from(String(shot.data), 'base64'));
  assert.equal(png.width, 400);
  assert.equal(png.height, 300);
  const at = (x: number, y: number) => {
    const i = (y * png.width + x) * 4;
    return [png.data[i], png.data[i + 1], png.data[i + 2]];
  };
  assert.deepEqual(at(50, 50), [255, 0, 0]);
  assert.deepEqual(at(300, 200), [0, 128, 255]);
  // a clip is the document's CSS pixels
  const clipped = await page.client.send('Page.captureScreenshot', {
    clip: { x: 90, y: 90, width: 20, height: 10, scale: 1 },
  });
  const part = PNG.sync.read(Buffer.from(String(clipped.data), 'base64'));
  assert.equal(part.width, 20);
  assert.equal(part.height, 10);
  assert.deepEqual([...part.data.subarray(0, 3)], [255, 0, 0]);
  assert.deepEqual(
    [...part.data.subarray((part.width - 1) * 4, (part.width - 1) * 4 + 3)],
    [0, 128, 255],
  );
  const metrics = await page.client.send('Page.getLayoutMetrics');
  assert.deepEqual(metrics.cssLayoutViewport, {
    pageX: 0,
    pageY: 0,
    clientWidth: 400,
    clientHeight: 300,
  });
});

test('a screenshot at 2x is twice as large, and a click lands where it is drawn', async (t) => {
  const page = await driven(
    t,
    '<style>body { margin: 0 }</style>' +
      '<div id=d style="margin-left: 200px; width: 50px; height: 50px; background: rgb(0, 200, 0)" onclick="hit = true"></div>' +
      '<script>var ready = true; var hit = false;</script>',
    { scale: 2 },
  );
  if (!page) return;
  const shot = await page.client.send('Page.captureScreenshot');
  const png = PNG.sync.read(Buffer.from(String(shot.data), 'base64'));
  assert.equal(png.width, 800);
  const i = (50 * png.width + 450) * 4;
  assert.deepEqual([...png.data.subarray(i, i + 3)], [0, 200, 0]);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.client.send('Input.dispatchMouseEvent', {
      type,
      x: 225,
      y: 25,
      button: 'left',
    });
  }
  await waitUntil(
    async () =>
      valueOf(
        await page.client.send('Runtime.evaluate', { expression: 'hit' }),
      ) === true,
  );
});

test('Emulation sets where the device is, how it is held and its pressure, into the tab’s emulation', async (t) => {
  const page = await driven(t, '<script>var ready = true</script>');
  if (!page) return;
  const { client } = page;
  await client.send('Emulation.setGeolocationOverride', {
    latitude: 51.5,
    longitude: -0.12,
    accuracy: 20,
  });
  assert.deepEqual(page.emulation().geolocation, {
    latitude: 51.5,
    longitude: -0.12,
    accuracy: 20,
    altitude: null,
    altitudeAccuracy: null,
    heading: null,
    speed: null,
  });
  // none: a position that cannot be told, as Chrome has it
  await client.send('Emulation.setGeolocationOverride', {});
  assert.equal(page.emulation().geolocation, 'unavailable');
  await client.send('Emulation.clearGeolocationOverride');
  assert.equal(page.emulation().geolocation, undefined);
  await client.send('DeviceOrientation.setDeviceOrientationOverride', {
    alpha: 10,
    beta: 20,
    gamma: 30,
  });
  assert.deepEqual(page.emulation().attitude, {
    alpha: 10,
    beta: 20,
    gamma: 30,
  });
  await client.send('DeviceOrientation.clearDeviceOrientationOverride');
  assert.equal(page.emulation().attitude, undefined);
  await client.send('Emulation.setPressureStateOverride', {
    source: 'cpu',
    state: 'critical',
  });
  assert.equal(page.emulation().pressure, 'critical');
  const refused = await client.raw('Emulation.setPressureStateOverride', {
    source: 'cpu',
    state: 'melting',
  });
  assert.ok(refused.error);
  // and each leaves what the others set as it was
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  assert.equal(page.emulation().pressure, 'critical');
});

test('Emulation answers the page’s media queries, and a new document runs the client’s scripts first', async (t) => {
  const page = await driven(t, '<script>var ready = true</script>');
  if (!page) return;
  const { client } = page;
  const dark = () =>
    client.send('Runtime.evaluate', {
      expression: 'matchMedia("(prefers-color-scheme: dark)").matches',
    });
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  await waitUntil(async () => valueOf(await dark()) === true);
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'light' }],
  });
  await waitUntil(async () => valueOf(await dark()) === false);
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  assert.equal(page.emulation().reducedMotion, true);
  // a media feature nobody emulates says so
  const refused = await client.raw('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-contrast', value: 'more' }],
  });
  assert.ok(refused.error);
  const { identifier } = await client.send(
    'Page.addScriptToEvaluateOnNewDocument',
    { source: 'window.injected = 7;' },
  );
  assert.deepEqual(page.emulation().preludes, ['window.injected = 7;']);
  await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  assert.deepEqual(page.emulation().preludes, []);
  // and what is unknown is "method not found"
  const unknown = await client.raw('DOMSnapshot.captureSnapshot');
  assert.equal((unknown.error as { code: number }).code, -32601);
});

test('a document runs the preludes it is given before its own scripts', async (t) => {
  if (!FONTS || !(await preloadHtmlScripts())) return t.skip();
  const handle = { current: null as HtmlHandle | null };
  function Page() {
    const own = useHtmlHandle();
    handle.current = own;
    return h(Html, {
      source:
        '<p id=o></p><script>document.getElementById("o").textContent = String(window.before);</script>',
      partial: false,
      baseUrl: PAGE,
      ref: own.ref,
      scripts: { preludes: ['window.before = "first";'] },
    });
  }
  await renderX11(h(Page), { width: 200, height: 100, fonts: FONTS });
  await waitUntil(async () => {
    const r = await handle.current!.evaluateScript({
      kind: 'eval',
      expression: 'document.getElementById("o").textContent',
    });
    return !!r && JSON.parse(r).result.value === 'first';
  });
});

test('the network tap holds what Fetch.enable matches, and a client answers it', async () => {
  const tap = new NetworkTap();
  const sent: string[] = [];
  const inner: HtmlTransport = async (url) => {
    sent.push(url);
    return new Response('from the wire', {
      headers: { 'content-type': 'text/plain' },
    }) as never;
  };
  const transport = tap.wrap(inner);
  const paused: { id: string; url: string; type: string }[] = [];
  tap.watcher = {
    sent: () => {},
    received: () => {},
    finished: () => {},
    failed: () => {},
    paused: (id, request, type) => paused.push({ id, url: request.url, type }),
  };
  tap.intercept([{ urlPattern: '*.json' }]);
  const signal = new AbortController().signal;
  const init = (dest: string) => ({
    method: 'GET',
    headers: { 'Sec-Fetch-Dest': dest },
    signal,
    redirect: 'manual' as const,
  });
  // what no pattern names goes straight to the wire
  const plain = await transport('https://x.test/a.css', init('style'));
  assert.equal(await new Response(plain.body as never).text(), 'from the wire');
  // what one names waits, and is answered by the client
  const held = transport('https://x.test/data.json', init('empty'));
  await waitUntil(() => paused.length === 1);
  assert.equal(paused[0].type, 'Fetch');
  assert.ok(
    tap.decide(paused[0].id, {
      kind: 'fulfill',
      status: 201,
      headers: [['content-type', 'application/json']],
      body: new TextEncoder().encode('{"made":true}'),
    }),
  );
  const answered = await held;
  assert.equal(answered.status, 201);
  assert.equal(
    await new Response(answered.body as never).text(),
    '{"made":true}',
  );
  assert.deepEqual(sent, ['https://x.test/a.css']);
  // failed, it is a network error
  const failing = transport('https://x.test/other.json', init('script'));
  await waitUntil(() => paused.length === 2);
  tap.decide(paused[1].id, { kind: 'fail', reason: 'BlockedByClient' });
  await assert.rejects(failing, /ERR_BLOCKEDBYCLIENT/);
  // continued elsewhere, it goes there
  const moved = transport('https://x.test/third.json', init('empty'));
  await waitUntil(() => paused.length === 3);
  tap.decide(paused[2].id, { kind: 'continue', url: 'https://y.test/moved' });
  await moved;
  assert.equal(sent.at(-1), 'https://y.test/moved');
  // and with interception off, nothing waits
  tap.intercept(null);
  await transport('https://x.test/last.json', init('empty'));
  assert.equal(paused.length, 3);
});

test('a URL pattern is the protocol’s wildcards', () => {
  assert.ok(patternRegExp('*').test('https://a.test/'));
  assert.ok(patternRegExp('https://*.test/?.png').test('https://a.test/x.png'));
  assert.ok(
    !patternRegExp('https://*.test/?.png').test('https://a.test/xy.png'),
  );
  assert.ok(patternRegExp('*\\*').test('a*'));
  assert.ok(!patternRegExp('*\\*').test('ab'));
});

test('a key is the keysym it types, with its modifiers as the window’s mask', () => {
  const [down] = nativeKeys({
    type: 'keyDown',
    key: 'A',
    text: 'A',
    modifiers: 8,
  })!;
  assert.equal(down.name, 'keydown');
  assert.equal(down.event.keysym, 0x41);
  assert.equal(down.event.baseKeysym, 0x61);
  assert.equal(down.event.codepoint, 0x41);
  assert.equal(down.event.buttons, 1);
  const [enter] = nativeKeys({ type: 'rawKeyDown', key: 'Enter' })!;
  assert.equal(enter.event.keysym, 0xff0d);
  assert.equal(enter.event.codepoint, undefined);
  // Ctrl+C types nothing
  const [copy] = nativeKeys({ type: 'keyDown', key: 'c', modifiers: 2 })!;
  assert.equal(copy.event.codepoint, undefined);
  assert.equal(copy.event.buttons, 4);
  assert.equal(nativeKeys({ type: 'keyDown', key: 'Hyper' }), null);
});

test('the browser endpoint lists its tabs and carries a session to a tab’s agent', async (t) => {
  // a stand-in agent: what it is sent comes back as its result
  const { createServer } = await import('node:http');
  const { acceptWebSocket } =
    await import('../examples/browser/remote/websocket.js');
  const agentServer = createServer();
  agentServer.on('upgrade', (request, socket, head) => {
    const ws = acceptWebSocket(request, socket, head)!;
    ws.onMessage((text) => {
      const command = JSON.parse(text) as { id: number; method: string };
      ws.send(
        JSON.stringify({ id: command.id, result: { echoed: command.method } }),
      );
      ws.send(JSON.stringify({ method: 'Page.loadEventFired', params: {} }));
    });
  });
  await new Promise<void>((r) => agentServer.listen(0, '127.0.0.1', r));
  const agentPort = (agentServer.address() as { port: number }).port;
  const opened: string[] = [];
  const closed: string[] = [];
  const viewports: unknown[] = [];
  const bounds: unknown[] = [];
  let listed: { id: string; url: string; title: string; port: number }[] = [];
  const endpoint: RemoteDebuggingEndpoint = new RemoteDebuggingEndpoint({
    openTab: (url) => {
      opened.push(url);
      // the browser lists a tab it opened a render later, as its effect does
      setTimeout(() =>
        endpoint.update([
          ...listed,
          { id: 'tab-9', url, title: '', port: agentPort },
        ]),
      );
      return 'tab-9';
    },
    closeTab: (id) => closed.push(id),
    activateTab: () => {},
    userAgent: () => 'UA',
    setViewport: (id, size) => viewports.push([id, size]),
    scale: () => 2,
    windowBounds: () => ({ width: 1180, height: 820 }),
    setWindowBounds: (b) => bounds.push(b),
    quit: () => {},
  });
  const port = await endpoint.listen(0);
  t.after(() => {
    endpoint.close();
    agentServer.close();
  });
  listed = [
    { id: 'tab-1', url: 'https://a.test/', title: 'A', port: agentPort },
  ];
  endpoint.update(listed);
  const list = (await (
    await fetch(`http://127.0.0.1:${port}/json/list`)
  ).json()) as { id: string; webSocketDebuggerUrl: string }[];
  assert.deepEqual(
    list.map((t) => t.id),
    ['tab-1'],
  );
  const version = (await (
    await fetch(`http://127.0.0.1:${port}/json/version`)
  ).json()) as { webSocketDebuggerUrl: string };
  assert.equal(version.webSocketDebuggerUrl, endpoint.webSocketDebuggerUrl);
  // a GET may not open a tab
  assert.equal(
    (await fetch(`http://127.0.0.1:${port}/json/new?https://b.test/`)).status,
    405,
  );

  const browser = new Client(
    await connectWebSocket(endpoint.webSocketDebuggerUrl),
  );
  t.after(() => browser.socket.close());
  await browser.send('Target.setDiscoverTargets', { discover: true });
  await browser.event('Target.targetCreated');
  const { targetInfos } = (await browser.send('Target.getTargets')) as {
    targetInfos: { targetId: string; url: string }[];
  };
  assert.deepEqual(
    targetInfos.map((i) => i.url),
    ['https://a.test/'],
  );
  const { sessionId } = (await browser.send('Target.attachToTarget', {
    targetId: 'tab-1',
    flatten: true,
  })) as { sessionId: string };
  const echoed = await browser.send('Runtime.evaluate', {}, sessionId);
  assert.deepEqual(echoed, { echoed: 'Runtime.evaluate' });
  const event = await browser.event('Page.loadEventFired');
  assert.equal(event.sessionId, sessionId);
  // the device metrics size the tab's pane, which is the browser's: in
  // CSS pixels, at the window's scale or none
  await browser.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 800, height: 600, deviceScaleFactor: 0, mobile: false },
    sessionId,
  );
  const otherScale = await browser.raw(
    'Emulation.setDeviceMetricsOverride',
    { width: 800, height: 600, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  assert.match(
    String((otherScale.error as { message: string }).message),
    /scale, 2, not 1/,
  );
  await browser.send('Emulation.clearDeviceMetricsOverride', {}, sessionId);
  assert.deepEqual(viewports, [
    ['tab-1', { width: 800, height: 600 }],
    ['tab-1', null],
  ]);
  // and the window's bounds are the browser's to say and set
  assert.deepEqual(
    await browser.send('Browser.getWindowForTarget', { targetId: 'tab-1' }),
    {
      windowId: 1,
      bounds: { width: 1180, height: 820, windowState: 'normal' },
    },
  );
  await browser.send('Browser.setWindowBounds', {
    windowId: 1,
    bounds: { width: 1000, height: 800 },
  });
  assert.deepEqual(bounds, [{ width: 1000, height: 800 }]);
  // Page.close is the browser's: the tab closes
  await browser.send('Page.close', {}, sessionId);
  assert.deepEqual(closed, ['tab-1']);
  const { targetId } = await browser.send('Target.createTarget', {
    url: 'https://c.test/',
  });
  assert.equal(targetId, 'tab-9');
  assert.deepEqual(opened, ['https://c.test/']);
  // a tab gone tells who discovers targets
  listed = [];
  endpoint.update([]);
  await browser.event('Target.targetDestroyed');
  await browser.event('Target.detachedFromTarget');
  // and a page's own socket is the agent's, carried whole
  endpoint.update([
    { id: 'tab-2', url: 'https://d.test/', title: '', port: agentPort },
  ]);
  const direct = new Client(
    await connectWebSocket(`ws://127.0.0.1:${port}/devtools/page/tab-2`),
  );
  t.after(() => direct.socket.close());
  assert.deepEqual(await direct.send('Page.enable'), { echoed: 'Page.enable' });
});

test('a device metrics override is a size in CSS pixels, at the window’s scale', () => {
  assert.deepEqual(deviceMetrics({ width: 800, height: 600 }, 2), {
    width: 800,
    height: 600,
  });
  assert.deepEqual(
    deviceMetrics({ width: 800, height: 600, deviceScaleFactor: 2 }, 2),
    { width: 800, height: 600 },
  );
  // a width and a height of 0 is no override, as Chrome reads them
  assert.equal(deviceMetrics({ width: 0, height: 0 }, 1), null);
  assert.throws(() => deviceMetrics({ width: 800, height: 0 }, 1));
  assert.throws(() => deviceMetrics({ width: -1, height: 600 }, 1));
  assert.throws(() => deviceMetrics({ width: 8, height: 6, mobile: true }, 1));
  assert.throws(
    () => deviceMetrics({ width: 8, height: 6, deviceScaleFactor: 1 }, 2),
    /scale, 2, not 1/,
  );
});

test('Network.setCacheDisabled forgets the cache now and at each navigation', async (t) => {
  let cleared = 0;
  const navigated: string[] = [];
  const agent = new PageAgent({
    targetId: 'tab-1',
    handle: () => ({}) as HtmlHandle,
    viewport: () => null,
    zoom: () => 1,
    url: () => PAGE,
    title: () => '',
    scripted: () => false,
    navigate: (url) => navigated.push(`${url} after ${cleared}`),
    reload: () => {},
    go: () => {},
    history: () => ({ entries: [], index: 0 }),
    emulation: () => ({ preludes: [] }),
    emulate: () => {},
    bringToFront: () => {},
    network: new NetworkTap(),
    clearCache: () => cleared++,
  });
  const port = await agent.listen();
  const client = new Client(await connectWebSocket(`ws://127.0.0.1:${port}/`));
  t.after(() => {
    client.socket.close();
    agent.close();
  });
  await client.send('Network.setCacheDisabled', { cacheDisabled: true });
  assert.equal(cleared, 1);
  await client.send('Page.navigate', { url: 'https://example.test/a' });
  await client.send('Network.setCacheDisabled', { cacheDisabled: false });
  await client.send('Page.navigate', { url: 'https://example.test/b' });
  assert.deepEqual(navigated, [
    'https://example.test/a after 2',
    'https://example.test/b after 2',
  ]);
  await client.send('Network.clearBrowserCache');
  assert.equal(cleared, 3);
});

test('host resolver rules map names as Chrome’s do, the first that matches', () => {
  const rules = parseHostRules(
    'MAP *nonexistent.*web-platform.test ~NOTFOUND, EXCLUDE www.example.test, MAP *web-platform.test 127.0.0.1,MAP *.example.test 10.0.0.1',
  );
  assert.equal(resolveByRules(rules, 'web-platform.test'), '127.0.0.1');
  assert.equal(resolveByRules(rules, 'www1.web-platform.test.'), '127.0.0.1');
  assert.equal(
    resolveByRules(rules, 'NONEXISTENT.web-platform.test'),
    '~NOTFOUND',
  );
  assert.equal(resolveByRules(rules, 'a.example.test'), '10.0.0.1');
  // an excluded name, and one no rule names, are DNS's
  assert.equal(resolveByRules(rules, 'www.example.test'), null);
  assert.equal(resolveByRules(rules, 'example.org'), null);
  assert.throws(() => parseHostRules('MAP onlyone'), /does not read/);
  assert.throws(() => parseHostRules('REWRITE a b'), /does not read/);
});
