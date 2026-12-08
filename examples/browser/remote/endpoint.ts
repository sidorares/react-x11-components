// The browser's remote debugging endpoint: what `--remote-debugging-port`
// opens, in the browser's own process, as Chrome's does.
//
// It is the part of the Chrome DevTools Protocol that is about tabs rather
// than pages: the HTTP list a client finds targets in (`/json/version`,
// `/json/list`, `/json/new`, `/json/activate`, `/json/close`), the
// browser's own socket (`/devtools/browser/<id>`) with `Target` on it, and
// a socket a page's (`/devtools/page/<id>`). Everything a page answers is
// its agent's, in the tab's own process (`agent.ts`): the endpoint connects
// to the agent's port, which the page told it, and carries messages both
// ways — for a page's socket, one connection to the agent; for a session a
// client attached to on the browser's socket (`Target.attachToTarget` with
// `flatten`, what Puppeteer and Playwright do), one connection a session,
// its messages tagged with the session's id as they come back.
//
// Only the loopback interface is listened on: whoever reaches the port
// drives the browser, reads what its pages read, and runs what they run.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  CdpError,
  INVALID_PARAMS,
  METHOD_NOT_FOUND,
  PRODUCT,
  PROTOCOL_VERSION,
  num,
  str,
} from './protocol.js';
import type { Command, Params } from './protocol.js';
import { acceptWebSocket, connectWebSocket } from './websocket.js';
import type { WebSocketConnection } from './websocket.js';

/** A tab as the endpoint lists it. */
export interface TabTarget {
  id: string;
  url: string;
  title: string;
  /** Where its agent listens, once its page has started and said so. */
  port: number | null;
}

/** What the endpoint asks of the browser. */
export interface EndpointBrowser {
  /** Open a tab at `url`, shown or behind: its id. */
  openTab(url: string, background: boolean): string;
  closeTab(id: string): void;
  activateTab(id: string): void;
  /** The browser's own `User-Agent`. */
  userAgent(): string;
  /**
   * `Emulation.setDeviceMetricsOverride`: the tab's page drawn at `size`,
   * in CSS pixels, from the page area's corner, whatever the window's size;
   * `null` gives it the page area again. The pane is the browser's, so
   * this is the browser's to do and not the page's.
   */
  setViewport(id: string, size: { width: number; height: number } | null): void;
  /** How many device pixels a CSS pixel of a tab is: the window's scale. */
  scale(): number;
  /** The window's size, in logical pixels, and a new one
   *  (`Browser.setWindowBounds`). */
  windowBounds(): { width: number; height: number };
  setWindowBounds(bounds: { width?: number; height?: number }): void;
  /** `Browser.close`: quit. */
  quit(): void;
}

/** A session a client attached to on the browser's socket. */
interface Session {
  id: string;
  targetId: string;
  client: WebSocketConnection;
  agent: Promise<WebSocketConnection>;
}

/** How long a page's agent is waited for after its tab is asked to start. */
const PORT_WAIT_MS = 20_000;

const targetInfo = (tab: TabTarget, attached: boolean) => ({
  targetId: tab.id,
  type: 'page',
  title: tab.title,
  url: tab.url,
  attached,
  canAccessOpener: false,
  browserContextId: 'default',
});

/**
 * `Emulation.setDeviceMetricsOverride`'s size, or null where it asks for
 * none (a width and a height of 0, as Chrome reads them). What the pane
 * cannot be is said in words: a scale other than the window's, which a
 * pane is drawn at whatever a client asks, and a mobile viewport.
 */
export function deviceMetrics(
  p: Params,
  scale: number,
): { width: number; height: number } | null {
  const width = num(p.width) ?? 0;
  const height = num(p.height) ?? 0;
  if (width < 0 || height < 0 || width > 10_000_000 || height > 10_000_000) {
    throw new CdpError(
      'Width and height values must be positive, not greater than 10000000',
      INVALID_PARAMS,
    );
  }
  const factor = num(p.deviceScaleFactor) ?? 0;
  if (factor !== 0 && Math.abs(factor - scale) > 1e-6) {
    throw new CdpError(
      `A page here is drawn at its window's scale, ${scale}, not ${factor}: pass deviceScaleFactor 0 or ${scale}.`,
    );
  }
  if (p.mobile === true) {
    throw new CdpError('A page here has no mobile viewport.');
  }
  if (width === 0 && height === 0) return null;
  if (width === 0 || height === 0) {
    throw new CdpError(
      'A viewport here is given both its width and its height.',
      INVALID_PARAMS,
    );
  }
  return { width: Math.round(width), height: Math.round(height) };
}

/**
 * The endpoint. `update` is told the tabs as they change, and tells a client
 * that asked to discover targets what came, went and changed.
 */
export class RemoteDebuggingEndpoint {
  readonly browserId = randomUUID();
  private _server: Server | null = null;
  private _port = 0;
  private _tabs = new Map<string, TabTarget>();
  private readonly _clients = new Set<WebSocketConnection>();
  private readonly _discovering = new Set<WebSocketConnection>();
  private readonly _sessions = new Map<string, Session>();
  private readonly _portWaits = new Map<string, Set<(port: number) => void>>();
  /** Who waits for a tab the browser was asked to open to be listed. */
  private readonly _listWaits = new Map<string, Set<() => void>>();

  constructor(private readonly _browser: EndpointBrowser) {}

  /** Listen on `port` — 0 for any — on the loopback interface. */
  listen(port: number): Promise<number> {
    const server = createServer((request, response) =>
      this._http(request, response),
    );
    server.on('upgrade', (request, socket, head) => {
      const path = (request.url ?? '').split('?')[0];
      const page = /^\/devtools\/page\/([^/]+)$/.exec(path);
      if (page) {
        const tab = this._tabs.get(decodeURIComponent(page[1]));
        if (!tab) {
          socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
          return;
        }
        const ws = acceptWebSocket(request, socket, head);
        if (ws) this._pageSocket(ws, tab.id);
        return;
      }
      if (path === `/devtools/browser/${this.browserId}`) {
        const ws = acceptWebSocket(request, socket, head);
        if (ws) this._browserSocket(ws);
        return;
      }
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
    });
    this._server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        this._port = (server.address() as AddressInfo).port;
        resolve(this._port);
      });
    });
  }

  close(): void {
    for (const client of this._clients) client.close();
    this._server?.close();
    this._server = null;
  }

  get webSocketDebuggerUrl(): string {
    return `ws://127.0.0.1:${this._port}/devtools/browser/${this.browserId}`;
  }

  /** The tabs as they are now. */
  update(tabs: readonly TabTarget[]): void {
    const was = this._tabs;
    this._tabs = new Map(tabs.map((tab) => [tab.id, tab]));
    for (const tab of tabs) {
      for (const resolve of this._listWaits.get(tab.id) ?? []) resolve();
      this._listWaits.delete(tab.id);
      const before = was.get(tab.id);
      if (!before) {
        this._discover('Target.targetCreated', tab);
      } else if (before.url !== tab.url || before.title !== tab.title) {
        this._discover('Target.targetInfoChanged', tab);
      }
      if (tab.port !== null) {
        for (const resolve of this._portWaits.get(tab.id) ?? []) {
          resolve(tab.port);
        }
        this._portWaits.delete(tab.id);
      }
    }
    for (const [id] of was) {
      if (this._tabs.has(id)) continue;
      for (const client of this._discovering) {
        client.send(
          JSON.stringify({
            method: 'Target.targetDestroyed',
            params: { targetId: id },
          }),
        );
      }
      for (const session of [...this._sessions.values()]) {
        if (session.targetId === id) this._detach(session, true);
      }
    }
  }

  private _discover(method: string, tab: TabTarget): void {
    const attached = [...this._sessions.values()].some(
      (s) => s.targetId === tab.id,
    );
    const text = JSON.stringify({
      method,
      params: { targetInfo: targetInfo(tab, attached) },
    });
    for (const client of this._discovering) client.send(text);
  }

  /**
   * Once the browser lists a tab it was asked to open: it is opened in a
   * render and listed in the effect after it, and a client that attaches
   * to the target `Target.createTarget` answered has to find it.
   */
  private _listed(id: string): Promise<void> {
    if (this._tabs.has(id)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const waits = this._listWaits.get(id) ?? new Set();
      const timer = setTimeout(() => {
        waits.delete(done);
        reject(new CdpError('The tab did not open in time.'));
      }, PORT_WAIT_MS);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      waits.add(done);
      this._listWaits.set(id, waits);
    });
  }

  /** The port a tab's agent listens on, once its page says. */
  private _agentPort(id: string): Promise<number> {
    const tab = this._tabs.get(id);
    if (!tab)
      return Promise.reject(new CdpError('No target with given id found'));
    if (tab.port !== null) return Promise.resolve(tab.port);
    return new Promise((resolve, reject) => {
      const waits = this._portWaits.get(id) ?? new Set();
      const timer = setTimeout(() => {
        waits.delete(done);
        reject(new CdpError("The tab's page did not start in time."));
      }, PORT_WAIT_MS);
      const done = (port: number) => {
        clearTimeout(timer);
        resolve(port);
      };
      waits.add(done);
      this._portWaits.set(id, waits);
    });
  }

  private async _connectAgent(id: string): Promise<WebSocketConnection> {
    const port = await this._agentPort(id);
    return connectWebSocket(`ws://127.0.0.1:${port}/`);
  }

  // --- HTTP ----------------------------------------------------------------

  private _json(response: ServerResponse, status: number, body: unknown) {
    const text = JSON.stringify(body, null, 2);
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=UTF-8',
      'Content-Length': Buffer.byteLength(text),
    });
    response.end(text);
  }

  private _describe(tab: TabTarget) {
    const ws = `127.0.0.1:${this._port}/devtools/page/${encodeURIComponent(tab.id)}`;
    return {
      description: '',
      id: tab.id,
      title: tab.title,
      type: 'page',
      url: tab.url,
      webSocketDebuggerUrl: `ws://${ws}`,
      devtoolsFrontendUrl: `/devtools/inspector.html?ws=${ws}`,
    };
  }

  private _http(request: IncomingMessage, response: ServerResponse): void {
    // A page a client's browser shows could ask this port for a tab with a
    // script of its own; Chrome refuses a `Host` that is not an address or
    // `localhost`, and so does this, which keeps DNS rebinding off it.
    const host = String(request.headers.host ?? '').replace(/:\d+$/, '');
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(host)) {
      response
        .writeHead(403)
        .end('Host header is specified and is not an IP address or localhost.');
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname.replace(/\/$/, '');
    if (path === '/json/version') {
      return this._json(response, 200, {
        Browser: PRODUCT,
        'Protocol-Version': PROTOCOL_VERSION,
        'User-Agent': this._browser.userAgent(),
        'V8-Version': process.versions.v8,
        'WebKit-Version': '',
        webSocketDebuggerUrl: this.webSocketDebuggerUrl,
      });
    }
    if (path === '/json' || path === '/json/list') {
      return this._json(
        response,
        200,
        [...this._tabs.values()].map((tab) => this._describe(tab)),
      );
    }
    if (path === '/json/protocol') {
      return this._json(response, 200, {
        version: { major: '1', minor: '3' },
        domains: [],
      });
    }
    if (path === '/json/new') {
      // Chrome takes only a PUT here, so a page cannot open tabs by a GET
      if (request.method !== 'PUT') {
        return this._json(response, 405, { error: 'Use PUT to open a tab.' });
      }
      const at = decodeURIComponent(url.search.slice(1)) || 'about:blank';
      const id = this._browser.openTab(at, false);
      const tab = this._tabs.get(id) ?? { id, url: at, title: '', port: null };
      return this._json(response, 200, this._describe(tab));
    }
    const act = /^\/json\/(activate|close)\/(.+)$/.exec(path);
    if (act) {
      const id = decodeURIComponent(act[2]);
      if (!this._tabs.has(id)) {
        response.writeHead(404).end(`No such target id: ${id}`);
        return;
      }
      if (act[1] === 'activate') this._browser.activateTab(id);
      else this._browser.closeTab(id);
      response
        .writeHead(200)
        .end(act[1] === 'activate' ? 'Target activated' : 'Target is closing');
      return;
    }
    response.writeHead(404).end();
  }

  // --- sockets ---------------------------------------------------------------

  /** A page's own socket: one connection to its agent, carried whole. */
  private _pageSocket(client: WebSocketConnection, id: string): void {
    this._clients.add(client);
    const queued: string[] = [];
    let agent: WebSocketConnection | null = null;
    client.onMessage((text) => {
      if (this._browserSide(text, id, (reply) => client.send(reply))) return;
      if (agent) agent.send(text);
      else queued.push(text);
    });
    client.onClose(() => {
      this._clients.delete(client);
      agent?.close();
    });
    this._connectAgent(id).then(
      (connected) => {
        if (client.closed) {
          connected.close();
          return;
        }
        agent = connected;
        connected.onMessage((text) => client.send(text));
        connected.onClose(() => client.close());
        for (const text of queued.splice(0)) connected.send(text);
      },
      () => client.close(),
    );
  }

  /**
   * A page's command that is the browser's to do: `Page.close`, which
   * closes the tab and its agent with it, and the device metrics, which
   * size the tab's pane. True where `text` was one, answered.
   */
  private _browserSide(
    text: string,
    targetId: string,
    reply: (text: string) => void,
  ): boolean {
    if (!/"(?:Page\.close|Emulation\.\w+DeviceMetricsOverride)"/.test(text)) {
      return false;
    }
    let command: Command;
    try {
      command = JSON.parse(text) as Command;
    } catch {
      return false;
    }
    const answer = (body: Record<string, unknown>) =>
      reply(
        JSON.stringify({
          id: command.id,
          ...body,
          ...(command.sessionId && { sessionId: command.sessionId }),
        }),
      );
    switch (command.method) {
      case 'Page.close':
        answer({ result: {} });
        this._browser.closeTab(targetId);
        return true;
      case 'Emulation.clearDeviceMetricsOverride':
        this._browser.setViewport(targetId, null);
        answer({ result: {} });
        return true;
      case 'Emulation.setDeviceMetricsOverride':
        try {
          this._browser.setViewport(
            targetId,
            deviceMetrics(command.params ?? {}, this._browser.scale()),
          );
          answer({ result: {} });
        } catch (error) {
          answer({
            error: {
              code: error instanceof CdpError ? error.code : -32000,
              message: String((error as Error).message ?? error),
            },
          });
        }
        return true;
    }
    return false;
  }

  /** The browser's socket: `Browser` and `Target`, and the sessions it
   *  carries to the pages. */
  private _browserSocket(client: WebSocketConnection): void {
    this._clients.add(client);
    client.onClose(() => {
      this._clients.delete(client);
      this._discovering.delete(client);
      for (const session of [...this._sessions.values()]) {
        if (session.client === client) this._detach(session, false);
      }
    });
    client.onMessage((text) => {
      let command: Command;
      try {
        command = JSON.parse(text) as Command;
      } catch {
        return;
      }
      if (command.sessionId) {
        const session = this._sessions.get(command.sessionId);
        if (!session || session.client !== client) {
          client.send(
            JSON.stringify({
              id: command.id,
              sessionId: command.sessionId,
              error: {
                code: -32001,
                message: 'Session with given id not found.',
              },
            }),
          );
          return;
        }
        if (this._browserSide(text, session.targetId, (r) => client.send(r))) {
          return;
        }
        const { sessionId: _, ...forward } = command;
        void session.agent.then(
          (agent) => agent.send(JSON.stringify(forward)),
          () => {},
        );
        return;
      }
      void this._browserCommand(client, command);
    });
  }

  private async _browserCommand(
    client: WebSocketConnection,
    command: Command,
  ): Promise<void> {
    try {
      const result = await this._target(client, command.method, {
        ...(command.params ?? {}),
      });
      client.send(JSON.stringify({ id: command.id, result: result ?? {} }));
    } catch (error) {
      const known = error instanceof CdpError;
      client.send(
        JSON.stringify({
          id: command.id,
          error: {
            code: known ? error.code : -32000,
            message: known ? error.message : String(error),
          },
        }),
      );
    }
  }

  private _attach(client: WebSocketConnection, targetId: string): string {
    const tab = this._tabs.get(targetId);
    if (!tab)
      throw new CdpError('No target with given id found', INVALID_PARAMS);
    const id = randomUUID().replace(/-/g, '').toUpperCase();
    const agent = this._connectAgent(targetId);
    const session: Session = { id, targetId, client, agent };
    this._sessions.set(id, session);
    agent.then(
      (connected) => {
        if (!this._sessions.has(id)) {
          connected.close();
          return;
        }
        connected.onMessage((text) => {
          // the agent's reply or event, as the session's
          const message = JSON.parse(text) as Record<string, unknown>;
          client.send(JSON.stringify({ ...message, sessionId: id }));
        });
        connected.onClose(() => this._detach(session, true));
      },
      () => this._detach(session, true),
    );
    client.send(
      JSON.stringify({
        method: 'Target.attachedToTarget',
        params: {
          sessionId: id,
          targetInfo: targetInfo(tab, true),
          waitingForDebugger: false,
        },
      }),
    );
    return id;
  }

  /** The window's bounds, as `Browser.getWindowBounds` says them: where
   *  it is is the window manager's, and not said. */
  private _bounds() {
    return { ...this._browser.windowBounds(), windowState: 'normal' };
  }

  private _detach(session: Session, tell: boolean): void {
    if (!this._sessions.delete(session.id)) return;
    void session.agent.then(
      (agent) => agent.close(),
      () => {},
    );
    if (tell && !session.client.closed) {
      session.client.send(
        JSON.stringify({
          method: 'Target.detachedFromTarget',
          params: { sessionId: session.id, targetId: session.targetId },
        }),
      );
    }
  }

  private async _target(
    client: WebSocketConnection,
    method: string,
    p: Params,
  ): Promise<Record<string, unknown> | void> {
    switch (method) {
      case 'Browser.getVersion':
        return {
          protocolVersion: PROTOCOL_VERSION,
          product: PRODUCT,
          revision: '0',
          userAgent: this._browser.userAgent(),
          jsVersion: process.versions.v8,
        };
      case 'Browser.close':
        setTimeout(() => this._browser.quit(), 0);
        return;
      case 'Browser.getWindowForTarget':
        return { windowId: 1, bounds: this._bounds() };
      case 'Browser.getWindowBounds':
        return { bounds: this._bounds() };
      case 'Browser.setWindowBounds': {
        const bounds = (p.bounds ?? {}) as Params;
        const state = str(bounds.windowState);
        if (state && state !== 'normal') {
          throw new CdpError(`A window here is not put in the ${state} state.`);
        }
        const width = num(bounds.width);
        const height = num(bounds.height);
        if (
          (width !== undefined && !(width > 0)) ||
          (height !== undefined && !(height > 0))
        ) {
          throw new CdpError('A window is at least a pixel', INVALID_PARAMS);
        }
        this._browser.setWindowBounds({ width, height });
        return;
      }
      case 'Browser.setDownloadBehavior':
      case 'Target.setAutoAttach':
      case 'Target.setRemoteLocations':
        return;
      case 'Target.setDiscoverTargets':
        if (p.discover === true) {
          this._discovering.add(client);
          for (const tab of this._tabs.values()) {
            const attached = [...this._sessions.values()].some(
              (s) => s.targetId === tab.id,
            );
            client.send(
              JSON.stringify({
                method: 'Target.targetCreated',
                params: { targetInfo: targetInfo(tab, attached) },
              }),
            );
          }
        } else this._discovering.delete(client);
        return;
      case 'Target.getTargets':
        return {
          targetInfos: [...this._tabs.values()].map((tab) =>
            targetInfo(
              tab,
              [...this._sessions.values()].some((s) => s.targetId === tab.id),
            ),
          ),
        };
      case 'Target.getTargetInfo': {
        const id = str(p.targetId);
        const tab = id ? this._tabs.get(id) : undefined;
        if (!tab) {
          return {
            targetInfo: {
              targetId: this.browserId,
              type: 'browser',
              title: '',
              url: '',
              attached: true,
              canAccessOpener: false,
            },
          };
        }
        return { targetInfo: targetInfo(tab, true) };
      }
      case 'Target.createTarget': {
        const url = str(p.url) || 'about:blank';
        const targetId = this._browser.openTab(url, p.background === true);
        await this._listed(targetId);
        return { targetId };
      }
      case 'Target.closeTarget': {
        const id = str(p.targetId) ?? '';
        if (!this._tabs.has(id)) {
          throw new CdpError('No target with given id found', INVALID_PARAMS);
        }
        this._browser.closeTab(id);
        return { success: true };
      }
      case 'Target.activateTarget': {
        const id = str(p.targetId) ?? '';
        if (!this._tabs.has(id)) {
          throw new CdpError('No target with given id found', INVALID_PARAMS);
        }
        this._browser.activateTab(id);
        return;
      }
      case 'Target.attachToTarget': {
        if (p.flatten !== true) {
          throw new CdpError(
            'Only flat sessions are supported: attach with flatten: true.',
          );
        }
        return { sessionId: this._attach(client, str(p.targetId) ?? '') };
      }
      case 'Target.detachFromTarget': {
        const session = this._sessions.get(str(p.sessionId) ?? '');
        if (!session) {
          throw new CdpError('No session with given id', INVALID_PARAMS);
        }
        this._detach(session, true);
        return;
      }
      case 'Target.getBrowserContexts':
        return { browserContextIds: [] };
    }
    throw new CdpError(`'${method}' wasn't found`, METHOD_NOT_FOUND);
  }
}
