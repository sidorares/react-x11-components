// web-platform-tests through the example browser, driven over the Chrome
// DevTools Protocol: the same tests `testharness.tsx` runs, shown in a real
// browser window on whichever backend it runs on — native macOS by default
// on a Mac — where `testharness.tsx` shows them on the in-process X server.
//
//   node --import tsx scripts/conformance/cdp.ts <wpt> <out.jsonl> [test...]
//     [--list=<file>] [--backend=cocoa|x11|wayland|windows]
//
// <wpt> is the checkout `./wpt serve` runs from, which must be serving
// (`WPT_HTTP_PORT`, `WPT_HTTPS_PORT`, `WPT_H2_PORT` say where, as for
// `interop.ts`); the tests are wpt.fyi's paths, one a line in <list> or on
// the command line. One JSON line a test on <out.jsonl>, in the shape
// `testharness.tsx` writes, so the two runs compare test by test. One test
// at a time, in one browser window.
//
// What the protocol carries (`examples/browser/remote/`, and
// docs/browser-remote-debugging.md):
//
// - **The page is 800×600 CSS pixels**, WPT's viewport, through
//   `Emulation.setDeviceMetricsOverride`, in a window made large enough for
//   it with `Browser.setWindowBounds`. It is drawn at the window's scale: a
//   Retina display's screenshots are twice as many pixels each way, and a
//   reftest's `totalPixels` is counted in CSS pixels for it.
// - **Each test is a tab of its own**, so a process of its own, as each is
//   a process of its own in `testharness.tsx`; a reftest's references are
//   loaded in the test's tab after it.
// - **testharness.js tests report through the `testharnessreport.js` the
//   runner answers** (`Fetch.fulfillRequest`), the one `testharness.tsx`
//   answers, which writes every result to the console
//   (`Runtime.consoleAPICalled`).
// - **test_driver goes through the vendor script the runner answers**,
//   `testharness.tsx`'s too: each command is a POST the runner holds
//   (`Fetch.requestPaused`), does, and answers. Actions are
//   `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent`, which the
//   browser emits on the window as its backend would; `set_permission` is
//   `Browser.setPermission` on the tab's session; a minimized window is the
//   test's tab behind the browser's first one, and restored, in front again.
//   The accessibility tree the protocol has nothing for here, and is
//   answered as unsupported.
// - **Media devices are fake** (`--use-fake-device-for-media-stream` and
//   `--use-fake-ui-for-media-stream`, as wptrunner starts Chrome): a camera
//   drawing a test pattern, a microphone and a screen, their prompts
//   answered yes, where on a Mac the machine's camera would be asked.
// - **The HTTP cache is off** (`Network.setCacheDisabled`): the profile's
//   cache is every tab's, and an earlier test's `testharnessreport.js`
//   would be answered from it, never reaching the runner.
// - **Reftests wait as wptrunner's do** (`test-wait.js`): the load, the
//   fonts, two frames, `TestRendered`, then the `reftest-wait` class gone;
//   then two screenshots in a row that agree.
//
// What it does not do yet: run tests side by side (a screenshot reads the
// window, so it would be a browser each), and the timeout multiplier's slack
// for a busy machine.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

import './wpt-hosts.js';
import { fuzzyOf } from './fuzzy.js';
import {
  DRIVER,
  MARK,
  REPORTER,
  SHIFTED,
  TIMEOUT_MULTIPLIER,
  referenceUrl,
  referencesOf,
  urlFor,
} from './wpt-page.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const WIDTH = 800;
const HEIGHT = 600;

// --- arguments ---------------------------------------------------------------

const flags = new Map<string, string>();
const positional: string[] = [];
for (const arg of process.argv.slice(2)) {
  const flag = /^--([\w-]+)(?:=(.*))?$/.exec(arg);
  if (flag) flags.set(flag[1], flag[2] ?? '');
  else positional.push(arg);
}
const [wpt, outFile, ...named] = positional;
if (!wpt || !outFile) {
  console.error(
    'usage: cdp.ts <wpt> <out.jsonl> [test...] [--list=<file>] [--backend=<name>]',
  );
  process.exit(2);
}
const tests = [
  ...named,
  ...(flags.has('list')
    ? readFileSync(flags.get('list')!, 'utf8').split('\n').filter(Boolean)
    : []),
];
const backend =
  flags.get('backend') ??
  process.env.REACT_X11_BACKEND ??
  (process.platform === 'darwin' ? 'cocoa' : undefined);

// --- a protocol client -------------------------------------------------------

interface Message {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
  sessionId?: string;
}

/** One WebSocket to the browser, its sessions flat on it. */
class Cdp {
  private _next = 0;
  private readonly _waiting = new Map<
    number,
    {
      resolve: (r: Record<string, unknown>) => void;
      reject: (e: Error) => void;
    }
  >();
  private readonly _listeners = new Set<(m: Message) => void>();
  /** Whether the browser's socket has gone. */
  closed = false;

  private constructor(private readonly _socket: WebSocket) {
    _socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as Message;
      if (message.id !== undefined) {
        const wait = this._waiting.get(message.id);
        this._waiting.delete(message.id);
        if (message.error) {
          wait?.reject(new Error(message.error.message));
        } else wait?.resolve(message.result ?? {});
        return;
      }
      for (const listener of [...this._listeners]) listener(message);
    });
    _socket.addEventListener('close', () => {
      this.closed = true;
      for (const wait of this._waiting.values()) {
        wait.reject(new Error('the browser went away'));
      }
      this._waiting.clear();
    });
  }

  static connect(url: string): Promise<Cdp> {
    return new Promise((ok, fail) => {
      const socket = new WebSocket(url);
      socket.addEventListener('open', () => ok(new Cdp(socket)), {
        once: true,
      });
      socket.addEventListener(
        'error',
        () => fail(new Error(`no socket at ${url}`)),
        {
          once: true,
        },
      );
    });
  }

  send(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<Record<string, unknown>> {
    const id = ++this._next;
    this._socket.send(
      JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }),
    );
    return new Promise((resolve, reject) =>
      this._waiting.set(id, { resolve, reject }),
    );
  }

  /** Hear every event; the returned function stops hearing. */
  listen(listener: (m: Message) => void): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  close(): void {
    this._socket.close();
  }
}

// --- the browser -------------------------------------------------------------

/** WPT's hosts on the loopback, as `wpt-hosts.ts` has them in this process:
 *  `web-platform.test`, `not-web-platform.test` and their subdomains, but
 *  for the `nonexistent` ones, which resolve nowhere. */
const HOST_RULES = [
  'MAP *nonexistent.*web-platform.test ~NOTFOUND',
  'MAP *web-platform.test 127.0.0.1',
].join(', ');

/** Start the example browser with a port, and connect to its socket. */
async function startBrowser(): Promise<{ cdp: Cdp; child: ChildProcess }> {
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      '--experimental-vm-modules',
      '--disable-warning=ExperimentalWarning',
      join(ROOT, 'examples/browser/browser.tsx'),
      '--remote-debugging-port=0',
      `--host-resolver-rules=${HOST_RULES}`,
      // as wptrunner runs a browser: a test opens windows from its scripts,
      // and its cameras and microphones are fake, their prompts answered
      '--disable-popup-blocking',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      'about:blank',
    ],
    {
      cwd: ROOT,
      stdio: ['ignore', 'inherit', 'pipe'],
      env: {
        ...process.env,
        ...(backend && { REACT_X11_BACKEND: backend }),
        BROWSER_PROFILE: 'temp',
        BROWSER_RESTORE: '0',
        BROWSER_SCRIPTS: '1',
        // A tab's process ends itself past its caps, which are a browser's
        // for the web; a test is the machine's own, and a few of WPT's make
        // a worker each, every one with an engine of its own:
        // webrtc/transfer-datachannel.html is past 2 GB resident. What the
        // environment says wins.
        BROWSER_PANE_RSS_MB: process.env.BROWSER_PANE_RSS_MB || '8192',
        BROWSER_PANE_HEAP_MB: process.env.BROWSER_PANE_HEAP_MB || '4096',
        BROWSER_PANE_WASM_MB: process.env.BROWSER_PANE_WASM_MB || '4096',
        NODE_EXTRA_CA_CERTS: join(wpt, 'tools/certs/cacert.pem'),
      },
    },
  );
  const url = await new Promise<string>((ok, fail) => {
    let seen = '';
    const timer = setTimeout(
      () => fail(new Error(`the browser did not start:\n${seen}`)),
      60_000,
    );
    child.stderr!.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      if (process.env.WPT_CDP_DEBUG) process.stderr.write(text);
      seen += text;
      const at = /DevTools listening on (ws:\/\/\S+)/.exec(seen);
      if (at) {
        clearTimeout(timer);
        ok(at[1]);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`the browser exited (${code}):\n${seen}`));
    });
  });
  // what the browser says after it started is the page's to say
  child.stderr!.on('data', (chunk: Buffer) => {
    if (process.env.WPT_CDP_DEBUG) process.stderr.write(chunk);
  });
  return { cdp: await Cdp.connect(url), child };
}

// --- one tab -----------------------------------------------------------------

interface Subtest {
  name: string;
  status: string;
  message?: string | null;
}

interface Outcome {
  test: string;
  kind: 'testharness' | 'reftest' | 'crashtest';
  status: string;
  message?: string | null;
  subtests?: Subtest[];
  diff?: number;
  ms: number;
}

const HARNESS = ['OK', 'ERROR', 'TIMEOUT', 'PRECONDITION_FAILED'];
const SUBTEST = ['PASS', 'FAIL', 'TIMEOUT', 'NOTRUN', 'PRECONDITION_FAILED'];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The browser's first tab, which the run keeps behind the test's. */
let BEHIND: string | undefined;

/** A tab the runner made, attached, with the runner's answers in it. */
class Tab {
  readonly results = new Map<string, Subtest>();
  done: { status: string; message: string | null; tests: Subtest[] } | null =
    null;
  private _onDone: (() => void) | null = null;
  private _loaded: (() => void) | null = null;
  private readonly _stop: () => void;
  /** Where the pointer is, in CSS pixels, and the modifiers held. */
  private _x = 0;
  private _y = 0;
  private _modifiers = 0;
  private _buttons = new Set<string>();
  private _actions: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly _cdp: Cdp,
    readonly targetId: string,
    readonly sessionId: string,
  ) {
    this._stop = _cdp.listen((m) => {
      if (m.sessionId !== sessionId) return;
      this._event(m);
    });
  }

  static async open(cdp: Cdp): Promise<Tab> {
    const { targetId } = (await cdp.send('Target.createTarget', {
      url: 'about:blank',
    })) as { targetId: string };
    const { sessionId } = (await cdp.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    })) as { sessionId: string };
    const tab = new Tab(cdp, targetId, sessionId);
    await tab.send('Page.enable');
    await tab.send('Runtime.enable');
    await tab.send('Network.setCacheDisabled', { cacheDisabled: true });
    await tab.send('Fetch.enable', {
      patterns: [
        { urlPattern: '*/resources/testharnessreport.js*' },
        { urlPattern: '*/resources/testdriver-vendor.js*' },
        { urlPattern: '*/__testdriver__/*' },
      ],
    });
    await tab.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 0,
      mobile: false,
    });
    return tab;
  }

  send(method: string, params: Record<string, unknown> = {}) {
    return this._cdp.send(method, params, this.sessionId);
  }

  async close(): Promise<void> {
    this._stop();
    await this._cdp
      .send('Target.closeTarget', { targetId: this.targetId })
      .catch(() => {});
  }

  /** Go to `url`, and resolve once its document has loaded, or after
   *  `ms`: false where it never did. */
  async navigate(url: string, ms: number): Promise<boolean> {
    let loaded!: () => void;
    const load = new Promise<void>((r) => (loaded = r));
    this._loaded = loaded;
    await this.send('Page.navigate', { url });
    const timer = wait(ms).then(() => false);
    return Promise.race([load.then(() => true), timer]);
  }

  /** The harness's completion, or null after `ms`. */
  harnessDone(ms: number): Promise<Tab['done']> {
    if (this.done) return Promise.resolve(this.done);
    return new Promise((ok) => {
      const timer = setTimeout(() => ok(null), ms);
      this._onDone = () => {
        clearTimeout(timer);
        ok(this.done);
      };
    });
  }

  /** Evaluate `expression` in the page, awaited, by value. */
  async evaluate(expression: string): Promise<unknown> {
    const reply = (await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as {
      result?: { value?: unknown };
      exceptionDetails?: {
        text?: string;
        exception?: { description?: string };
      };
    };
    if (reply.exceptionDetails) {
      throw new Error(
        reply.exceptionDetails.exception?.description ??
          reply.exceptionDetails.text ??
          'exception',
      );
    }
    return reply.result?.value;
  }

  /** The viewport's pixels, RGBA, at the window's scale. */
  async screenshot(): Promise<{
    data: Uint8Array;
    width: number;
    height: number;
  }> {
    const { data } = (await this.send('Page.captureScreenshot', {
      format: 'png',
    })) as { data: string };
    const png = PNG.sync.read(Buffer.from(data, 'base64'));
    return { data: png.data, width: png.width, height: png.height };
  }

  private _event(m: Message): void {
    const p = m.params ?? {};
    switch (m.method) {
      case 'Page.loadEventFired':
        this._loaded?.();
        this._loaded = null;
        return;
      case 'Runtime.consoleAPICalled': {
        const text = (p.args as { value?: unknown }[] | undefined)?.[0]?.value;
        if (typeof text !== 'string' || !text.startsWith(MARK)) return;
        const report = JSON.parse(text.slice(MARK.length)) as {
          kind: string;
          test?: { name: string; status: number; message: string | null };
          status?: number;
          message?: string | null;
          tests?: { name: string; status: number; message: string | null }[];
        };
        const named = (t: {
          name: string;
          status: number;
          message: string | null;
        }) => ({
          name: t.name,
          status: SUBTEST[t.status] ?? String(t.status),
          message: t.message,
        });
        if (report.kind === 'result' && report.test) {
          this.results.set(report.test.name, named(report.test));
        } else if (report.kind === 'done') {
          this.done = {
            status: HARNESS[report.status ?? 1] ?? String(report.status),
            message: report.message ?? null,
            tests: (report.tests ?? []).map(named),
          };
          this._onDone?.();
        }
        return;
      }
      case 'Fetch.requestPaused':
        void this._paused(p);
        return;
    }
  }

  /** A request the runner holds: what it answers in WPT's place. */
  private async _paused(p: Record<string, unknown>): Promise<void> {
    const requestId = p.requestId as string;
    const request = p.request as { url: string; postData?: string };
    const path = new URL(request.url).pathname;
    const fulfil = (body: string, type: string) =>
      this.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'Content-Type', value: type },
          { name: 'Cache-Control', value: 'no-store' },
        ],
        body: Buffer.from(body).toString('base64'),
      }).catch(() => {});
    if (path === '/resources/testharnessreport.js') {
      return void fulfil(REPORTER, 'text/javascript');
    }
    if (path === '/resources/testdriver-vendor.js') {
      return void fulfil(DRIVER, 'text/javascript');
    }
    if (path.startsWith('/__testdriver__/')) {
      const what = path.slice('/__testdriver__/'.length);
      let answer: string;
      try {
        answer = await this._driver(
          what,
          request.postData ?? '{}',
          new URL(request.url).origin,
        );
      } catch (error) {
        answer = JSON.stringify({ error: String((error as Error).message) });
      }
      return void fulfil(answer, 'application/json');
    }
    await this.send('Fetch.continueRequest', { requestId }).catch(() => {});
  }

  // --- test_driver -----------------------------------------------------------

  private async _driver(
    what: string,
    body: string,
    origin: string,
  ): Promise<string> {
    if (what === 'permission') {
      // the page's process keeps a permission, for the document's origin
      const { name, state } = JSON.parse(body) as {
        name?: string;
        state?: string;
      };
      await this.send('Browser.setPermission', {
        permission: { name },
        setting: state,
        origin,
      });
      return '{}';
    }
    if (what === 'minimize' || what === 'restore') {
      // a window out of sight is a tab behind another: the browser's first,
      // which the run keeps, in front of the test's, and the test's back
      await this._cdp.send('Target.activateTarget', {
        targetId: what === 'minimize' ? BEHIND : this.targetId,
      });
      // and answered once the page says so, as WebDriver's minimize is: the
      // browser tells the tab's process a render later
      const hidden = what === 'minimize';
      for (let i = 0; i < 100; i++) {
        if ((await this.evaluate('document.hidden')) === hidden) break;
        await wait(10);
      }
      return '{}';
    }
    if (what !== 'actions') {
      // what test_driver says where its vendor script has none
      throw new Error(`${what} is not implemented by testdriver-vendor.js`);
    }
    const { actions } = JSON.parse(body) as {
      actions: Array<{ type: string; actions: Array<Record<string, unknown>> }>;
    };
    // one sequence at a time, as WebDriver takes them
    const turn = this._actions.then(() => this._perform(actions));
    this._actions = turn.catch(() => {});
    await turn;
    return '{}';
  }

  private async _perform(
    sources: Array<{ type: string; actions: Array<Record<string, unknown>> }>,
  ): Promise<void> {
    const ticks = Math.max(0, ...sources.map((s) => s.actions.length));
    for (let tick = 0; tick < ticks; tick++) {
      // as long as its longest pause, from its start
      const started = Date.now();
      let lasts = 16;
      for (const source of sources) {
        const a = source.actions[tick];
        if (!a) continue;
        if (a.type === 'pause') {
          lasts = Math.max(lasts, Math.min(Number(a.duration ?? 0), 2000));
        } else await this._act(a);
      }
      await wait(Math.max(16, started + lasts - Date.now()));
    }
  }

  private async _act(a: Record<string, unknown>): Promise<void> {
    const type = a.type as string;
    const mouse = (params: Record<string, unknown>) =>
      this.send('Input.dispatchMouseEvent', {
        x: this._x,
        y: this._y,
        modifiers: this._modifiers,
        ...params,
      });
    if (type === 'pointerMove' || type === 'scroll') {
      const x = Number(a.x ?? 0);
      const y = Number(a.y ?? 0);
      const fromX = this._x;
      const fromY = this._y;
      const toX = a.origin === 'pointer' ? fromX + x : x;
      const toY = a.origin === 'pointer' ? fromY + y : y;
      // a move over a time is a move at each frame of it, as WebDriver's
      // "perform a pointer move" interpolates it
      const steps =
        type === 'pointerMove' ? Math.floor(Number(a.duration ?? 0) / 16) : 0;
      const held = [...this._buttons][0] ?? 'none';
      for (let i = 1; i < steps; i++) {
        this._x = fromX + ((toX - fromX) * i) / steps;
        this._y = fromY + ((toY - fromY) * i) / steps;
        await mouse({ type: 'mouseMoved', button: held });
        await wait(16);
      }
      this._x = toX;
      this._y = toY;
      await mouse({ type: 'mouseMoved', button: held });
      if (type === 'scroll') {
        await mouse({
          type: 'mouseWheel',
          deltaX: Number(a.deltaX ?? 0),
          deltaY: Number(a.deltaY ?? 0),
        });
      }
    } else if (type === 'pointerDown' || type === 'pointerUp') {
      const button =
        ['left', 'middle', 'right', 'back', 'forward'][Number(a.button ?? 0)] ??
        'left';
      if (type === 'pointerDown') this._buttons.add(button);
      else this._buttons.delete(button);
      await mouse({
        type: type === 'pointerDown' ? 'mousePressed' : 'mouseReleased',
        button,
        clickCount: 1,
      });
    } else if (type === 'keyDown' || type === 'keyUp') {
      const value = String(a.value);
      const named = KEY_NAMES[value];
      const modifier = named ? MODIFIERS[named] : 0;
      if (modifier) {
        if (type === 'keyDown') this._modifiers |= modifier;
        else this._modifiers &= ~modifier;
      }
      // a character on a key's shifted level is pressed with Shift, as
      // WebDriver's virtual keyboard does it
      const shifted =
        !named &&
        (SHIFTED[value] !== undefined || /^[A-Z]$/.test(value)) &&
        !(this._modifiers & 8);
      const mods = this._modifiers | (shifted ? 8 : 0);
      const typing =
        !named && type === 'keyDown' && !(this._modifiers & (2 | 4));
      await this.send('Input.dispatchKeyEvent', {
        type:
          type === 'keyDown' ? (typing ? 'keyDown' : 'rawKeyDown') : 'keyUp',
        key: named ?? value,
        modifiers: mods,
        ...(typing && { text: value }),
        ...(named === 'Enter' && type === 'keyDown' && { text: '\r' }),
      });
    }
  }
}

/** WebDriver's key values, by the names CDP's `key` takes. */
const KEY_NAMES: Record<string, string> = {
  '': 'Backspace',
  '': 'Tab',
  '': 'Enter',
  '': 'Enter',
  '': 'Shift',
  '': 'Control',
  '': 'Alt',
  '': 'Escape',
  '': ' ',
  '': 'PageUp',
  '': 'PageDown',
  '': 'End',
  '': 'Home',
  '': 'ArrowLeft',
  '': 'ArrowUp',
  '': 'ArrowRight',
  '': 'ArrowDown',
  '': 'Delete',
  '': 'Meta',
  '': 'Shift',
  '': 'Control',
  '': 'Alt',
  '': 'Meta',
};
/** CDP's modifier bits (Alt 1, Ctrl 2, Meta 4, Shift 8). */
const MODIFIERS: Record<string, number> = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: 8,
};

// --- the three kinds -----------------------------------------------------------

/** What `test-wait.js` does once a document has loaded, then two
 *  screenshots: the fonts, two frames, `TestRendered`, and the
 *  `reftest-wait` class gone. */
const RENDERED = `(async () => {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const root = document.documentElement;
  const waiting = () => /\\b(?:ref)?test-wait\\b/.test((root && root.getAttribute('class')) || '');
  if (document.fonts) await document.fonts.ready;
  await frame();
  await frame();
  if (waiting()) {
    root.dispatchEvent(new Event('TestRendered', { bubbles: true }));
    const until = Date.now() + 10000;
    while (waiting() && Date.now() < until) await new Promise((r) => setTimeout(r, 16));
    if (document.fonts) await document.fonts.ready;
    await frame();
    await frame();
  }
  return !waiting();
})()`;

/** Show `url` in `tab` and read it back once it has rendered, at the
 *  window's scale: two screenshots in a row that agree, since the page's
 *  frame and the window's paint are not one moment. */
async function render(
  tab: Tab,
  url: string,
): Promise<{ data: Uint8Array; width: number; height: number } | string> {
  if (!(await tab.navigate(url, 15000))) return 'TIMEOUT';
  try {
    await tab.evaluate(RENDERED);
  } catch {
    // a document with no realm: its scripts do not run, and it has rendered
  }
  let last = await tab.screenshot();
  for (let i = 0; i < 10; i++) {
    await wait(50);
    const next = await tab.screenshot();
    if (Buffer.compare(Buffer.from(next.data), Buffer.from(last.data)) === 0) {
      return next;
    }
    last = next;
  }
  return last;
}

/** `WPT_SHOTS=<dir>`: a reftest that failed, its screenshot and its
 *  reference's side by side, as a PNG, as `testharness.tsx` writes them. */
function shots(
  test: string,
  shot: { data: Uint8Array; width: number; height: number },
  ref: Uint8Array,
): void {
  const png = new PNG({ width: shot.width * 2, height: shot.height });
  for (let y = 0; y < shot.height; y++) {
    const row = y * shot.width * 4;
    png.data.set(shot.data.subarray(row, row + shot.width * 4), row * 2);
    png.data.set(
      ref.subarray(row, row + shot.width * 4),
      row * 2 + shot.width * 4,
    );
  }
  mkdirSync(process.env.WPT_SHOTS!, { recursive: true });
  writeFileSync(
    join(process.env.WPT_SHOTS!, test.replace(/[^\w.-]+/g, '_') + '.png'),
    PNG.sync.write(png),
  );
}

async function runReftest(
  cdp: Cdp,
  test: string,
  source: string,
): Promise<Outcome> {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  const url = urlFor(test);
  const tab = await Tab.open(cdp);
  try {
    const shot = await render(tab, url);
    if (typeof shot === 'string') {
      return {
        test,
        kind: 'reftest',
        status: 'TIMEOUT',
        message: shot,
        ms: ms(),
      };
    }
    // a CSS pixel is `scale²` of the screenshot's
    const scale = shot.width / WIDTH;
    const allowed = fuzzyOf(source);
    const compare = (b: Uint8Array) => {
      let diff = 0;
      let maxDiff = 0;
      for (let i = 0; i < shot.data.length; i += 4) {
        const d = Math.max(
          Math.abs(shot.data[i] - b[i]),
          Math.abs(shot.data[i + 1] - b[i + 1]),
          Math.abs(shot.data[i + 2] - b[i + 2]),
        );
        if (d > 0) {
          diff++;
          if (d > maxDiff) maxDiff = d;
        }
      }
      const pixels = Math.ceil(diff / (scale * scale));
      const same =
        diff === 0 ||
        (maxDiff <= allowed.maxDifference && pixels <= allowed.totalPixels);
      return { diff: pixels, same };
    };
    const refs = referencesOf(source);
    let matched = !refs.some((ref) => ref.kind === 'match');
    let mismatched = true;
    let diff: number | undefined;
    for (const ref of refs) {
      if (ref.kind === 'match' && matched) continue;
      const refShot =
        ref.href.trim() === 'about:blank'
          ? { data: new Uint8Array(shot.data.length).fill(255) }
          : await render(tab, referenceUrl(ref.href, url));
      if (typeof refShot === 'string') {
        return {
          test,
          kind: 'reftest',
          status: 'ERROR',
          message: `reference: ${refShot}`,
          ms: ms(),
        };
      }
      const result = compare(refShot.data);
      if (process.env.WPT_SHOTS && !result.same === (ref.kind === 'match')) {
        shots(test, shot, refShot.data);
      }
      if (ref.kind === 'match') {
        if (diff === undefined || result.diff < diff) diff = result.diff;
        if (result.same) matched = true;
      } else {
        if (result.same) mismatched = false;
        diff ??= result.diff;
      }
    }
    return {
      test,
      kind: 'reftest',
      status: matched && mismatched ? 'PASS' : 'FAIL',
      diff,
      ms: ms(),
    };
  } finally {
    await tab.close();
  }
}

async function runTestharness(
  cdp: Cdp,
  test: string,
  source: string,
): Promise<Outcome> {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  // the harness times itself out first, and says so; this is for a page
  // that never got as far as its harness
  const long = /<meta\s+name=["']?timeout["']?\s+content=["']?long/i.test(
    source,
  );
  const limit = (long ? 60_000 : 10_000) * TIMEOUT_MULTIPLIER + 10_000;
  const tab = await Tab.open(cdp);
  try {
    const loaded = tab.navigate(urlFor(test), limit);
    const done = await tab.harnessDone(limit);
    if (done) {
      return {
        test,
        kind: 'testharness',
        status: done.status,
        message: done.message,
        subtests: done.tests,
        ms: ms(),
      };
    }
    return {
      test,
      kind: 'testharness',
      status: 'TIMEOUT',
      message: (await loaded)
        ? 'harness did not complete'
        : 'document did not load',
      subtests: [
        ...tab.results.values(),
        { name: '(harness timeout)', status: 'TIMEOUT' },
      ],
      ms: ms(),
    };
  } finally {
    await tab.close();
  }
}

async function runCrashtest(cdp: Cdp, test: string): Promise<Outcome> {
  const started = performance.now();
  const tab = await Tab.open(cdp);
  try {
    const shot = await render(tab, urlFor(test));
    return {
      test,
      kind: 'crashtest',
      status: typeof shot === 'string' ? shot : 'PASS',
      ms: Math.round(performance.now() - started),
    };
  } finally {
    await tab.close();
  }
}

// --- the run -----------------------------------------------------------------

const { cdp, child } = await startBrowser();
// room for the page's 800×600 and the browser's chrome around it
await cdp.send('Browser.setWindowBounds', {
  windowId: 1,
  bounds: { width: WIDTH + 200, height: HEIGHT + 200 },
});
// the tab the browser opened with, kept behind every test's: what a test
// that minimizes its window brings forward
BEHIND = (
  (await cdp.send('Target.getTargets')) as {
    targetInfos: { targetId: string }[];
  }
).targetInfos[0]?.targetId;

for (const test of tests) {
  let outcome: Outcome;
  try {
    // the source says which kind the test is, as `testharness.tsx` reads it
    const response = await fetch(
      urlFor(test)
        .replace(/^https/, 'http')
        .replace(/:\d+\//, `:${process.env.WPT_HTTP_PORT || 8000}/`),
    );
    const source = await response.text();
    if (referencesOf(source).length) {
      outcome = await runReftest(cdp, test, source);
    } else if (/testharness\.js/.test(source)) {
      outcome = await runTestharness(cdp, test, source);
    } else outcome = await runCrashtest(cdp, test);
  } catch (error) {
    outcome = {
      test,
      kind: 'testharness',
      status: 'ERROR',
      message: String((error as Error)?.stack ?? error).slice(0, 400),
      ms: 0,
    };
  }
  // a browser that went away under a test crashed in it: the run says so
  // as `interop.ts` says a child's death is, and takes the rest again
  if (cdp.closed || child.exitCode !== null || child.signalCode !== null) {
    console.error(`the browser went away running ${test}`);
    process.exit(4);
  }
  const passed = outcome.subtests
    ? `${outcome.subtests.filter((s) => s.status === 'PASS').length}/${outcome.subtests.length}`
    : '';
  console.log(
    `${outcome.status.padEnd(8)} ${passed.padEnd(8)} ${outcome.ms}ms  ${test}`,
  );
  appendFileSync(outFile, JSON.stringify(outcome) + '\n');
}

await cdp.send('Browser.close').catch(() => {});
cdp.close();
setTimeout(() => child.kill(), 2000).unref();
