// One tab's half of the browser's remote debugging: a WebSocket on this
// page's process speaking the Chrome DevTools Protocol for the page it
// shows. The browser's endpoint (`endpoint.ts`) lists the tab and hands a
// client to it — straight, at `/devtools/page/<id>`, or as a session of the
// browser's own socket — and the commands land here, where the document is.
//
// What it speaks is the part a test needs to drive a page, and no more:
//
// - `Page`: navigate, reload, the history, screenshots, the layout's
//   metrics, scripts to run in each new document, and the lifecycle events
//   a client waits on.
// - `Runtime`: evaluate, `callFunctionOn`, an object's properties, and
//   what the page writes to its console — through `<Html>`'s
//   `evaluateScript`, in the page's own realm. Where its scripts do not run
//   there is no realm, and these fail saying so.
// - `Input`: the mouse, the wheel and the keyboard, emitted on the window as
//   its backend would (`input.ts`), and text typed with no key.
// - `Emulation`: the colour scheme and the preference for motion a page's
//   media queries are answered from, its scripts switched off, its user
//   agent, where the device is (`setGeolocationOverride`), how it is held
//   (`DeviceOrientation.setDeviceOrientationOverride`) and how hard it works
//   (`setPressureStateOverride`) — the record the devtools' Emulation panel
//   changes as well (`../emulation.ts`).
// - `Network` and `Fetch`: what goes over the wire, and a request held for
//   the client to continue, answer or fail (`network.ts`).
// - `Overlay`'s rendering switches and `LayerTree`: the devtools' Rendering
//   probe (`devtools/render-probe.ts`) — paint flashing, scroll bottlenecks,
//   layout shift regions and layer borders drawn over the page, each
//   frame's damage as `LayerTree.layerPainted`, and the layers a presenter
//   lifted animations onto as `layerTreeDidChange` — so one client can ask
//   Chrome and this browser the same thing. What the blit did, which no
//   Chrome domain has, is `ReactX11.renderFrame`.
//
// Everything else a client sends that only switches a domain on is
// answered with nothing, so a client that enables more than it uses still
// starts; anything that would need what this browser does not have says so
// with the protocol's "method not found".
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DrawnNode, ScrollableNode } from 'react-x11';

import type { HtmlHandle } from '../../../src/html/index.js';
import type {
  ProbeFrame,
  ProbeRect,
  ProbeSwitches,
  RenderProbe,
} from '../devtools/render-probe.js';
import { encodePng } from '../../../src/html/scripts/png.js';
import {
  WHEEL_NOTCH_PX,
  buttonNumber,
  modifierMask,
  nativeKeys,
  textInput,
} from './input.js';
import type { CdpKeyEvent } from './input.js';
import type { Decision, NetworkTap, NetworkWatcher } from './network.js';
import {
  CdpError,
  INVALID_PARAMS,
  METHOD_NOT_FOUND,
  PRODUCT,
  PROTOCOL_VERSION,
  monotonic,
  num,
  str,
} from './protocol.js';
import type { Command, Params } from './protocol.js';
import { acceptWebSocket } from './websocket.js';
import type { WebSocketConnection } from './websocket.js';

import type { Emulation } from '../emulation.js';
export type { Emulation } from '../emulation.js';

/** What the agent asks of the page it drives (`page.tsx`). */
export interface AgentPage {
  /** The tab's id, which is the frame's and the target's. */
  readonly targetId: string;
  /** The document shown. */
  handle(): HtmlHandle;
  /** The pane the document is shown in. */
  viewport(): ScrollableNode | null;
  zoom(): number;
  url(): string;
  title(): string;
  /** Whether the document shown runs its scripts. */
  scripted(): boolean;
  navigate(url: string): void;
  reload(ignoreCache: boolean): void;
  /** A step through the history. */
  go(delta: number): void;
  history(): { entries: { url: string; title: string }[]; index: number };
  /** What the tab emulates now, which the devtools change too. */
  emulation(): Emulation;
  /** Change a part of it. */
  emulate(change: Partial<Emulation>): void;
  bringToFront(): void;
  network: NetworkTap;
  /** Forget what the network's caches keep, so nothing kept before is used
   *  again (`HtmlNetwork.clear`, a hard reload's). */
  clearCache?(): void;
  /** The tab's Rendering probe, which the devtools' panel shares. */
  renderProbe?(): RenderProbe | null;
  /** A permission for an origin as a remote client sets it
   *  (`Browser.setPermission`), or null to go back to what the profile and
   *  the user say. */
  setPermission?(
    name: string,
    origin: string,
    state: 'granted' | 'denied' | 'prompt' | null,
  ): void;
}

/** `Browser.grantPermissions`' permission types, by the permission names
 *  a page's `navigator.permissions` asks. */
const PERMISSION_TYPES: Record<string, string> = {
  videoCapture: 'camera',
  audioCapture: 'microphone',
  displayCapture: 'display-capture',
  clipboardReadWrite: 'clipboard-read',
  clipboardSanitizedWrite: 'clipboard-write',
  notifications: 'notifications',
  geolocation: 'geolocation',
};

/** Commands that only switch something on, which this browser always has
 *  on or has nothing of: answered with nothing. */
const ACCEPTED = new Set([
  'Page.setLifecycleEventsEnabled',
  'Page.setBypassCSP',
  'Page.setInterceptFileChooserDialog',
  'Page.setAdBlockingEnabled',
  'Page.setFontFamilies',
  'Page.stopLoading',
  'Runtime.runIfWaitingForDebugger',
  'Runtime.discardConsoleEntries',
  'Runtime.setAsyncCallStackDepth',
  'Debugger.enable',
  'Debugger.disable',
  'Debugger.setAsyncCallStackDepth',
  'Debugger.setPauseOnExceptions',
  'Debugger.setBreakpointsActive',
  'Profiler.enable',
  'Performance.enable',
  'Performance.disable',
  'Security.enable',
  'Security.disable',
  'Security.setIgnoreCertificateErrors',
  'ServiceWorker.enable',
  'ServiceWorker.disable',
  'Inspector.enable',
  'Accessibility.enable',
  'Accessibility.disable',
  'Audits.enable',
  'Autofill.enable',
  'Autofill.setAddresses',
  'CSS.enable',
  'CSS.disable',
  'DOM.enable',
  'DOM.disable',
  'Overlay.enable',
  'Overlay.disable',
  'Emulation.setFocusEmulationEnabled',
  'Emulation.setTouchEmulationEnabled',
  'Emulation.setEmitTouchEventsForMouse',
  'Emulation.setDefaultBackgroundColorOverride',
  'Network.setBypassServiceWorker',
  'Target.setAutoAttach',
  'Target.setDiscoverTargets',
  'Input.setInterceptDrags',
]);

/** One client's connection: what it switched on. */
interface Client {
  socket: WebSocketConnection;
  page: boolean;
  runtime: boolean;
  network: boolean;
  log: boolean;
  /** `LayerTree.enable`. */
  layerTree: boolean;
  /** `ReactX11.setRenderProbes`: each frame the probe records. */
  renderFrames: boolean;
}

/** A probe's frame as JSON: its own fields, nothing it was made from. */
function plainFrame(frame: ProbeFrame): Record<string, unknown> {
  return JSON.parse(JSON.stringify(frame)) as Record<string, unknown>;
}

/** A console's level as `Runtime.consoleAPICalled` names it. */
function consoleType(level: string): string {
  switch (level) {
    case 'warn':
      return 'warning';
    case 'error':
    case 'info':
    case 'debug':
      return level;
    default:
      return 'log';
  }
}

/** The pixels of a rectangle of a window's context, straight RGBA, as its
 *  `getImageData` answers — a callback on X11 and macOS, a promise on
 *  Windows, at once on Wayland. (Not `readPixels`: ntk's is the server's
 *  own layout, unconverted.) */
function readPixels(
  ctx: Record<string, unknown>,
  x: number,
  y: number,
  width: number,
  height: number,
): Promise<{ data: Uint8Array; width: number; height: number }> {
  const get = ctx.getImageData as (...a: unknown[]) => unknown;
  if (typeof get !== 'function') {
    return Promise.reject(new CdpError('This window cannot be read back.'));
  }
  return new Promise((resolve, reject) => {
    const out = get.call(
      ctx,
      x,
      y,
      width,
      height,
      (
        error: unknown,
        image: { data: Uint8Array; width: number; height: number },
      ) => (error ? reject(error) : resolve(image)),
    ) as { then?: unknown; data?: Uint8Array } | undefined;
    if (out && typeof out.then === 'function') {
      (
        out as unknown as Promise<{
          data: Uint8Array;
          width: number;
          height: number;
        }>
      ).then(resolve, reject);
    } else if (out && out.data) {
      resolve(out as { data: Uint8Array; width: number; height: number });
    }
  });
}

/** A context of a window's own to read it back through, as
 *  `react-x11/test` reads one — the paint's may be over a surface in
 *  another pixel order — made once a window: ntk's `getContext` makes a new
 *  one, listening to the window, each time it is asked. */
const READERS = new WeakMap<object, Record<string, unknown> | null>();
function readContext(wnd: {
  getContext?: (kind: string) => Record<string, unknown>;
}): Record<string, unknown> | null {
  if (!READERS.has(wnd)) READERS.set(wnd, wnd.getContext?.('2d') ?? null);
  return READERS.get(wnd) ?? null;
}

/** The window a node is drawn in: its ntk window, which emits input, and
 *  the context it is painted with. */
function windowOf(node: DrawnNode): {
  emit: (name: string, event: Record<string, unknown>) => void;
  ctx: Record<string, unknown> | null;
} | null {
  const root = (node as unknown as { root?: unknown }).root as {
    window?: {
      emit?: (name: string, event: unknown) => void;
      getContext?: (kind: string) => Record<string, unknown>;
    };
    _ctx?: Record<string, unknown>;
  } | null;
  const wnd = root?.window;
  if (!wnd || typeof wnd.emit !== 'function') return null;
  return {
    emit: (name, event) => wnd.emit!(name, event),
    ctx: readContext(wnd) ?? root._ctx ?? null,
  };
}

const nextTick = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The page's agent: a server on a port of its own, on the loopback
 * interface alone, for the browser to hand clients to.
 */
export class PageAgent {
  private readonly _clients = new Set<Client>();
  private _server: Server | null = null;
  private readonly _preludes = new Map<string, string>();
  private _preludeNext = 0;
  private _loader = 0;
  private _context = 0;
  /** Whether a client asked for input to be dropped. */
  private _ignoreInput = false;
  /** The buttons a client holds down, as the window's mask. */
  private _held = 0;
  /** Whether a client turned the HTTP cache off (`Network.setCacheDisabled`). */
  private _cacheDisabled = false;

  constructor(private readonly _page: AgentPage) {
    _page.network.watcher = this._watcher;
  }

  /** Start listening, on an ephemeral port: the port it came to. */
  listen(): Promise<number> {
    const server = createServer((_request, response) => {
      response.writeHead(404).end();
    });
    server.on('upgrade', (request, socket, head) => {
      const ws = acceptWebSocket(request, socket, head);
      if (ws) this._attach(ws);
    });
    this._server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () =>
        resolve((server.address() as AddressInfo).port),
      );
    });
  }

  close(): void {
    for (const client of this._clients) client.socket.close();
    this._server?.close();
    this._server = null;
    this._page.network.intercept(null);
    this._page.network.watcher = null;
    this._unwatchFrames?.();
    this._unwatchFrames = null;
  }

  // --- what the page tells the agent -------------------------------------

  /** A navigation started: a new loader. */
  started(url: string): void {
    this._loader += 1;
    this._event('page', 'Page.frameStartedLoading', {
      frameId: this._page.targetId,
    });
    this._lifecycle('init');
    void url;
  }

  /** A document is shown: the frame navigated, and its realm, where its
   *  scripts run, is a new execution context. */
  committed(): void {
    this._event('page', 'Page.frameNavigated', {
      frame: this._frame(),
      type: 'Navigation',
    });
    this._lifecycle('commit');
    this._event('runtime', 'Runtime.executionContextsCleared', {});
    this._context += 1;
    if (this._page.scripted()) {
      this._event('runtime', 'Runtime.executionContextCreated', {
        context: this._contextDescription(),
      });
    }
  }

  /** The document's parse ended. */
  domContentLoaded(): void {
    this._event('page', 'Page.domContentEventFired', {
      timestamp: monotonic(),
    });
    this._lifecycle('DOMContentLoaded');
  }

  /** The document and what it asked for are in. */
  loaded(): void {
    this._event('page', 'Page.loadEventFired', { timestamp: monotonic() });
    this._lifecycle('load');
    this._lifecycle('networkIdle');
    this._event('page', 'Page.frameStoppedLoading', {
      frameId: this._page.targetId,
    });
  }

  /** What the page wrote to its console. */
  console(level: string, text: string): void {
    const timestamp = Date.now();
    this._event('runtime', 'Runtime.consoleAPICalled', {
      type: consoleType(level),
      args: [{ type: 'string', value: text }],
      executionContextId: this._context,
      timestamp,
    });
    this._event('log', 'Log.entryAdded', {
      entry: {
        source: 'javascript',
        level:
          level === 'warn' ? 'warning' : level === 'error' ? 'error' : 'info',
        text,
        timestamp,
      },
    });
  }

  // --- the protocol --------------------------------------------------------

  private _attach(socket: WebSocketConnection): void {
    const client: Client = {
      socket,
      page: false,
      runtime: false,
      network: false,
      log: false,
      layerTree: false,
      renderFrames: false,
    };
    this._clients.add(client);
    socket.onClose(() => {
      this._clients.delete(client);
      this._watchNetwork();
      this._watchFrames();
      // a client that goes lets go of what it held
      if (![...this._clients].length) this._page.network.intercept(null);
    });
    socket.onMessage((text) => {
      let command: Command;
      try {
        command = JSON.parse(text) as Command;
      } catch {
        return;
      }
      void this._run(client, command);
    });
  }

  private async _run(client: Client, command: Command): Promise<void> {
    const reply = (body: Record<string, unknown>) =>
      client.socket.send(
        JSON.stringify({
          id: command.id,
          ...body,
          ...(command.sessionId && { sessionId: command.sessionId }),
        }),
      );
    try {
      const result = await this._command(client, command.method, {
        ...(command.params ?? {}),
      });
      reply({ result: result ?? {} });
    } catch (error) {
      const known = error instanceof CdpError;
      reply({
        error: {
          code: known ? error.code : -32000,
          message: known ? error.message : String(error),
        },
      });
    }
  }

  private _event(
    domain:
      | 'page'
      | 'runtime'
      | 'network'
      | 'log'
      | 'fetch'
      | 'layerTree'
      | 'renderFrames',
    method: string,
    params: Record<string, unknown>,
  ): void {
    const text = JSON.stringify({ method, params });
    for (const client of this._clients) {
      if (domain === 'fetch' || client[domain]) client.socket.send(text);
    }
  }

  private _lifecycle(name: string): void {
    this._event('page', 'Page.lifecycleEvent', {
      frameId: this._page.targetId,
      loaderId: this._loaderId(),
      name,
      timestamp: monotonic(),
    });
  }

  private _loaderId(): string {
    return `L${this._loader}`;
  }

  private _origin(): string {
    try {
      const origin = new URL(this._page.url()).origin;
      return origin === 'null' ? '://' : origin;
    } catch {
      return '://';
    }
  }

  private _frame(): Record<string, unknown> {
    const url = this._page.url();
    return {
      id: this._page.targetId,
      loaderId: this._loaderId(),
      url,
      domainAndRegistry: '',
      securityOrigin: this._origin(),
      mimeType: 'text/html',
      secureContextType: url.startsWith('https:') ? 'Secure' : 'InsecureScheme',
      crossOriginIsolatedContextType: 'NotIsolated',
      gatedAPIFeatures: [],
    };
  }

  private _contextDescription(): Record<string, unknown> {
    return {
      id: this._context,
      origin: this._origin(),
      name: '',
      uniqueId: `${this._page.targetId}.${this._context}`,
      auxData: {
        isDefault: true,
        type: 'default',
        frameId: this._page.targetId,
      },
    };
  }

  private _emulate(change: Partial<Emulation>): void {
    this._page.emulate(change);
  }

  private _watchNetwork(): void {
    this._page.network.watching = [...this._clients].some((c) => c.network);
  }

  private readonly _watcher: NetworkWatcher = {
    sent: (requestId, request, type) =>
      this._event('network', 'Network.requestWillBeSent', {
        requestId,
        loaderId: this._loaderId(),
        documentURL: this._page.url(),
        request: { ...request, initialPriority: 'High', referrerPolicy: '' },
        timestamp: monotonic(),
        wallTime: Date.now() / 1000,
        initiator: { type: 'other' },
        type,
        frameId: this._page.targetId,
      }),
    received: (requestId, response, type) =>
      this._event('network', 'Network.responseReceived', {
        requestId,
        loaderId: this._loaderId(),
        timestamp: monotonic(),
        type,
        response: {
          ...response,
          connectionReused: false,
          connectionId: 0,
          encodedDataLength: 0,
          securityState: 'unknown',
        },
        frameId: this._page.targetId,
      }),
    finished: (requestId, bytes) =>
      this._event('network', 'Network.loadingFinished', {
        requestId,
        timestamp: monotonic(),
        encodedDataLength: bytes,
      }),
    failed: (requestId, errorText, type, canceled) =>
      this._event('network', 'Network.loadingFailed', {
        requestId,
        timestamp: monotonic(),
        type,
        errorText,
        canceled,
      }),
    paused: (requestId, request, resourceType) =>
      this._event('fetch', 'Fetch.requestPaused', {
        requestId,
        request,
        frameId: this._page.targetId,
        resourceType,
      }),
  };

  private async _evaluate(
    ask: Parameters<HtmlHandle['evaluateScript']>[0],
  ): Promise<Record<string, unknown>> {
    if (!this._page.scripted()) {
      throw new CdpError(
        'Scripts do not run on this page: Develop › JavaScript turns them on for its site, or Emulation.setScriptExecutionDisabled turned them off.',
      );
    }
    const json = await this._page.handle().evaluateScript(ask);
    if (json === null) {
      throw new CdpError('Execution context was destroyed.');
    }
    return JSON.parse(json) as Record<string, unknown>;
  }

  private async _command(
    client: Client,
    method: string,
    p: Params,
  ): Promise<Record<string, unknown> | void> {
    if (ACCEPTED.has(method)) return;
    const page = this._page;
    switch (method) {
      // --- Browser and Target, for a client attached to the page alone --
      case 'Browser.getVersion':
        return {
          protocolVersion: PROTOCOL_VERSION,
          product: PRODUCT,
          revision: '0',
          userAgent: this._page.emulation().userAgent ?? '',
          jsVersion: process.versions.v8,
        };
      case 'Target.getTargetInfo':
        return {
          targetInfo: {
            targetId: page.targetId,
            type: 'page',
            title: page.title(),
            url: page.url(),
            attached: true,
            canAccessOpener: false,
          },
        };

      // --- Page --------------------------------------------------------
      case 'Page.enable':
        client.page = true;
        return;
      case 'Page.disable':
        client.page = false;
        return;
      case 'Page.getFrameTree':
        return { frameTree: { frame: this._frame(), childFrames: [] } };
      case 'Page.getResourceTree':
        return {
          frameTree: { frame: this._frame(), childFrames: [], resources: [] },
        };
      case 'Page.navigate': {
        const url = str(p.url);
        if (!url) throw new CdpError('Invalid url', INVALID_PARAMS);
        try {
          new URL(url);
        } catch {
          return {
            frameId: page.targetId,
            errorText: 'Cannot navigate to invalid URL',
          };
        }
        if (this._cacheDisabled) page.clearCache?.();
        page.navigate(url);
        return { frameId: page.targetId, loaderId: `L${this._loader + 1}` };
      }
      case 'Page.reload':
        if (this._cacheDisabled) page.clearCache?.();
        page.reload(p.ignoreCache === true);
        return;
      case 'Page.getNavigationHistory': {
        const { entries, index } = page.history();
        return {
          currentIndex: index,
          entries: entries.map((e, id) => ({
            id,
            url: e.url,
            userTypedURL: e.url,
            title: e.title,
            transitionType: 'link',
          })),
        };
      }
      case 'Page.navigateToHistoryEntry': {
        const to = num(p.entryId);
        const { index, entries } = page.history();
        if (to === undefined || to < 0 || to >= entries.length) {
          throw new CdpError('No entry with passed id', INVALID_PARAMS);
        }
        if (to !== index) page.go(to - index);
        return;
      }
      case 'Page.resetNavigationHistory':
        throw new CdpError('A tab keeps its history.', METHOD_NOT_FOUND);
      case 'Page.bringToFront':
        page.bringToFront();
        return;
      case 'Page.close':
        // the browser's endpoint closes the tab before it gets here
        throw new CdpError('A page is closed by its browser.');
      case 'Page.addScriptToEvaluateOnNewDocument': {
        const source = str(p.source) ?? '';
        const identifier = String(++this._preludeNext);
        this._preludes.set(identifier, source);
        this._emulate({ preludes: [...this._preludes.values()] });
        // and the document shown now, where asked
        if (p.runImmediately === true && page.scripted()) {
          await this._evaluate({ kind: 'eval', expression: source });
        }
        return { identifier };
      }
      case 'Page.removeScriptToEvaluateOnNewDocument':
        this._preludes.delete(str(p.identifier) ?? '');
        this._emulate({ preludes: [...this._preludes.values()] });
        return;
      case 'Page.createIsolatedWorld':
        // a page's realm is one realm: a world of its own would be a second
        // context over the same DOM, which the engine does not make
        if (!page.scripted()) {
          throw new CdpError('Scripts do not run on this page.');
        }
        return { executionContextId: this._context };
      case 'Page.getLayoutMetrics':
        return this._layoutMetrics();
      case 'Page.captureScreenshot':
        return this._screenshot(p);

      // --- Runtime -----------------------------------------------------
      case 'Runtime.enable':
        client.runtime = true;
        if (page.scripted()) {
          client.socket.send(
            JSON.stringify({
              method: 'Runtime.executionContextCreated',
              params: { context: this._contextDescription() },
            }),
          );
        }
        return;
      case 'Runtime.disable':
        client.runtime = false;
        return;
      case 'Runtime.evaluate':
        return this._evaluate({
          kind: 'eval',
          expression: str(p.expression) ?? '',
          awaitPromise: p.awaitPromise === true,
          returnByValue: p.returnByValue === true,
        });
      case 'Runtime.callFunctionOn':
        return this._evaluate({
          kind: 'call',
          functionDeclaration: str(p.functionDeclaration) ?? '',
          objectId: str(p.objectId),
          arguments: Array.isArray(p.arguments) ? p.arguments : [],
          awaitPromise: p.awaitPromise === true,
          returnByValue: p.returnByValue === true,
        });
      case 'Runtime.getProperties': {
        const objectId = str(p.objectId);
        if (!objectId)
          throw new CdpError('objectId is required', INVALID_PARAMS);
        const props = await this._page
          .handle()
          .evaluateScript({ kind: 'properties', objectId });
        if (!props) throw new CdpError('Could not find object with given id');
        return { result: JSON.parse(props) };
      }
      case 'Runtime.releaseObject':
        await page.handle().evaluateScript({
          kind: 'release',
          objectId: str(p.objectId) ?? '',
        });
        return;
      case 'Runtime.releaseObjectGroup':
        // objects are kept in no groups: the realm lets them all go
        await page.handle().evaluateScript({ kind: 'release' });
        return;

      // --- Log ---------------------------------------------------------
      case 'Log.enable':
      case 'Console.enable':
        client.log = true;
        return;
      case 'Log.disable':
      case 'Console.disable':
        client.log = false;
        return;
      case 'Log.clear':
        return;

      // --- Input -------------------------------------------------------
      case 'Input.setIgnoreInputEvents':
        this._ignoreInput = p.ignore === true;
        return;
      case 'Input.dispatchMouseEvent':
        return this._mouse(p);
      case 'Input.dispatchKeyEvent':
        return this._key(p as unknown as CdpKeyEvent);
      case 'Input.insertText':
        return this._emitAll(textInput(str(p.text) ?? ''));

      // --- Emulation ---------------------------------------------------
      case 'Emulation.setEmulatedMedia': {
        const media = str(p.media) ?? '';
        if (media && media !== 'screen') {
          throw new CdpError(`Media type "${media}" is not emulated here.`);
        }
        const change: Partial<Emulation> = {};
        const features = Array.isArray(p.features) ? p.features : [];
        // an empty list ends the emulation, as in Chrome
        if (!features.length) {
          change.colorScheme = undefined;
          change.reducedMotion = undefined;
        }
        for (const f of features as { name?: string; value?: string }[]) {
          if (f.name === 'prefers-color-scheme') {
            change.colorScheme =
              f.value === 'dark' || f.value === 'light' ? f.value : undefined;
          } else if (f.name === 'prefers-reduced-motion') {
            change.reducedMotion =
              f.value === 'reduce'
                ? true
                : f.value === 'no-preference'
                  ? false
                  : undefined;
          } else {
            throw new CdpError(
              `Media feature "${f.name}" is not emulated here.`,
            );
          }
        }
        this._emulate(change);
        return;
      }
      case 'Emulation.setScriptExecutionDisabled':
        this._emulate({ scriptsDisabled: p.value === true });
        return;
      case 'Emulation.setUserAgentOverride':
      case 'Network.setUserAgentOverride':
        this._emulate({ userAgent: str(p.userAgent) || undefined });
        return;
      // where the device is: a position, or with none, one that cannot be
      // told, as Chrome has it; cleared, the machine's
      case 'Emulation.setGeolocationOverride': {
        const latitude = num(p.latitude);
        const longitude = num(p.longitude);
        this._emulate({
          geolocation:
            latitude === undefined || longitude === undefined
              ? 'unavailable'
              : {
                  latitude,
                  longitude,
                  accuracy: num(p.accuracy) ?? 1,
                  altitude: num(p.altitude) ?? null,
                  altitudeAccuracy: num(p.altitudeAccuracy) ?? null,
                  heading: num(p.heading) ?? null,
                  speed: num(p.speed) ?? null,
                },
        });
        return;
      }
      case 'Emulation.clearGeolocationOverride':
        this._emulate({ geolocation: undefined });
        return;
      case 'DeviceOrientation.setDeviceOrientationOverride':
        this._emulate({
          attitude: {
            alpha: num(p.alpha) ?? 0,
            beta: num(p.beta) ?? 0,
            gamma: num(p.gamma) ?? 0,
          },
        });
        return;
      case 'DeviceOrientation.clearDeviceOrientationOverride':
        this._emulate({ attitude: undefined });
        return;
      case 'Emulation.setPressureStateOverride': {
        const state = str(p.state);
        if (
          state !== 'nominal' &&
          state !== 'fair' &&
          state !== 'serious' &&
          state !== 'critical'
        ) {
          throw new CdpError('Invalid pressure state.', INVALID_PARAMS);
        }
        this._emulate({ pressure: state });
        return;
      }
      case 'Emulation.setPressureSourceOverrideEnabled':
        if (p.enabled === false) this._emulate({ pressure: undefined });
        return;
      // `Emulation.setDeviceMetricsOverride` sizes the tab's pane, which
      // is the browser's: the endpoint answers it and never sends it here

      // --- Network and Fetch --------------------------------------------
      case 'Network.enable':
        client.network = true;
        this._watchNetwork();
        return;
      case 'Network.disable':
        client.network = false;
        this._watchNetwork();
        return;
      case 'Network.setExtraHTTPHeaders': {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries((p.headers ?? {}) as object)) {
          headers[k] = String(v);
        }
        page.network.extraHeaders = headers;
        return;
      }
      case 'Network.emulateNetworkConditions':
        page.network.offline = p.offline === true;
        return;
      case 'Network.setCacheDisabled':
        // the HTTP cache is above the wire, where the tap is, so what it
        // answers is never seen there: off, what it keeps is forgotten now
        // and at each navigation, so every document and what it asks for
        // goes out again. What a document asks for twice is kept between.
        this._cacheDisabled = p.cacheDisabled === true;
        if (this._cacheDisabled) page.clearCache?.();
        return;
      case 'Network.clearBrowserCache':
        page.clearCache?.();
        return;

      // --- Browser, on a page's session ------------------------------------
      // a permission is kept by the page's process, whose documents ask it,
      // so a client sets it on the page's session, for the page's origin
      // where it names none
      case 'Browser.setPermission': {
        const name = str((p.permission as Params | undefined)?.name);
        const setting = str(p.setting);
        if (
          !name ||
          (setting !== 'granted' &&
            setting !== 'denied' &&
            setting !== 'prompt')
        ) {
          throw new CdpError('Invalid permission or setting', INVALID_PARAMS);
        }
        if (!page.setPermission)
          throw new CdpError('Permissions are not set here.');
        page.setPermission(name, this._originOf(p), setting);
        return;
      }
      case 'Browser.grantPermissions': {
        if (!page.setPermission)
          throw new CdpError('Permissions are not set here.');
        const origin = this._originOf(p);
        for (const name of Array.isArray(p.permissions) ? p.permissions : []) {
          page.setPermission(
            PERMISSION_TYPES[String(name)] ?? String(name),
            origin,
            'granted',
          );
        }
        return;
      }
      case 'Fetch.enable':
        page.network.intercept(
          Array.isArray(p.patterns)
            ? (p.patterns as Parameters<NetworkTap['intercept']>[0] & object)
            : [],
        );
        return;
      case 'Fetch.disable':
        page.network.intercept(null);
        return;
      case 'Fetch.continueRequest':
        return this._decide(p, {
          kind: 'continue',
          url: str(p.url),
          method: str(p.method),
          headers: Array.isArray(p.headers)
            ? Object.fromEntries(
                (p.headers as { name: string; value: string }[]).map((h) => [
                  h.name,
                  h.value,
                ]),
              )
            : undefined,
          postData:
            typeof p.postData === 'string'
              ? Buffer.from(p.postData, 'base64')
              : undefined,
        });
      case 'Fetch.fulfillRequest':
        return this._decide(p, {
          kind: 'fulfill',
          status: num(p.responseCode) ?? 200,
          statusText: str(p.responsePhrase),
          headers: Array.isArray(p.responseHeaders)
            ? (p.responseHeaders as { name: string; value: string }[]).map(
                (h): [string, string] => [h.name, h.value],
              )
            : [],
          body:
            typeof p.body === 'string'
              ? Buffer.from(p.body, 'base64')
              : new Uint8Array(0),
        });
      case 'Fetch.failRequest':
        return this._decide(p, {
          kind: 'fail',
          reason: str(p.errorReason) ?? 'Failed',
        });

      // --- the Rendering probe ------------------------------------------
      case 'Overlay.setShowPaintRects':
        this._probe().set({ paint: !!p.result });
        return;
      case 'Overlay.setShowScrollBottleneckRects':
        this._probe().set({ blit: !!p.show });
        return;
      case 'Overlay.setShowLayoutShiftRegions':
        this._probe().set({ shifts: !!p.result });
        return;
      case 'Overlay.setShowFPSCounter':
        this._probe().set({ fps: !!p.show });
        return;
      case 'ReactX11.getFrameStats': {
        const probe = this._probe();
        if (!probe.switches.fps) {
          throw new CdpError(
            'The frame rate is not being measured: Overlay.setShowFPSCounter turns it on.',
          );
        }
        return {
          stats: probe.frameStats(num(p.windowMs) ?? 1000),
          timings: probe.timings.map((t) => ({ ...t })),
        };
      }
      case 'Overlay.setShowDebugBorders':
        this._probe().set({ animation: !!p.show });
        return;
      case 'LayerTree.enable': {
        const probe = this._probe();
        client.layerTree = true;
        this._layerKey = '';
        probe.set({ layers: true });
        this._watchFrames();
        this._layersChanged(probe, true);
        return;
      }
      case 'LayerTree.disable':
        client.layerTree = false;
        this._watchFrames();
        return;
      case 'ReactX11.setRenderProbes': {
        const probe = this._probe();
        const next: Partial<ProbeSwitches> = {};
        for (const key of ['paint', 'blit', 'animation', 'shifts'] as const) {
          if (typeof p[key] === 'boolean') next[key] = p[key] as boolean;
        }
        probe.set(next);
        client.renderFrames = probe.on;
        this._watchFrames();
        return { switches: { ...probe.switches } };
      }
      case 'ReactX11.getRenderFrames':
        return { frames: this._probe().frames.map(plainFrame) };
    }
    throw new CdpError(`'${method}' wasn't found`, METHOD_NOT_FOUND);
  }

  // --- the Rendering probe ------------------------------------------------

  private _unwatchFrames: (() => void) | null = null;
  /** The layers last told, as a key, so a frame tells only a change. */
  private _layerKey = '';
  /** A number for each element a layer is for, by element. */
  private readonly _layerIds = new WeakMap<object, number>();
  private _layerNext = 0;

  private _probe(): RenderProbe {
    const probe = this._page.renderProbe?.();
    if (!probe) {
      throw new CdpError('This page has no rendering probe.', METHOD_NOT_FOUND);
    }
    return probe;
  }

  /** Listen to the probe's frames while a client wants them, and switch
   *  the recording off when none does. */
  private _watchFrames(): void {
    const clients = [...this._clients];
    const layers = clients.some((c) => c.layerTree);
    const frames = clients.some((c) => c.renderFrames);
    const probe = this._page.renderProbe?.() ?? null;
    if (probe && !layers && probe.switches.layers) probe.set({ layers: false });
    if (!probe || (!layers && !frames)) {
      this._unwatchFrames?.();
      this._unwatchFrames = null;
      return;
    }
    if (this._unwatchFrames) return;
    this._unwatchFrames = probe.onFrame((frame) =>
      this._renderFrame(probe, frame),
    );
  }

  private _renderFrame(probe: RenderProbe, frame: ProbeFrame): void {
    this._event('renderFrames', 'ReactX11.renderFrame', {
      frame: plainFrame(frame),
    });
    if (![...this._clients].some((c) => c.layerTree)) return;
    this._layersChanged(probe, false);
    const doc = probe.document as { abs?: ProbeRect; scale?: number } | null;
    if (!doc?.abs || frame.damage === undefined) return;
    const scale = doc.scale ?? 1;
    const clips =
      frame.damage === null
        ? [doc.abs]
        : frame.damage.map((d) => d as ProbeRect);
    for (const r of clips) {
      this._event('layerTree', 'LayerTree.layerPainted', {
        layerId: 'document',
        clip: {
          x: Math.round((r.x - doc.abs.x) / scale),
          y: Math.round((r.y - doc.abs.y) / scale),
          width: Math.round(r.width / scale),
          height: Math.round(r.height / scale),
        },
      });
    }
  }

  /** `LayerTree.layerTreeDidChange`, where the layers changed: the
   *  document's, and one for each animation a presenter lifted. */
  private _layersChanged(probe: RenderProbe, always: boolean): void {
    const handle = this._page.handle();
    const doc = probe.document as { abs?: ProbeRect; scale?: number } | null;
    const scale = doc?.scale ?? 1;
    const layers: Record<string, unknown>[] = [
      {
        layerId: 'document',
        offsetX: 0,
        offsetY: 0,
        width: Math.round((doc?.abs?.width ?? 0) / scale),
        height: Math.round((doc?.abs?.height ?? 0) / scale),
        paintCount: 0,
        drawsContent: true,
      },
    ];
    for (const { el, pseudo } of probe.animations().lifted) {
      const rect = handle.elementRect(el as never);
      if (!rect) continue;
      let id = this._layerIds.get(el);
      if (id === undefined) this._layerIds.set(el, (id = ++this._layerNext));
      layers.push({
        layerId: `lifted-${id}${pseudo ? `-${pseudo}` : ''}`,
        parentLayerId: 'document',
        offsetX: Math.round(rect.x),
        offsetY: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        paintCount: 0,
        drawsContent: true,
      });
    }
    const key = JSON.stringify(layers);
    if (!always && key === this._layerKey) return;
    this._layerKey = key;
    this._event('layerTree', 'LayerTree.layerTreeDidChange', { layers });
  }

  /** The origin a permission command names, or the page's. */
  private _originOf(p: Params): string {
    const named = str(p.origin);
    if (named) return new URL(named).origin;
    return new URL(this._page.url()).origin;
  }

  private _decide(p: Params, decision: Decision): void {
    if (!this._page.network.decide(str(p.requestId) ?? '', decision)) {
      throw new CdpError('Invalid InterceptionId.', INVALID_PARAMS);
    }
  }

  /** The window the page is in, and where a CSS pixel of the viewport is
   *  in it. */
  private _placement() {
    const viewport = this._page.viewport();
    const target = viewport && windowOf(viewport);
    if (!viewport || !target) {
      throw new CdpError('The page has no window to draw in yet.');
    }
    // device pixels a CSS pixel is: the window's scale times the tab's zoom
    const ratio = viewport.scale * this._page.zoom();
    return { viewport, target, ratio };
  }

  private _emitAll(
    events: { name: string; event: Record<string, unknown> }[],
  ): void {
    if (this._ignoreInput) return;
    const { target } = this._placement();
    for (const { name, event } of events) target.emit(name, event);
  }

  private _mouse(p: Params): void {
    if (this._ignoreInput) return;
    const { viewport, target, ratio } = this._placement();
    const x = viewport.abs.x + (num(p.x) ?? 0) * ratio;
    const y = viewport.abs.y + (num(p.y) ?? 0) * ratio;
    const button = buttonNumber(str(p.button));
    const mods = modifierMask(num(p.modifiers));
    switch (str(p.type)) {
      case 'mouseMoved':
        target.emit('mousemove', { x, y, buttons: mods | this._held });
        return;
      case 'mousePressed':
        // where the press is, the pointer is first: a hover the page
        // follows comes before its press, as a real pointer's does
        target.emit('mousemove', { x, y, buttons: mods | this._held });
        target.emit('mousedown', {
          x,
          y,
          keycode: button,
          buttons: mods | this._held,
        });
        if (button >= 1 && button <= 5) this._held |= 128 << button;
        return;
      case 'mouseReleased':
        if (button >= 1 && button <= 5) this._held &= ~(128 << button);
        target.emit('mouseup', {
          x,
          y,
          keycode: button,
          buttons: mods | this._held,
        });
        return;
      case 'mouseWheel': {
        // a CSS pixel of scroll is the device's ratio of it, and a notch is
        // `WHEEL_NOTCH_PX` logical pixels of it
        const zoom = this._page.zoom();
        target.emit('wheel', {
          name: 'wheel',
          x,
          y,
          rootx: x,
          rooty: y,
          buttons: mods,
          deltaX: ((num(p.deltaX) ?? 0) * zoom) / WHEEL_NOTCH_PX,
          deltaY: ((num(p.deltaY) ?? 0) * zoom) / WHEEL_NOTCH_PX,
          deltaMode: 'pixel',
          smooth: true,
          source: 'valuator',
        });
        return;
      }
    }
    throw new CdpError(
      `Unknown mouse event type "${String(p.type)}"`,
      INVALID_PARAMS,
    );
  }

  private _key(p: CdpKeyEvent): void {
    const events = nativeKeys(p);
    if (!events) {
      throw new CdpError(
        `Key "${p.key ?? p.code ?? ''}" is not one this browser can press.`,
        INVALID_PARAMS,
      );
    }
    this._focusPage();
    this._emitAll(events);
  }

  /**
   * Chrome hands a key to the page's focused frame whatever has the
   * window's focus, so a key a client presses reaches the document: where
   * the window's focus is not in the page — a tab the client opened and
   * navigated, which nothing has pressed — the box the document is drawn
   * in takes it, as a press on the page gives it, and the key goes to the
   * document's body (WPT's dialog-closedby-start-open, whose Escape went
   * to the window and closed nothing).
   */
  private _focusPage(): void {
    const viewport = this._page.viewport() as
      | (ScrollableNode & {
          focusWithin?: boolean;
          children?: unknown[];
        })
      | null;
    if (!viewport || viewport.focusWithin) return;
    type Walked = {
      kind?: string;
      parent?: { focus?: () => void } | null;
      children?: Walked[];
    };
    const stack = [...((viewport.children ?? []) as Walked[])];
    while (stack.length) {
      const node = stack.shift()!;
      if (node.kind === 'htmlview') {
        node.parent?.focus?.();
        return;
      }
      stack.push(...(node.children ?? []));
    }
  }

  private _layoutMetrics(): Record<string, unknown> {
    const { viewport, ratio } = this._placement();
    const scale = viewport.scale;
    const zoom = this._page.zoom();
    // the pane's own numbers are logical pixels: a CSS pixel is the zoom
    const width = viewport.abs.width / ratio;
    const height = viewport.abs.height / ratio;
    const pageX = viewport.scrollX / zoom;
    const pageY = viewport.scrollY / zoom;
    const content = {
      x: 0,
      y: 0,
      width: Math.max(width, viewport.contentWidth / zoom),
      height: Math.max(height, viewport.contentHeight / zoom),
    };
    const layout = { pageX, pageY, clientWidth: width, clientHeight: height };
    const visual = {
      offsetX: 0,
      offsetY: 0,
      pageX,
      pageY,
      clientWidth: width,
      clientHeight: height,
      scale: 1,
      zoom,
    };
    // the legacy fields are device pixels, as Chrome's are
    const device = (r: Record<string, number>) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          k === 'scale' || k === 'zoom' ? v : v * scale,
        ]),
      );
    return {
      layoutViewport: device(layout),
      visualViewport: device(visual),
      contentSize: device(content),
      cssLayoutViewport: layout,
      cssVisualViewport: visual,
      cssContentSize: content,
    };
  }

  private async _screenshot(p: Params): Promise<Record<string, unknown>> {
    const format = str(p.format) ?? 'png';
    if (format !== 'png') {
      throw new CdpError(`Only png screenshots are taken here, not ${format}.`);
    }
    // what the last change asked for is painted before it is read: a frame
    // and the one after it
    await nextTick(34);
    const { viewport, target, ratio } = this._placement();
    if (!target.ctx) throw new CdpError('This window cannot be read back.');
    const box = viewport.abs;
    let x = box.x;
    let y = box.y;
    let width = box.width;
    let height = box.height;
    const clip = p.clip as
      { x?: number; y?: number; width?: number; height?: number } | undefined;
    if (clip && typeof clip === 'object') {
      // the clip is in the document's CSS pixels: less the scroll, it is
      // the viewport's, and only what the viewport shows is read
      const zoom = this._page.zoom();
      const left = ((clip.x ?? 0) - viewport.scrollX / zoom) * ratio;
      const top = ((clip.y ?? 0) - viewport.scrollY / zoom) * ratio;
      const x0 = Math.max(box.x, box.x + left);
      const y0 = Math.max(box.y, box.y + top);
      const x1 = Math.min(
        box.x + box.width,
        box.x + left + (clip.width ?? 0) * ratio,
      );
      const y1 = Math.min(
        box.y + box.height,
        box.y + top + (clip.height ?? 0) * ratio,
      );
      x = x0;
      y = y0;
      width = Math.max(0, x1 - x0);
      height = Math.max(0, y1 - y0);
    }
    x = Math.round(x);
    y = Math.round(y);
    width = Math.round(width);
    height = Math.round(height);
    if (width <= 0 || height <= 0) {
      throw new CdpError(
        'Unable to capture screenshot: the clip shows nothing.',
      );
    }
    const image = await readPixels(target.ctx, x, y, width, height);
    const png = encodePng(
      image.width,
      image.height,
      new Uint8Array(
        image.data.buffer,
        image.data.byteOffset,
        image.data.length,
      ),
    );
    return { data: Buffer.from(png).toString('base64') };
  }
}
