// What a frame has of the page around it, and the page of the frame, where one
// of them asks for less: `<iframe sandbox>` and a policy's `sandbox`, which
// `src/html/scripts/sandbox.ts` reads, and `X-Frame-Options` and
// `frame-ancestors`, which `framing.ts` does. Each is the host's to hold, so
// the tests are a page doing what it should not, and what it was told.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Document, Element } from 'domhandler';

import {
  Html,
  HtmlNetwork,
  memoryStorage,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import { CookieJar } from '../../src/html/cookies.js';
import type {
  HtmlPopup,
  HtmlScripts,
  ResourceRequest,
} from '../../src/html/index.js';
import type { HtmlPermissionState } from '../../src/html/permissions.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { MemoryIndexedDB } from '../../src/html/scripts/idb-memory.js';
import { framingRefused } from '../../src/html/scripts/framing.js';
import { DomHost, DomShared } from '../../src/html/scripts/host.js';
import type {
  FetchRequest,
  FetchResponse,
  HostSeams,
} from '../../src/html/scripts/host.js';
import {
  SB_ALL,
  SB_FORMS,
  SB_ORIGIN,
  SB_POPUPS,
  SB_SCRIPTS,
  SB_STORAGE_ACCESS,
  SB_TOP,
  SB_TOP_GESTURE,
  parseSandbox,
  sandboxOfPolicy,
} from '../../src/html/scripts/sandbox.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
/** A test that presses at a point, which only a real server can. */
const pressing = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

const APP = 'https://app.test/';
const OTHER = 'https://other.test/';

interface Answer {
  /** How long a script's answer takes. */
  after?: number;
  body?: string;
  headers?: [string, string][];
}

interface Scene {
  logs: string[];
  asked: FetchRequest[];
  submitted: string[];
  /** What the host's `onLink` heard. */
  linked: string[];
  /** What was asked of `onResource`. */
  resources: ResourceRequest[];
  navigated: string[];
  opened: HtmlPopup[];
  tabs: string[];
  /** What the host's `onDownload` was handed to save. */
  downloads: string[];
  /** A press and a release at a point of the window, as a user's. */
  click(x: number, y: number): Promise<void>;
}

const HTML: [string, string][] = [['content-type', 'text/html']];

/** A page of `APP` with `body` in it, on a network that answers `pages`. */
async function scene(
  body: string,
  pages: Record<string, Answer | string> = {},
  extra: Partial<HtmlScripts> = {},
  base = APP,
): Promise<Scene> {
  const out: Scene = {
    logs: [],
    asked: [],
    submitted: [],
    linked: [],
    resources: [],
    navigated: [],
    opened: [],
    tabs: [],
    downloads: [],
    click: async () => {},
  };
  const fetch = async (request: FetchRequest): Promise<FetchResponse> => {
    out.asked.push(request);
    const url = request.url.split('#')[0];
    const found = pages[url];
    const answer = typeof found === 'string' ? { body: found } : found;
    return {
      url,
      status: answer ? 200 : 404,
      statusText: '',
      redirected: false,
      headers: [...HTML, ...(answer?.headers ?? [])],
      body: answer?.body ?? 'missing',
    };
  };
  const scripts: HtmlScripts = {
    log: (level, text) => void out.logs.push(`${level}: ${text}`),
    fetch,
    navigate: (to, how) => {
      if (how === 'tab') out.tabs.push(to);
      else out.navigated.push(to);
    },
    popups: {
      unblocked: true,
      open(popup) {
        out.opened.push(popup);
        return true;
      },
    },
    ...extra,
  };
  function Host() {
    return h(Html, {
      source: `<!doctype html><html><body style="margin:0">${body}</body></html>`,
      partial: false,
      baseUrl: base,
      scripts,
      onSubmit: (s: { url: string }) => void out.submitted.push(s.url),
      onLink: (href: string) => void out.linked.push(href),
      onDownload: (d: { url: string }) => void out.downloads.push(d.url),
      onResource: (request: ResourceRequest) => {
        out.resources.push(request);
        const found = pages[request.url];
        if (request.kind !== 'script' || !found) return null;
        if (typeof found === 'string') {
          return { kind: 'script' as const, text: found };
        }
        const text = found.body ?? '';
        const { headers } = found;
        // no `settle`, whose `act` begun inside a render stays open for every
        // test after this one
        return new Promise((r) => setTimeout(r, found.after ?? 0)).then(() => ({
          kind: 'script' as const,
          text,
          ...(headers && { headers }),
        }));
      },
      style: { flexGrow: 1 },
    });
  }
  const rendered = await renderX11(
    h(Host),
    FONTS
      ? { width: 480, height: 320, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  const server = (
    rendered as unknown as {
      server?: {
        injectPointerMove(x: number, y: number): void;
        injectButton(button: number, down: boolean): void;
      };
    }
  ).server;
  out.click = async (x, y) => {
    for (const step of [
      () => server!.injectPointerMove(x, y),
      () => server!.injectButton(1, true),
      () => server!.injectButton(1, false),
    ]) {
      step();
      await settle(40);
    }
  };
  return out;
}

async function until(s: Scene, prefix: string, ms = 4000): Promise<string> {
  const end = Date.now() + ms;
  for (;;) {
    const line = s.logs.find((l) => l.includes(prefix));
    if (line) {
      return line.slice(line.lastIndexOf(prefix) + prefix.length).trim();
    }
    assert.ok(Date.now() < end, `no "${prefix}", in:\n${s.logs.join('\n')}`);
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
}

async function settle(ms = 250): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
}

const script = (code: string): string => `<script>${code}<\/script>`;
const escapeQuotes = (html: string): string => html.replaceAll('"', '&quot;');

const FRAME = `${APP}frame`;

test('a token lifts its own flag, and what it does not know lifts nothing', () => {
  assert.equal(parseSandbox(''), SB_ALL);
  assert.equal(parseSandbox('nonsense'), SB_ALL);
  assert.ok(!(parseSandbox('ALLOW-SCRIPTS') & SB_SCRIPTS));
  assert.ok(parseSandbox('allow-scripts') & SB_ORIGIN);
  assert.ok(!(parseSandbox('\tallow-same-origin\n allow-forms') & SB_FORMS));
  assert.ok(!(parseSandbox('allow-popups') & SB_POPUPS));
  const gesture = parseSandbox('allow-top-navigation-by-user-activation');
  assert.ok(!(gesture & SB_TOP_GESTURE) && gesture & SB_TOP);
  assert.ok(!(parseSandbox('allow-top-navigation') & SB_TOP));
  assert.equal(
    sandboxOfPolicy([
      ['Content-Security-Policy', "default-src 'self'; sandbox allow-forms"],
    ]) & SB_FORMS,
    0,
  );
  assert.equal(
    sandboxOfPolicy([
      ['content-security-policy-report-only', 'sandbox'],
      ['content-security-policy', "default-src 'self'"],
    ]),
    0,
  );
  assert.equal(
    sandboxOfPolicy([
      ['content-security-policy', 'sandbox allow-scripts, sandbox'],
    ]),
    SB_ALL,
  );
});

pressing(
  'a press in a frame is behind its next document only where that is of its origin and nothing of another sent it there, redirected it or took its origin away',
  async () => {
    // HTML 7.4.6.1, stickyActivationToCarryOver: the sticky half alone, which
    // a prompt to unload and a page's history go by
    const says = script(
      'console.log("next", navigator.userActivation.hasBeenActive, navigator.userActivation.isActive);',
    );
    const goes = (to: string): string =>
      `<body style="margin:0;height:200px">${script(
        `onclick = () => { ${to ? `location.href = ${JSON.stringify(to)};` : 'parent.postMessage("pressed", "*");'} };`,
      )}`;
    const cases: {
      name: string;
      /** Where the frame is, where it goes, and who sends it there. */
      from: string;
      to: string;
      byPage?: boolean;
      sandbox?: string;
      headers?: [string, string][];
      /** The origins its request went by, or null for a network that
       *  followed redirects and named none. */
      hops?: string[] | null;
      carries: boolean;
    }[] = [
      { name: 'itself', from: APP, to: APP, carries: true },
      { name: 'the page', from: APP, to: APP, byPage: true, carries: true },
      { name: 'itself, elsewhere', from: OTHER, to: OTHER, carries: true },
      { name: 'to another', from: APP, to: OTHER, carries: false },
      { name: 'from another', from: OTHER, to: APP, carries: false },
      {
        name: 'the page, of another origin',
        from: OTHER,
        to: OTHER,
        byPage: true,
        carries: false,
      },
      {
        name: 'by another and back',
        from: APP,
        to: APP,
        hops: [`${OTHER}r`, `${APP}next`],
        carries: false,
      },
      {
        name: 'by its own',
        from: APP,
        to: APP,
        hops: [`${APP}r`, `${APP}next`],
        carries: true,
      },
      {
        name: 'by nobody says where',
        from: APP,
        to: APP,
        hops: null,
        carries: false,
      },
      {
        name: 'a sandbox',
        from: APP,
        to: APP,
        sandbox: 'allow-scripts',
        carries: false,
      },
      {
        name: "a response's sandbox",
        from: APP,
        to: APP,
        headers: [['content-security-policy', 'sandbox allow-scripts']],
        carries: false,
      },
    ];
    for (const c of cases) {
      const s = await scene(
        `<iframe id=f width=400 height=200 style="border:0" ${
          c.sandbox ? `sandbox="${c.sandbox}"` : ''
        } src="${c.from}frame"></iframe>${script(
          `onmessage = () => { document.getElementById("f").src = "${c.to}next"; };`,
        )}`,
        {},
        {
          fetch: async (request) => {
            const next = request.url.endsWith('next');
            if (next) for (const hop of c.hops ?? []) request.nextHop?.(hop);
            return {
              url: request.url,
              status: 200,
              statusText: '',
              redirected: next && c.hops !== undefined,
              headers: [...HTML, ...((next && c.headers) || [])],
              body: next ? says : goes(c.byPage ? '' : `${c.to}next`),
            };
          },
        },
      );
      await settle();
      await s.click(20, 20);
      assert.equal(await until(s, 'next '), `${c.carries} false`, c.name);
      await cleanup();
    }
  },
);

test("a sandboxed frame of the page's own address has an origin of none, and the page's window is a number to it", async () => {
  const s = await scene(
    `${script(`
      window.secret = 'page-secret';
      document.title = 'page-title';
    `)}<iframe id=f sandbox="allow-scripts" src="${FRAME}"></iframe>${script(`
      const f = document.getElementById('f');
      f.onload = () => {
        console.log('page reads', f.contentDocument === null, (() => {
          try { return f.contentWindow.document; } catch (e) { return e.name; }
        })());
      };
    `)}`,
    {
      [FRAME]: script(`
        const read = (name, go) => {
          try { console.log(name, go()); } catch (e) { console.log(name, e.name); }
        };
        read('parent global', () => parent.secret);
        read('parent document', () => parent.document.title);
        read('element', () => frameElement);
        read('own origin', () => self.origin);
        read('address origin', () => location.origin);
        read('cookie', () => document.cookie);
        read('storage', () => localStorage.length);
        read('session', () => sessionStorage.length);
      `),
    },
  );
  assert.equal(await until(s, 'parent global'), 'SecurityError');
  assert.equal(await until(s, 'parent document'), 'SecurityError');
  assert.equal(await until(s, 'element'), 'null');
  assert.equal(await until(s, 'own origin'), 'null');
  assert.equal(await until(s, 'address origin'), 'https://app.test');
  assert.equal(await until(s, 'cookie'), 'SecurityError');
  assert.equal(await until(s, 'storage'), 'SecurityError');
  assert.equal(await until(s, 'session'), 'SecurityError');
  assert.equal(await until(s, 'page reads'), 'true SecurityError');
  assert.ok(!s.logs.join('\n').includes('page-secret'), s.logs.join('\n'));
});

test('allow-same-origin keeps the origin the address gives it, and hands the page its document', async () => {
  const s = await scene(
    `<iframe id=f sandbox="allow-scripts allow-same-origin" src="${FRAME}"></iframe>${script(`
      window.secret = 'mine';
      const f = document.getElementById('f');
      f.onload = () => console.log('page reads', f.contentDocument.title);
    `)}`,
    {
      [FRAME]: `<title>own</title>${script(`console.log('heard', parent.secret, self.origin);`)}`,
    },
  );
  assert.equal(await until(s, 'heard'), 'mine https://app.test');
  assert.equal(await until(s, 'page reads'), 'own');
});

test("a frame's about:blank a script wrote a script into is of the page's origin, in its realm of its own", async () => {
  // WPT's upgrade-insecure-requests/gen/iframe-blank-inherit.meta: the
  // written document takes a realm as its writing ends, and its origin is
  // still the document's its frame is in (HTML 7.1.1), not the null its
  // address says, so a worker of the page's origin starts there
  const s = await scene(
    `<iframe id=f></iframe>${script(`
      const f = document.getElementById('f');
      f.contentDocument.write("<script>parent.console.log('frame origin', self.origin, location.href);<\\/script>");
      f.contentDocument.close();
    `)}`,
  );
  // and its address the page's, which `open` moves a fully active
  // document's to (HTML 8.4.2, step 12), its window's `location` with it
  assert.equal(
    await until(s, 'frame origin'),
    'https://app.test https://app.test/',
  );
});

test("a handler in a frame's document of no realm has the frame's window for its global, which a message it posts is from", async () => {
  // WPT's content-security-policy/inheritance/iframe-all-local-schemes: a
  // srcdoc with no script is run by the page's realm, and its `onerror` was
  // compiled with the page for its global, so `window` was the page's and
  // what it posted came from the page, which the test's listener ignored
  const s = await scene(
    `<iframe id=f srcdoc="<img src='data:,nope' onerror='window.parent.postMessage(String(window === parent), &quot;*&quot;)'>"></iframe>${script(`
      const f = document.getElementById('f');
      addEventListener('message', (e) => {
        console.log('heard', e.data, e.source === f.contentWindow);
      });
    `)}`,
  );
  assert.equal(await until(s, 'heard'), 'false true');
});

test("a data: frame whose only script is an element's onerror runs it in a realm of its own, which posts from the frame", async () => {
  // WPT's dangling-markup-mitigation-data-url: a document of another origin
  // with no <script> took no realm, and the page's would not run its
  // handlers, so the image's onerror told its parent nothing
  const s = await scene(
    `<iframe id=f src="data:text/html,<img src='data:,nope' onerror='parent.postMessage(origin, &quot;*&quot;)'>"></iframe>${script(`
      const f = document.getElementById('f');
      addEventListener('message', (e) => {
        console.log('heard', e.data, e.source === f.contentWindow);
      });
    `)}`,
  );
  assert.equal(await until(s, 'heard'), 'null true');
});

test("a frame's document a script writes a script into runs it in its own realm before write returns", async () => {
  // HTML 8.4.3: the parser a write feeds runs what it closes there and
  // then. The realm was made as the writing ended, and its scripts ran a
  // turn later (WPT's execution-timing/070, and a written declarative
  // shadow root's scoped registry in Element-customElementRegistry-exceptions)
  const s = await scene(
    `<iframe id=f></iframe>${script(`
      const f = document.getElementById('f');
      const order = [];
      window.mark = (what) => order.push(what);
      const d = f.contentDocument;
      d.open();
      d.write("<div id=host></div><script>var kept = 1; parent.mark('one ' + typeof host);<\\/script>");
      order.push('written');
      d.write("<script>parent.mark('two ' + kept);<\\/script>");
      d.close();
      order.push('closed');
      const w = f.contentWindow;
      console.log('order', order.join(', '), w.kept, !!w.document.getElementById('host'));
      f.onload = () => console.log('frame load');
    `)}`,
  );
  assert.equal(
    await until(s, 'order'),
    'one object, written, two 1, closed 1 true',
  );
  assert.equal(await until(s, 'frame load'), '');
});

test("the page's load waits for a script it wrote into a frame, and what that writes runs where it is written", async () => {
  // WPT's document-write/iframe_005
  const s = await scene(
    `<iframe id=f></iframe>${script(`
      const order = ['page'];
      window.mark = (what) => order.push(what);
      const d = document.getElementById('f').contentDocument;
      d.write("<script src='${APP}slow.js'><\\/script>");
      d.close();
      order.push('closed');
      onload = () => console.log('order', order.join(', '));
    `)}`,
    {
      [`${APP}slow.js`]: {
        after: 150,
        body:
          'parent.mark(\'slow\'); document.write("<script>parent.mark(\'written\')</" + "script>");' +
          "parent.mark('after');",
      },
    },
  );
  assert.equal(await until(s, 'order'), 'page, closed, slow, written, after');
});

test("a frame's about:blank a script wrote a script into keeps the page's policies, its address moved or not", async () => {
  // WPT's content-security-policy/unsafe-eval/eval-blocked-in-about-blank-iframe
  // and upgrade-insecure-requests/gen/iframe-blank-inherit.meta: `open` moves
  // the frame's `location` to the page's address, and the document's policy
  // container stays the one it inherited as an `about:blank` (HTML 8.4.2)
  const s = await scene(
    `<iframe id=f></iframe>${script(`
      const f = document.getElementById('f');
      f.contentDocument.write("<script>try { eval('1'); parent.console.log('frame eval', 'ran'); } catch (e) { parent.console.log('frame eval', e.name); }<\\/script>");
      f.contentDocument.close();
    `)}`,
    {},
    {
      headers: [
        ['content-security-policy', "script-src 'self' 'unsafe-inline'"],
      ],
    },
  );
  assert.equal(await until(s, 'frame eval'), 'EvalError');
});

test('a sandbox set as the frame goes in is none of the document its navigation brings', async () => {
  // HTML 7.4.2.2, "navigate": the container's sandboxing flags as the
  // navigation begins (WPT's sandbox-navigation-timing)
  const s = await scene(
    `${script(`
      const f = document.createElement('iframe');
      f.src = '${FRAME}';
      document.body.append(f);
      f.sandbox = 'allow-scripts';
    `)}`,
    { [FRAME]: script(`console.log('own origin', self.origin);`) },
  );
  assert.equal(await until(s, 'own origin'), new URL(FRAME).origin);
});

test('a sandbox with no allow-scripts runs nothing, and its noscript is what it shows', async () => {
  const s = await scene(
    `<iframe id=f sandbox="allow-same-origin" src="${FRAME}"></iframe>${script(`
      const f = document.getElementById('f');
      f.onload = () => {
        console.log('noscript', !!f.contentDocument.querySelector('noscript'));
        const added = f.contentDocument.createElement('script');
        added.textContent = "console.log('put in ran')";
        f.contentDocument.body.append(added);
        console.log('loaded');
      };
    `)}`,
    {
      [FRAME]: `<body>${script(`console.log('frame ran');`)}<noscript>shown</noscript>`,
    },
  );
  await until(s, 'loaded');
  await settle();
  assert.ok(!s.logs.join('\n').includes('frame ran'), s.logs.join('\n'));
  assert.ok(!s.logs.join('\n').includes('put in ran'), s.logs.join('\n'));
});

test('a canvas in a sandbox with no allow-scripts is its fallback content, drawn and focused as any content is', async () => {
  // HTML 4.12.5; WPT's canvas-descendants-focusability-005 and -006
  const canvas =
    '<canvas id=c width=20 height=20><b id=b>shown</b>' +
    '<select><option id=o tabindex=-1>one</select></canvas>';
  const s = await scene(
    `<iframe id=f sandbox="allow-same-origin" srcdoc="${canvas}"></iframe>` +
      `<iframe id=g srcdoc="${canvas}"></iframe>${script(`
      const said = (id) => {
        const doc = document.getElementById(id).contentDocument;
        const b = doc.getElementById('b').getBoundingClientRect();
        const o = doc.getElementById('o');
        o.focus();
        return b.width > 0 ? 'shown ' + (doc.activeElement === o) : 'canvas';
      };
      onload = () => console.log('drawn', said('f') + ', ' + said('g'));
    `)}`,
  );
  assert.equal(await until(s, 'drawn'), 'shown false, canvas');
});

/** A frame's document with no script of its own, around a frame that runs
 *  `code`. */
const around = (code: string): string =>
  `<p>no script</p><iframe srcdoc="<script>${code}<\/script>"></iframe>`;

test('a frame in a document with no script of its own loads, runs and is drawn, as one in the page is', async () => {
  const s = await scene(
    `<iframe src="${APP}a" style="border:0;width:300px;height:200px"></iframe>`,
    {
      [`${APP}a`]: `<p>no script</p><iframe style="border:0;width:200px;height:100px" srcdoc="<p id=deep>deep</p><script>console.log('nested ran', self.origin)<\/script>"></iframe>`,
    },
  );
  assert.equal(await until(s, 'nested ran'), APP.slice(0, -1));
  await settle(300);
  if (!FONTS) return;
  const { screen } = await import('react-x11/test');
  type View = {
    kind: string;
    document?: Document;
    abs: { width: number; height: number };
  };
  const drawn = screen
    .all((n) => n.kind === 'htmlview')
    .map((n) => n as unknown as View)
    .find((v) => !!v.document && findDeep(v.document));
  assert.ok(drawn, 'no view draws the inner frame');
  assert.ok(
    drawn.abs.width > 0 && drawn.abs.height > 0,
    JSON.stringify(drawn.abs),
  );
});

test("a frame in a frame's document with no script of its own has that document's window for its parent, and its own address for its src's base", async () => {
  // WPT's iframe_sandbox_navigate_ancestor-2: the parent window's location
  // sends the frame between elsewhere, not the page
  const sendParent = script(
    `window.onload = function () {` +
      ` console.log('parent', parent === top, parent.location.pathname);` +
      ` parent.location.href = "data:text/html,\\u003cscript\\u003eparent.postMessage('sent', '*')\\u003c/script\\u003e"; };`,
  );
  const s = await scene(
    `<iframe src="${APP}dir/a"></iframe>` +
      script(`onmessage = function (e) { console.log('heard', e.data); }`),
    {
      [`${APP}dir/a`]: `<p>no script</p><iframe src="b"></iframe>`,
      [`${APP}dir/b`]: sendParent,
    },
  );
  assert.equal(await until(s, 'parent'), 'false /dir/a');
  assert.equal(await until(s, 'heard'), 'sent');
  assert.deepEqual(s.navigated, []);
});

test('a sandboxed frame may not send the frame its document is in elsewhere', async () => {
  // WPT's iframe_sandbox_navigate_ancestor-1 (HTML 7.4.2.3, "allowed by
  // sandboxing to navigate"): its parent is of no origin, and is a window of
  // another origin's to it
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${APP}a"></iframe>`,
    {
      [`${APP}a`]: `<p>no script</p><iframe src="${APP}b"></iframe>`,
      [`${APP}b`]: script(
        `window.onload = function () { try { parent.location.href = '${APP}c'; console.log('sent'); } catch (e) { console.log('refused', e.name); } };`,
      ),
    },
  );
  assert.equal(await until(s, 'refused'), 'SecurityError');
  await settle(100);
  assert.ok(!s.asked.some((r) => r.url === `${APP}c`));
  assert.deepEqual(s.navigated, []);
});

/** Whether a document holds the inner frame's `#deep`. */
function findDeep(doc: Document): boolean {
  const walk = (nodes: unknown[]): boolean =>
    nodes.some((n) => {
      const el = n as Element;
      return (
        el.attribs?.id === 'deep' ||
        (Array.isArray(el.children) && walk(el.children))
      );
    });
  return walk(doc.children);
}

test("a frame in a sandbox with no script of its own is the sandbox's, and runs only as it lets it", async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${APP}a"></iframe>
     <iframe sandbox src="${APP}b"></iframe>`,
    {
      [`${APP}a`]: around(`console.log('nested a', self.origin)`),
      [`${APP}b`]: around(`console.log('nested b', self.origin)`),
    },
  );
  assert.equal(await until(s, 'nested a'), 'null');
  await settle();
  assert.ok(!s.logs.some((l) => l.includes('nested b')), s.logs.join('\n'));
});

test("a frame in another origin's document with no script loads and runs, as that origin's and not the page's", async () => {
  // WPT's svg-filter-render-cross-origin-frame-in-cross-origin-frame, whose
  // inner frame was blank: nothing loaded the frames of such a document
  const s = await scene(`<iframe src="${OTHER}a"></iframe>`, {
    [`${OTHER}a`]:
      around(`console.log('nested of other', self.origin)`) +
      `<iframe src="b"></iframe>`,
    [`${OTHER}b`]: script(
      `console.log('beside it', self.origin, parent === top)`,
    ),
  });
  assert.equal(await until(s, 'nested of other'), OTHER.slice(0, -1));
  assert.equal(await until(s, 'beside it'), `${OTHER.slice(0, -1)} false`);
});

test("another site's frame keeps its storage apart from its own site's top-level documents, and a frame of the page's site shares the page's", async () => {
  const storage = memoryStorage();
  storage.local('https://other.test').set('k', 'first-party');
  const s = await scene(
    `<iframe src="${OTHER}a"></iframe><iframe src="https://www.app.test/b"></iframe>`,
    {
      [`${OTHER}a`]: script(
        `console.log('other read', localStorage.getItem('k'));` +
          ` localStorage.setItem('k', 'framed');` +
          ` sessionStorage.setItem('s', 'framed');` +
          ` console.log('other set', localStorage.getItem('k'));`,
      ),
      ['https://www.app.test/b']: script(
        `localStorage.setItem('same', 'site'); console.log('same set');`,
      ),
    },
    { storage },
  );
  assert.equal(await until(s, 'other read'), 'null');
  assert.equal(await until(s, 'other set'), 'framed');
  await until(s, 'same set');
  assert.equal(storage.local('https://other.test').get('k'), 'first-party');
  assert.equal(storage.session('https://other.test').get('s'), null);
  assert.equal(storage.local('https://www.app.test').get('same'), 'site');
});

test('a sandboxed srcdoc is sandboxed, of no origin, whatever the page it came from', async () => {
  const s = await scene(
    `${script(`window.secret = 'page-secret';`)}
    <iframe sandbox="allow-scripts" srcdoc="<script>
      try { console.log('reached', parent.secret); } catch (e) { console.log('reached', e.name); }
      console.log('srcdoc origin', self.origin);
    <\/script>"></iframe>
    <iframe sandbox srcdoc="<script>console.log('no scripts ran')<\/script>"></iframe>`,
  );
  assert.equal(await until(s, 'reached'), 'SecurityError');
  assert.equal(await until(s, 'srcdoc origin'), 'null');
  await settle();
  assert.ok(!s.logs.join('\n').includes('no scripts ran'), s.logs.join('\n'));
});

test("what a sandbox's response says of itself is a sandbox, of a frame with none", async () => {
  const s = await scene(
    `${script(`window.secret = 'page-secret';`)}
    <iframe id=f src="${FRAME}"></iframe>${script(`
      const f = document.getElementById('f');
      f.onload = () => console.log('page reads', f.contentDocument === null);
    `)}`,
    {
      [FRAME]: {
        body: script(`
          try { console.log('reached', parent.secret); } catch (e) { console.log('reached', e.name); }
        `),
        headers: [['content-security-policy', 'sandbox allow-scripts']],
      },
    },
  );
  assert.equal(await until(s, 'reached'), 'SecurityError');
  assert.equal(await until(s, 'page reads'), 'true');
});

test('a frame in a sandboxed frame is sandboxed, whatever it asks for', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: `<iframe sandbox="allow-scripts allow-same-origin" src="${APP}inner"></iframe>${script(`console.log('outer');`)}`,
      [`${APP}inner`]: script(`
        console.log('inner origin', self.origin);
        try { console.log('inner reached', localStorage.length); } catch (e) { console.log('inner reached', e.name); }
      `),
    },
  );
  assert.equal(await until(s, 'inner origin'), 'null');
  assert.equal(await until(s, 'inner reached'), 'SecurityError');
});

test('a change to the attribute is read at the next load, and not before', async () => {
  const s = await scene(
    `<iframe id=f src="${FRAME}"></iframe>${script(`
      const f = document.getElementById('f');
      let loads = 0;
      f.onload = () => {
        loads += 1;
        if (loads === 1) {
          f.setAttribute('sandbox', 'allow-scripts');
          console.log('still reached', f.contentDocument !== null);
          f.contentWindow.location.href = '${APP}second';
        } else console.log('then', f.contentDocument === null);
      };
    `)}`,
    {
      [FRAME]: script(`console.log('first', self.origin);`),
      [`${APP}second`]: script(`console.log('second', self.origin);`),
    },
  );
  assert.equal(await until(s, 'first'), 'https://app.test');
  assert.equal(await until(s, 'still reached'), 'true');
  assert.equal(await until(s, 'second'), 'null');
});

test('the top’s own methods can be called on it, from under a frame of another origin', async () => {
  const s = await scene(`<iframe src="${OTHER}a"></iframe>`, {
    [`${OTHER}a`]: `<iframe src="${APP}b"></iframe>`,
    [`${APP}b`]: script(
      `console.log('under', top !== parent && top.matchMedia('all').matches);`,
    ),
  });
  assert.equal(await until(s, 'under'), 'true');
});

test('a form in a sandbox goes nowhere without allow-forms', async () => {
  const s = await scene(
    `<iframe id=a sandbox="allow-scripts" src="${APP}a"></iframe>
     <iframe id=b sandbox="allow-scripts allow-forms" src="${APP}b"></iframe>`,
    {
      [`${APP}a`]: `<form action="${APP}posted-a"></form>${script(`
        document.querySelector('form').submit();
        console.log('a done');
      `)}`,
      [`${APP}b`]: `<form action="${APP}posted-b"></form>${script(`
        document.querySelector('form').submit();
      `)}`,
      [`${APP}posted-b`]: 'done',
    },
  );
  await until(s, 'a done');
  await settle(400);
  const urls = s.asked.map((r) => r.url);
  assert.ok(!urls.some((u) => u.includes('posted-a')), urls.join(' '));
  assert.ok(
    urls.some((u) => u.includes('posted-b')),
    urls.join(' '),
  );
});

test('a sandbox opens no window, unless it may, and what it opens is sandboxed too', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${APP}a"></iframe>
     <iframe sandbox="allow-scripts allow-popups" src="${APP}b"></iframe>
     <iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" src="${APP}c"></iframe>`,
    {
      [`${APP}a`]: script(`
        console.log('a opened', window.open('${APP}x') === null);
        console.log('a noopener', window.open('${APP}y', '_blank', 'noopener') === null);
      `),
      [`${APP}b`]: script(
        `console.log('b opened', window.open('${APP}b1') !== null);`,
      ),
      [`${APP}c`]: script(
        `console.log('c opened', window.open('${APP}c1') !== null);`,
      ),
    },
  );
  assert.equal(await until(s, 'a opened'), 'true');
  assert.equal(await until(s, 'a noopener'), 'true');
  assert.equal(await until(s, 'b opened'), 'true');
  assert.equal(await until(s, 'c opened'), 'true');
  await settle();
  assert.deepEqual(s.tabs, []);
  const opened = new Map(s.opened.map((p) => [p.url, p]));
  assert.equal(opened.size, 2);
  const sandboxOf = (url: string): number =>
    (opened.get(url) as unknown as { sandbox: number }).sandbox;
  assert.ok(sandboxOf(`${APP}b1`) & SB_ORIGIN);
  assert.equal(sandboxOf(`${APP}c1`), 0);
  // nor may it save a file, which the host that loads its documents reads
  // (WPT's iframe_sandbox_anchor_download_block_downloads)
  assert.equal(opened.get(`${APP}b1`)!.downloads, false);
  assert.equal(opened.get(`${APP}c1`)!.downloads, true);
});

test('a link a page clicks in a sandbox that runs no script opens a window with the sandbox’s flags', async () => {
  // WPT's iframe_sandbox_anchor_download_block_downloads: it was a tab, with
  // none, which saved what the sandbox may not
  const frame = (id: string, sandbox: string): string =>
    `<iframe id="${id}" sandbox="allow-same-origin ${sandbox}" srcdoc="<a target=_blank href='${APP}${id}1'>x</a>"></iframe>`;
  const s = await scene(
    frame('a', '') +
      frame('b', 'allow-popups') +
      frame('c', 'allow-popups allow-popups-to-escape-sandbox') +
      script(`onload = () => {
        for (const id of ['a', 'b', 'c']) {
          document.getElementById(id).contentDocument.querySelector('a').click();
        }
        console.log('clicked', 'all');
      };`),
  );
  assert.equal(await until(s, 'clicked'), 'all');
  await settle();
  const b = s.opened.find((p) => p.url === `${APP}b1`);
  assert.equal(b?.downloads, false);
  const all = [...s.opened.map((p) => p.url), ...s.tabs.map(String)].join(' ');
  assert.ok(!all.includes(`${APP}a1`), all);
  assert.ok(all.includes(`${APP}c1`) || JSON.stringify(s.tabs).includes('c1'));
});

test('a window a sandbox lets out is of the opaque origin that opened it, and no real one', async () => {
  const s = await scene(
    `${script(`window.secret = 'page-secret';`)}
    <iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        const w = window.open('');
        console.log('window origin', w.origin);
        console.log('its document', w.document !== null);
        const read = w.eval(\`
          try { opener.parent.secret; 'reached page ' + opener.parent.secret; }
          catch (e) { 'refused ' + e.name; }
        \`);
        console.log('from it', read);
      `),
    },
  );
  assert.equal(await until(s, 'window origin'), 'null');
  assert.equal(await until(s, 'its document'), 'true');
  assert.equal(await until(s, 'from it'), 'refused SecurityError');
});

test('a frame of no content stays what it was, and hears no load', async () => {
  const noContent = `${APP}none`;
  const s = await scene(
    `<iframe id="f" src="${noContent}"></iframe>${script(`
      const frame = document.getElementById('f');
      frame.onload = () => console.log('heard load');
      setTimeout(() => {
        console.log('still blank', frame.contentWindow.location.href);
        frame.onload = () => console.log('then', frame.contentDocument.title);
        frame.src = '${APP}next';
      }, 100);
    `)}`,
    { [`${APP}next`]: '<title>next</title>' },
    {
      fetch: async (request) => ({
        url: request.url,
        status: request.url === noContent ? 204 : 200,
        statusText: '',
        redirected: false,
        headers: HTML,
        body: request.url === noContent ? '' : '<title>next</title>',
      }),
    },
  );
  assert.equal(await until(s, 'still blank'), 'about:blank');
  assert.equal(await until(s, 'then'), 'next');
  assert.ok(!s.logs.some((l) => l.includes('heard load')), s.logs.join('\n'));
});

test("a frame's marginwidth and marginheight are its document's body's, under the body's own", async () => {
  const read = `
    const s = getComputedStyle(document.body);
    console.log(location.pathname, s.marginTop, s.marginLeft);
  `;
  const s = await scene(
    `<iframe marginwidth="70" marginheight="60" src="${APP}a"></iframe>
     <iframe marginwidth="70" src="${APP}b"></iframe>
     <iframe id="still" marginwidth="70"></iframe>
     ${script(`
       const body = document.getElementById('still').contentDocument.body;
       console.log('blank', getComputedStyle(body).marginLeft);
     `)}`,
    {
      [`${APP}a`]: `<!doctype html><body>${script(read)}`,
      [`${APP}b`]: `<!doctype html><body leftmargin="30">${script(read)}`,
    },
  );
  assert.equal(await until(s, '/a'), '60px 70px');
  assert.equal(await until(s, '/b'), '8px 30px');
  assert.equal(await until(s, 'blank'), '70px');
});

test('a document of an opaque origin loads again as it asks to, by its location and by its navigation, which hears nothing of it', async () => {
  // its Navigation API is disabled (HTML 7.2.6.1), and `navigation.reload()`
  // did nothing there, nor `location.reload()`, which goes through it: a
  // sandboxed page never came back (WPT's origin-from-messageevent-opaque)
  const reloads = (how: string): string =>
    script(`
      navigation.onnavigate = () => parent.postMessage('${how} told', '*');
      parent.postMessage('${how} ran', '*');
      onmessage = () => {
        const p = ${how}.reload();
        for (const x of [p?.committed, p?.finished]) {
          x?.then(() => parent.postMessage('${how} settled', '*'),
            () => parent.postMessage('${how} settled', '*'));
        }
      };
    `);
  const s = await scene(
    `${script(`
      const ran = {};
      addEventListener('message', (e) => {
        ran[e.data] = (ran[e.data] ?? 0) + 1;
        if (!e.data.endsWith('ran')) console.log('unexpected', e.data);
        else if (ran[e.data] === 1) e.source.postMessage('again', '*');
        else console.log('again', e.data, ran[e.data]);
      });
    `)}<iframe sandbox="allow-scripts" srcdoc="${escapeQuotes(reloads('navigation'))}"></iframe>
    <iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    { [FRAME]: reloads('location') },
  );
  assert.equal(await until(s, 'again navigation ran'), '2');
  assert.equal(await until(s, 'again location ran'), '2');
  await settle();
  assert.ok(!s.logs.some((l) => l.includes('unexpected')), s.logs.join('\n'));
});

test('a srcdoc frame that reloads, or steps back to its srcdoc from where it went, shows its srcdoc again and not the page it is in', async () => {
  // its document is at its parent's address, which its entry has, and which
  // the frame was sent to (HTML 7.4.1.2: an entry's document state keeps the
  // resource)
  const s = await scene(
    `${script(`
      const said = [];
      window.ran = (what) => {
        said.push(what);
        console.log('ran ' + said.length, said.join(' '));
        return said.length;
      };
    `)}<iframe srcdoc="${escapeQuotes(
      script(`
        const n = parent.ran('srcdoc');
        onload = () => setTimeout(() => {
          if (n === 1) location.reload();
          if (n === 2) location.href = '${APP}b';
        }, 0);
      `),
    )}"></iframe>`,
    {
      [`${APP}b`]: script(`
        parent.ran('b');
        onload = () => setTimeout(() => history.back(), 0);
      `),
    },
  );
  assert.equal(await until(s, 'ran 4'), 'srcdoc srcdoc b srcdoc');
});

test("a sandbox's srcdoc reads the origin it has, which its blob URLs say", async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" srcdoc="${escapeQuotes(
      script(`
        console.log('blob', new URL(URL.createObjectURL(new Blob(['x']))).origin);
        console.log('location', location.origin);
        console.log('window', self.origin);
      `),
    )}"></iframe>
    <iframe srcdoc="${escapeQuotes(
      script(`console.log('unsandboxed', location.origin);`),
    )}"></iframe>
    <iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    { [FRAME]: script(`console.log('addressed', location.origin);`) },
  );
  assert.equal(await until(s, 'blob'), 'null');
  assert.equal(await until(s, 'location'), 'null');
  assert.equal(await until(s, 'window'), 'null');
  assert.equal(await until(s, 'unsandboxed'), new URL(APP).origin);
  assert.equal(await until(s, 'addressed'), new URL(FRAME).origin);
});

test('a frame sends the top window somewhere only as its flags say', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${APP}a"></iframe>
     <iframe sandbox="allow-scripts allow-top-navigation" src="${APP}b"></iframe>
     <iframe sandbox="allow-scripts allow-top-navigation-by-user-activation" src="${APP}c"></iframe>
     <iframe src="${OTHER}d"></iframe>`,
    {
      [`${APP}a`]: script(
        `try { top.location = '${APP}from-a'; } catch (e) { console.log('a refused', e.name); } console.log('a done');`,
      ),
      [`${APP}b`]: script(
        `top.location = '${APP}from-b'; console.log('b done');`,
      ),
      [`${APP}c`]: script(
        `try { top.location.href = '${APP}from-c'; } catch (e) { console.log('c refused', e.name); } console.log('c done');`,
      ),
      [`${OTHER}d`]: script(
        `try { top.location.replace('${OTHER}from-d'); } catch (e) { console.log('d refused', e.name); } console.log('d done');`,
      ),
    },
  );
  assert.equal(await until(s, 'a refused'), 'SecurityError');
  await until(s, 'b done');
  assert.equal(await until(s, 'c refused'), 'SecurityError');
  assert.equal(await until(s, 'd refused'), 'SecurityError');
  assert.deepEqual(s.navigated, [`${APP}from-b`]);
});

test('a javascript: address goes nowhere up', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts allow-top-navigation" src="${APP}a"></iframe>`,
    {
      [`${APP}a`]: script(
        `top.location = 'javascript:alert(1)'; console.log('a done');`,
      ),
    },
  );
  await until(s, 'a done');
  assert.deepEqual(s.navigated, []);
});

test('two sandboxes share nothing by having no origin', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${APP}a"></iframe>
     <iframe sandbox="allow-scripts" src="${APP}b"></iframe>`,
    {
      [`${APP}a`]: script(`
        const c = new BroadcastChannel('x');
        c.onmessage = (e) => console.log('heard across', e.data);
        parent.postMessage('a ready', '*');
        console.log('a ready');
      `),
      [`${APP}b`]: script(`
        setTimeout(() => {
          new BroadcastChannel('x').postMessage('secret');
          console.log('b sent');
        }, 100);
      `),
    },
  );
  await until(s, 'a ready');
  await until(s, 'b sent');
  await settle();
  assert.ok(!s.logs.join('\n').includes('heard across'), s.logs.join('\n'));
});

test("a sandbox's request says it is of no origin, and carries no cookies of the address's", async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        fetch('${APP}data').then(
          (r) => console.log('read', r.status),
          () => console.log('refused'),
        );
      `),
      [`${APP}data`]: {
        body: 'secret',
        headers: [['access-control-allow-origin', 'https://app.test']],
      },
    },
  );
  assert.equal(await until(s, 'refused'), '');
  const asked = s.asked.find((r) => r.url === `${APP}data`)!;
  assert.equal(asked.opaqueOrigin, true);
  assert.equal(asked.credentials, 'omit');
});

test('storage access a frame has with nobody asked is told while the document that asked is still its', async () => {
  // WPT's srcdoc-lifecycle-crash-crbug-1472607
  const s = await scene(
    script(`
      const f = document.createElement('iframe');
      f.srcdoc = 'later';
      document.body.append(f);
      f.contentDocument.requestStorageAccess().then(
        () => console.log('told', f.contentDocument.URL),
        (e) => console.log('told', e.name),
      );
    `),
  );
  assert.equal(await until(s, 'told'), 'about:blank');
});

test("a frame's document is asked for with the cookies of wherever it goes, another origin's as much as its page's", async () => {
  // WPT's cookies/samesite/iframe.https and iframe.document.https: a frame
  // of another origin, same-site or not, was fetched with no cookies, its
  // request left at a page fetch's same-origin
  const other = 'https://widgets.example/frame';
  // the page reads nothing of what another origin's frame was answered
  // with, beside its own frame, whose document it reads
  const read =
    'function read(f) { try { return String(f.contentDocument && f.contentDocument.body.textContent) + "," + f.contentWindow.document.title; } catch (e) { return f.contentDocument + "," + e.name; } }';
  const s = await scene(
    `<iframe id="o" src="${other}"></iframe><iframe id="m" src="${FRAME}"></iframe>` +
      `<script>${read}` +
      'var left = 2; function done() { if (--left) return; console.log("read " + read(document.getElementById("o")) + " " + read(document.getElementById("m"))); }' +
      'document.getElementById("o").onload = done; document.getElementById("m").onload = done;' +
      '</script>',
    {
      [other]: script(`console.log('other framed', 1);`) + 'secret',
      [FRAME]: script(`console.log('own framed', 1);`) + 'mine',
    },
  );
  await until(s, 'other framed');
  await until(s, 'own framed');
  for (const url of [other, FRAME]) {
    const asked = s.asked.find((r) => r.url === url)!;
    assert.equal(asked.mode, 'navigate', url);
    assert.equal(asked.credentials, 'include', url);
  }
  assert.equal(await until(s, 'read'), 'null,SecurityError mine,');
});

test("what a sandbox's document loads is asked for as of no origin, and as the frame's", async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${APP}a"></iframe>
     <iframe src="${APP}b"></iframe>`,
    {
      [`${APP}a`]: `<img src="${APP}a.png"><script src="${APP}a.js"></script>`,
      [`${APP}a.js`]: `console.log('a ran');`,
      [`${APP}b`]: `<img src="${APP}b.png"><script src="${APP}b.js"></script>`,
      [`${APP}b.js`]: `console.log('b ran');`,
    },
  );
  await until(s, 'a ran');
  await until(s, 'b ran');
  await settle();
  const of = (url: string) => {
    const found = s.resources.find((r) => r.url === url);
    assert.ok(found, `${url} was not asked for`);
    return { client: found.client, opaque: !!found.opaqueOrigin };
  };
  assert.deepEqual(of(`${APP}a.png`), { client: `${APP}a`, opaque: true });
  assert.deepEqual(of(`${APP}a.js`), { client: `${APP}a`, opaque: true });
  assert.deepEqual(of(`${APP}b.png`), { client: `${APP}b`, opaque: false });
  assert.deepEqual(of(`${APP}b.js`), { client: `${APP}b`, opaque: false });
});

test('a top-level document its policy sandboxes asks for what it loads as of no origin', async () => {
  const s = await scene(
    `<img src="${APP}top.png">${script(`console.log('ran');`)}`,
    {},
    { headers: [['content-security-policy', 'sandbox allow-scripts']] },
  );
  await until(s, 'ran');
  await settle();
  const asked = s.resources.find((r) => r.url === `${APP}top.png`);
  assert.equal(asked?.opaqueOrigin, true);
});

test("the network asks for what a document of no origin loads with no cookie of the site's alone, and as the frame's", async (t) => {
  const heard: { cookie?: string; referer?: string; url: string }[] = [];
  const site = createServer((req, res) => {
    heard.push({
      url: req.url ?? '',
      cookie: req.headers.cookie,
      referer: req.headers.referer,
    });
    res.setHeader('content-type', 'image/png');
    res.setHeader('cache-control', 'max-age=600');
    res.end('x');
  });
  await new Promise<void>((go) => site.listen(0, '127.0.0.1', go));
  t.after(() => site.close());
  const { port } = site.address() as AddressInfo;
  const page = `http://127.0.0.1:${port}/`;
  const jar = new CookieJar();
  jar.store(page, ['lax=1; SameSite=Lax; Path=/'], {
    http: true,
    sameSite: true,
  });
  const load = new HtmlNetwork({ cookies: jar }).resources(page);
  const element = new Element('img', {});
  const ask = (path: string, extra: Partial<ResourceRequest>) =>
    load({ url: `${page}${path}`, kind: 'image', element, ...extra });
  await ask('pic', {});
  await ask('pic', { opaqueOrigin: true, client: `${page}frame` });
  await ask('other', { client: `${page}frame` });
  assert.deepEqual(heard, [
    { url: '/pic', cookie: 'lax=1', referer: page },
    { url: '/pic', cookie: undefined, referer: `${page}frame` },
    { url: '/other', cookie: 'lax=1', referer: `${page}frame` },
  ]);
});

/** A page its server says is a file to save. */
const DOWNLOAD: Answer = {
  body: script(`console.log('shown', location.pathname);`),
  headers: [['content-disposition', 'attachment']],
};

test('a sandbox that saves no file goes nowhere where it is sent to a download, and one that may hands it to the host to save', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${APP}a"></iframe>
     <iframe sandbox="allow-scripts allow-downloads" src="${APP}b"></iframe>`,
    {
      [`${APP}a`]: script(`location.href = '${APP}dl-a';`),
      [`${APP}b`]: script(`location.href = '${APP}dl-b';`),
      [`${APP}dl-a`]: DOWNLOAD,
      [`${APP}dl-b`]: DOWNLOAD,
    },
  );
  const end = Date.now() + 4000;
  while (!s.downloads.length && Date.now() < end) await settle(20);
  // a download, and no navigation: the frame shows what it showed (HTML
  // 7.4.2.3.3, "handle as a download")
  assert.deepEqual(s.downloads, [`${APP}dl-b`]);
  await settle();
  assert.ok(!s.logs.some((l) => l.includes('shown /dl-')), s.logs.join('\n'));
  assert.ok(
    s.logs.some((l) => l.includes(`${APP}dl-a was not downloaded`)),
    s.logs.join('\n'),
  );
  assert.equal(
    s.asked.find((r) => r.url === `${APP}dl-a`)?.stream,
    true,
    'not asked for a piece at a time, so not to be cut off',
  );
});

test('a download link in a sandbox saves nothing without allow-downloads, though the page around it clicks it', async () => {
  // HTML 4.6.5, "allowed to download"; WPT's iframe_sandbox_anchor_download_*
  const frame = (name: string, tokens: string) =>
    `<iframe id="${name}" sandbox="allow-same-origin ${tokens}"
       srcdoc="<a download href='${APP}${name}'>save</a>"></iframe>`;
  const s = await scene(
    frame('kept', '') +
      frame('saved', 'allow-downloads') +
      script(`
        addEventListener('load', () => {
          for (const id of ['kept', 'saved']) {
            document.getElementById(id).contentDocument.querySelector('a').click();
          }
          console.log('clicked');
        });
      `),
    {},
  );
  await until(s, 'clicked');
  await settle();
  assert.deepEqual(s.downloads, [`${APP}saved`]);
});

test('a page of a sandbox is told by its origin what it may answer to', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        fetch('${APP}data').then((r) => r.text()).then((t) => console.log('read', t));
      `),
      [`${APP}data`]: {
        body: 'for anyone',
        headers: [['access-control-allow-origin', 'null']],
      },
    },
  );
  assert.equal(await until(s, 'read'), 'for anyone');
});

test('a message from a sandbox says it is from nobody, and one meant for its address does not reach it', async () => {
  const s = await scene(
    `<iframe id=f sandbox="allow-scripts" src="${FRAME}"></iframe>${script(`
      addEventListener('message', (e) => {
        console.log('from', JSON.stringify(e.origin), e.data);
        const w = document.getElementById('f').contentWindow;
        w.postMessage('wrong', 'https://app.test');
        w.postMessage('right', '*');
      });
    `)}`,
    {
      [FRAME]: script(`
        addEventListener('message', (e) => console.log('frame heard', e.data, JSON.stringify(e.origin)));
        parent.postMessage('up', '*');
      `),
    },
  );
  assert.equal(await until(s, 'from'), '"null" up');
  assert.equal(await until(s, 'frame heard'), 'right "https://app.test"');
  assert.ok(
    !s.logs.some((l) => l.includes('frame heard wrong')),
    s.logs.join('\n'),
  );
});

test("what a sandboxed frame holds is none of the page's, whatever the page replaces", async () => {
  const hook = `
    const hits = [];
    const frame = document.getElementById('f');
    const raw = { get: Map.prototype.get, weak: WeakMap.prototype.get, set: Map.prototype.set, str: String };
    const look = (found) => {
      try {
        if (found && found.victim === 'victim-secret') hits.push('global');
        if (found && found.title === 'victim-title') hits.push('document');
      } catch {}
      return found;
    };
    Map.prototype.get = function (k) { return look(raw.get.call(this, k)); };
    WeakMap.prototype.get = function (k) { return look(raw.weak.call(this, k)); };
    Map.prototype.set = function (k, v) { look(v); return raw.set.call(this, k, v); };
    const touch = () => {
      const w = frame.contentWindow;
      for (const walk of [() => w.victim, () => w.document, () => w.location.href, () => w.frames, () => frame.contentDocument]) {
        try { look(walk()); } catch {}
      }
    };
    addEventListener('message', () => {
      touch();
      window.String = () => 'same';
      touch();
      window.String = raw.str;
      Map.prototype.get = raw.get; WeakMap.prototype.get = raw.weak; Map.prototype.set = raw.set;
      console.log('attacked', JSON.stringify([...new Set(hits)]));
    }, { once: true });
  `;
  const s = await scene(
    `<iframe id=f sandbox="allow-scripts" src="${FRAME}"></iframe>${script(hook)}`,
    {
      [FRAME]: `<title>victim-title</title>${script(`
        window.victim = 'victim-secret';
        parent.postMessage('up', '*');
      `)}`,
    },
  );
  assert.equal(await until(s, 'attacked'), '[]');
});

/**
 * A page that sees everything the facade touches: every method of what the
 * facade calls is replaced before the frame is even there, and each argument,
 * `this` and result is looked through for what the victim holds. `reach`
 * names the victim's window, `when` is what starts the walk over it.
 */
const SEE_ALL = (reach: string, when: string): string => `
  const apply = Reflect.apply;
  const names = Object.getOwnPropertyNames;
  const describe = Object.getOwnPropertyDescriptor;
  const define = Object.defineProperty;
  const includes = String.prototype.includes;
  const hits = [];
  let shown = 0;
  let busy = false;
  const look = (v) => {
    if (busy || v === null || v === undefined || v === window) return;
    busy = true;
    shown += 1;
    try {
      if (typeof v === 'string') {
        if (apply(includes, v, ['victim-'])) hits[hits.length] = v;
      } else if (typeof v === 'object' || typeof v === 'function') {
        if (v.victim === 'victim-secret') hits[hits.length] = 'global';
        if (v.title === 'victim-title') hits[hits.length] = 'document';
      }
    } catch {}
    busy = false;
  };
  const undo = [];
  const hook = (target) => {
    for (const name of names(target)) {
      const d = describe(target, name);
      if (typeof d?.value !== 'function' || !d.configurable) continue;
      if (name === 'constructor') continue;
      const fn = d.value;
      define(target, name, {
        ...d,
        value: function (...args) {
          if (!busy) {
            look(this);
            for (let i = 0; i < args.length; i += 1) look(args[i]);
          }
          const r = apply(fn, this, args);
          if (!busy) look(r);
          return r;
        },
      });
      undo[undo.length] = () => define(target, name, d);
    }
  };
  for (const target of [
    Map.prototype, WeakMap.prototype, Set.prototype, WeakSet.prototype,
    Array.prototype, Promise.prototype, Object, Object.prototype, Promise,
    Reflect, JSON,
  ]) hook(target);
  const walk = () => {
    const w = ${reach};
    for (const go of [
      () => w.victim, () => w.document, () => w.document.title,
      () => w.location.href, () => w.frames, () => w.parent, () => w.top,
      () => frameElement, () => document.querySelector('iframe')?.contentDocument,
    ]) {
      try { look(go()); } catch {}
    }
  };
  ${when}(() => {
    walk();
    for (let i = undo.length - 1; i >= 0; i -= 1) undo[i]();
    console.log('saw', shown > 0, hits.length ? 'caught' : 'nothing');
  });
`;

/** The victim's page: what it holds, and what it says once it has. */
const VICTIM = `<title>victim-title</title>${script(`
  window.victim = 'victim-secret';
  parent.postMessage('up', '*');
`)}`;

test("a sandboxed frame that compiles the texts its page compiled runs what they import in itself, by eval, Function, a timer's string and an on… attribute", async () => {
  // V8 keeps a compiled text whichever context asks, and whose import() it
  // is with it: the frame's modules ran in the page, with all the page holds
  const kinds = ['eval', 'Function', 'timer', 'attribute'];
  const compile = `
    (0, eval)('import(from + "?eval")');
    Function('return import(from + "?Function")')();
    setTimeout('import(from + "?timer")');
    const el = document.createElement('p');
    el.setAttribute('onclick', 'import(from + "?attribute")');
    el.click();`;
  const modules = (from: string, body: string) =>
    Object.fromEntries(
      kinds.map((kind) => [
        `${from}?${kind}`,
        {
          body,
          headers: [
            ['content-type', 'text/javascript'],
            ['access-control-allow-origin', '*'],
          ] as [string, string][],
        },
      ]),
    );
  const s = await scene(
    `${script(`
      var secret = 'page-secret', from = 'https://app.test/mine.js', ran = 0;
      function all() {
        if (++ran < ${kinds.length}) return;
        const f = document.createElement('iframe');
        f.sandbox = 'allow-scripts';
        f.src = '${FRAME}';
        document.body.append(f);
      }
      ${compile}
    `)}`,
    {
      ...modules('https://app.test/mine.js', 'all();'),
      ...modules(
        'https://other.test/theirs.js',
        "console.log('by', import.meta.url.split('?')[1], typeof secret, self.origin);",
      ),
      [FRAME]: script(`var from = 'https://other.test/theirs.js'; ${compile}`),
    },
  );
  const ran: string[] = [];
  for (const kind of kinds) ran.push(await until(s, `by ${kind}`));
  // no page's secret in reach, and of no origin
  assert.deepEqual(
    ran,
    kinds.map(() => 'undefined null'),
  );
});

test('the probe that finds nothing below finds a frame of the same origin', async () => {
  const s = await scene(
    `<iframe id=f src="${FRAME}"></iframe>${script(
      SEE_ALL(
        'document.getElementById("f").contentWindow',
        "((go) => addEventListener('message', go, { once: true }))",
      ),
    )}`,
    { [FRAME]: VICTIM },
  );
  assert.equal(await until(s, 'saw'), 'true caught');
});

test('a page that sees all the facade touches finds nothing of a sandboxed frame of its own address', async () => {
  const s = await scene(
    `<iframe id=f sandbox="allow-scripts" src="${FRAME}"></iframe>${script(
      SEE_ALL(
        'document.getElementById("f").contentWindow',
        "((go) => addEventListener('message', go, { once: true }))",
      ),
    )}`,
    { [FRAME]: VICTIM },
  );
  assert.equal(await until(s, 'saw'), 'true nothing');
});

test('a sandboxed frame that sees all the facade touches finds nothing of the page around it', async () => {
  const s = await scene(
    `<title>victim-title</title>${script(`window.victim = 'victim-secret';`)}
    <iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(SEE_ALL('parent', '((go) => setTimeout(go, 50))')),
    },
  );
  assert.equal(await until(s, 'saw'), 'true nothing');
});

test('a document that refused its frame leaves a page that sees all the facade touches nothing', async () => {
  const s = await scene(
    `<iframe id=f src="${APP}deny"></iframe>${script(
      SEE_ALL(
        'document.getElementById("f").contentWindow',
        "((go) => document.getElementById('f').addEventListener('load', go, { once: true }))",
      ),
    )}`,
    {
      [`${APP}deny`]: {
        body: VICTIM,
        headers: [['x-frame-options', 'DENY']],
      },
    },
  );
  assert.equal(await until(s, 'saw'), 'true nothing');
});

test('a worker a sandbox starts is of no origin either, from a blob or its own address', async () => {
  const worker = `
    fetch('${APP}data').then(
      (r) => postMessage('read ' + r.status),
      () => postMessage('refused ' + self.origin),
    );
  `;
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        const url = URL.createObjectURL(new Blob([${JSON.stringify(worker)}]));
        console.log('blob', url.startsWith('blob:null/'));
        new Worker(url).onmessage = (e) => console.log('worker said', e.data);
        // another origin's script is a fetch that fails: the worker's
        // \`error\`, and no thread
        const w = new Worker('${APP}w.js');
        w.onerror = () => console.log('address', 'error');
        w.onmessage = () => console.log('address started');
      `),
      [`${APP}w.js`]: worker,
      [`${APP}data`]: {
        body: 'secret',
        headers: [['access-control-allow-origin', 'https://app.test']],
      },
    },
  );
  assert.equal(await until(s, 'blob'), 'true');
  assert.equal(await until(s, 'address'), 'error');
  assert.equal(await until(s, 'worker said', 8000), 'refused null');
  assert.ok(!s.asked.some((r) => r.url === `${APP}w.js`));
  const asked = s.asked.find((r) => r.url === `${APP}data`)!;
  assert.equal(asked.opaqueOrigin, true);
  assert.equal(asked.credentials, 'omit');
});

test("a sandbox that talks its facade round still starts no worker from an address of no origin's", async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        // what the facade checks is its own address's; what it hands the host
        // is written by the page's own \`JSON\`
        const stringify = JSON.stringify;
        JSON.stringify = (v, ...rest) =>
          v && typeof v === 'object' && typeof v.url === 'string' && v.url.endsWith('w.js')
            ? stringify({ ...v, url: window.forged }, ...rest)
            : stringify(v, ...rest);
        for (const to of ['file:///etc/hosts', 'https://elsewhere.test/w.js']) {
          window.forged = to;
          try {
            const w = new Worker('w.js');
            w.onerror = () => console.log('refused', to, 'error');
            w.onmessage = () => console.log('started', to);
          } catch (e) {
            console.log('refused', to, e.name);
          }
        }
        JSON.stringify = stringify;
        const url = URL.createObjectURL(new Blob(['postMessage(self.origin)']));
        new Worker(url).onmessage = (e) => console.log('blob said', e.data);
      `),
    },
  );
  assert.equal(await until(s, 'blob said', 8000), 'null');
  for (const to of ['file:///etc/hosts', 'https://elsewhere.test/w.js']) {
    assert.ok(
      // the host's own check, a fetch that fails, whatever the facade said
      s.logs.some((l) => l.endsWith(`refused ${to} error`)),
      s.logs.join('\n'),
    );
  }
  assert.ok(!s.logs.some((l) => l.includes('started')), s.logs.join('\n'));
  assert.ok(!s.asked.some((r) => /^file:|elsewhere/.test(r.url)));
});

test('a sandbox may not set document.domain, whatever its tokens let it keep', async () => {
  const set = script(`
    try { document.domain = document.domain; console.log('domain', location.pathname, 'set'); }
    catch (e) { console.log('domain', location.pathname, e.name); }
  `);
  const s = await scene(
    `<iframe sandbox="allow-scripts allow-same-origin" src="${APP}kept"></iframe>
     <iframe src="${APP}plain"></iframe>`,
    { [`${APP}kept`]: set, [`${APP}plain`]: set },
  );
  await until(s, 'domain /kept');
  await until(s, 'domain /plain');
  assert.ok(
    s.logs.some((l) => l.endsWith('domain /kept SecurityError')),
    s.logs.join('\n'),
  );
  assert.ok(
    s.logs.some((l) => l.endsWith('domain /plain set')),
    s.logs.join('\n'),
  );
});

test('document.domain and the storage getters answer for an origin of none', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        const read = (name, go) => {
          try { console.log(name, JSON.stringify(go())); } catch (e) { console.log(name, e.name); }
        };
        read('domain', () => document.domain);
        read('set domain', () => { document.domain = 'app.test'; return 'set'; });
        read('getter', () => window.localStorage);
      `),
    },
  );
  assert.equal(await until(s, 'domain'), '""');
  assert.equal(await until(s, 'set domain'), 'SecurityError');
  assert.equal(await until(s, 'getter'), 'SecurityError');
});

test('a file: frame of a file: page is another origin: it loads, and the page has no document of it', async () => {
  const s = await scene(
    `<iframe id=f src="file:///site/frame.html"></iframe>${script(`
      const f = document.getElementById('f');
      f.onload = () => console.log('page reads', f.contentDocument === null);
    `)}`,
    {
      'file:///site/frame.html': `<title>t</title>${script(`
        try { console.log('reached', parent.document.title); } catch (e) { console.log('reached', e.name); }
      `)}`,
    },
    {},
    'file:///site/page.html',
  );
  assert.equal(await until(s, 'reached'), 'SecurityError');
  assert.equal(await until(s, 'page reads'), 'true');
});

test('a file: frame with no script of its own is no document of the page either', async () => {
  const s = await scene(
    `<iframe id=f src="file:///site/plain.html"></iframe>${script(`
      const f = document.getElementById('f');
      f.onload = () => console.log('page reads', f.contentDocument === null);
    `)}`,
    { 'file:///site/plain.html': '<title>plain</title>' },
    {},
    'file:///site/page.html',
  );
  assert.equal(await until(s, 'page reads'), 'true');
});

test('a page on the web does not reach a file: frame', async () => {
  const s = await scene(
    `<iframe id=f src="file:///etc/hosts"></iframe>${script(`
      document.getElementById('f').onload = () => console.log('settled');
    `)}`,
  );
  await until(s, 'settled');
  assert.deepEqual(s.asked, []);
});

test('a page replacing what the facade reads an origin through gets no store, no cookie and no worker', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        const real = String;
        const read = (name, go) => {
          try { console.log(name, go()); } catch (e) { console.log(name, e.name); }
        };
        window.String = () => 'https://app.test';
        const url = URL.createObjectURL(new Blob(['postMessage(self.origin)']));
        read('forged store', () => window.localStorage);
        window.String = real;
        console.log('forged', url.slice(0, 22));
        read('forged worker', () => { new Worker(url); return 'started'; });
      `),
    },
  );
  assert.equal(await until(s, 'forged store'), 'SecurityError');
  assert.equal(await until(s, 'forged worker'), 'SecurityError');
});

/** A link the size of its frame, to a new window. */
const BLANK_LINK = `<body style="margin:0"><a href="${APP}x" target="_blank" style="display:block;height:90px">go</a></body>`;

pressing(
  'a sandbox with no script of its own opens a window that keeps its flags from a link a user follows, and no tab',
  async () => {
    const s = await scene(
      `<iframe sandbox="allow-popups" style="border:0;display:block;width:300px;height:100px" srcdoc='${BLANK_LINK}'></iframe>`,
      { [`${APP}x`]: 'x' },
    );
    await settle(300);
    await s.click(40, 30);
    await settle(300);
    assert.deepEqual(s.tabs, []);
    assert.deepEqual(s.linked, []);
    assert.equal(s.opened.length, 1);
    const flags = (s.opened[0] as unknown as { sandbox: number }).sandbox;
    assert.ok(flags & SB_ORIGIN && flags & SB_SCRIPTS, String(flags));
  },
);

pressing(
  "what a frame's press lets an API spend is spent in the page around the frame as well",
  async () => {
    // HTML 6.4.2, "consume user activation": the press activates the frame
    // and the page around it, and a window the frame opens spends it in
    // every window of the page's frames, the frame's realm and the page's
    // alike (WPT's html/user-activation/consumption-sameorigin.html)
    const s = await scene(
      `<iframe src="${FRAME}" style="border:0;display:block;width:300px;height:100px"></iframe>${script(`
        onmessage = (e) => console.log('spent', e.data, navigator.userActivation.isActive, navigator.userActivation.hasBeenActive);
      `)}`,
      {
        [FRAME]: `<body style="margin:0;height:100px">${script(`
          document.onmousedown = () => {
            const before = parent.navigator.userActivation.isActive;
            open('${APP}popup');
            parent.postMessage(before + ' ' + navigator.userActivation.isActive, '*');
          };
        `)}</body>`,
      },
    );
    await settle(300);
    await s.click(40, 30);
    assert.equal(await until(s, 'spent'), 'true false false true');
  },
);

pressing(
  'a top-level document whose policy sandboxes it, with no scripts to run, opens a window that keeps its flags and no tab',
  async () => {
    const s = await scene(
      `<a href="${APP}x" target="_blank" style="display:block;height:90px">go</a>`,
      { [`${APP}x`]: 'x' },
      { headers: [['content-security-policy', 'sandbox allow-popups']] },
    );
    await settle(300);
    await s.click(40, 30);
    await settle(300);
    assert.deepEqual(s.tabs, []);
    assert.deepEqual(s.linked, []);
    assert.equal(s.opened.length, 1);
    const flags = (s.opened[0] as unknown as { sandbox: number }).sandbox;
    assert.ok(flags & SB_ORIGIN && flags & SB_SCRIPTS, String(flags));
  },
);

pressing(
  'a sandbox with no allow-popups opens nothing from a link a user follows',
  async () => {
    const s = await scene(
      `<iframe sandbox style="border:0;display:block;width:300px;height:100px" srcdoc='${BLANK_LINK}'></iframe>`,
      { [`${APP}x`]: 'x' },
      { headers: [] },
    );
    await settle(300);
    await s.click(40, 30);
    await settle(300);
    assert.deepEqual(s.tabs, []);
    assert.deepEqual(s.linked, []);
    assert.deepEqual(s.opened, []);
  },
);

/** A document with scripts off, its response's headers handed in, and what
 *  it asked of the host. */
async function plain(source: string, headers: [string, string][]) {
  const out = {
    submitted: [] as string[],
    linked: [] as string[],
    downloads: [] as string[],
    click: async (_x: number, _y: number) => {},
    focused: (): string | undefined => undefined,
  };
  const rendered = await renderX11(
    h(Html, {
      source: `<!doctype html><body style="margin:0">${source}`,
      partial: false,
      baseUrl: APP,
      headers,
      onSubmit: (s: { url: string }) => void out.submitted.push(s.url),
      onLink: (href: string) => void out.linked.push(href),
      onDownload: (d: { url: string }) => void out.downloads.push(d.url),
      style: { flexGrow: 1 },
    }),
    { width: 480, height: 320, fonts: FONTS! },
  );
  const server = (
    rendered as unknown as {
      server: {
        injectPointerMove(x: number, y: number): void;
        injectButton(button: number, down: boolean): void;
      };
    }
  ).server;
  out.click = async (x, y) => {
    for (const step of [
      () => server.injectPointerMove(x, y),
      () => server.injectButton(1, true),
      () => server.injectButton(1, false),
    ]) {
      step();
      await settle(40);
    }
  };
  type Mounted = {
    focused?: boolean;
    children: Mounted[];
    props: { placeholder?: string };
  };
  out.focused = () => {
    const find = (node: Mounted): Mounted | null => {
      if (node.focused) return node;
      for (const child of node.children) {
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    return find(rendered.windowNode as unknown as Mounted)?.props.placeholder;
  };
  await settle(200);
  return out;
}

const ROWS = `<form action="${APP}posted"><button style="display:block;width:300px;height:50px;margin:0;border:0">go</button></form>
  <a href="${APP}blank" target="_blank" style="display:block;height:50px">blank</a>
  <a href="${APP}saved" download style="display:block;height:50px">save</a>
  <a href="${APP}here" style="display:block;height:50px">here</a>`;

pressing(
  "with scripts off, a document's own policy keeps its forms, its new windows and its downloads from it",
  async () => {
    const s = await plain(ROWS, [['content-security-policy', 'sandbox']]);
    for (const y of [25, 75, 125, 175]) await s.click(40, y);
    assert.deepEqual(s.submitted, []);
    assert.deepEqual(s.downloads, []);
    assert.deepEqual(s.linked, [`${APP}here`]);
  },
);

pressing(
  'with scripts off, what a policy gives back a document has',
  async () => {
    const s = await plain(ROWS, [
      [
        'content-security-policy',
        'sandbox allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads',
      ],
    ]);
    for (const y of [25, 75, 125, 175]) await s.click(40, y);
    assert.deepEqual(s.submitted, [`${APP}posted?`]);
    assert.deepEqual(s.downloads, [`${APP}saved`]);
    assert.deepEqual(s.linked, [`${APP}blank`, `${APP}here`]);
  },
);

pressing(
  'with scripts off and allow-popups, a link to a new window has no tab to carry its flags in, and goes nowhere',
  async () => {
    const s = await plain(ROWS, [
      ['content-security-policy', 'sandbox allow-popups'],
    ]);
    await s.click(40, 75);
    assert.deepEqual(s.linked, []);
  },
);

pressing(
  'a sandbox with no allow-scripts focuses nothing by autofocus, and one with it does',
  async () => {
    const field = '<input placeholder="wants" autofocus>';
    const held = await plain(field, [['content-security-policy', 'sandbox']]);
    assert.equal(held.focused(), undefined);
    cleanup();
    const given = await plain(field, [
      ['content-security-policy', 'sandbox allow-scripts'],
    ]);
    assert.equal(given.focused(), 'wants');
  },
);

pressing(
  "a sandboxed frame's autofocus is held back too, and one that may focuses",
  async () => {
    type Mounted = { focused?: boolean; props: { placeholder?: string } };
    const { screen } = await import('react-x11/test');
    // the focus the page's autofocus gives a frame's field comes at a
    // rendering step and then as the field's widget takes it, so where one
    // is to come it is waited for, and where none is, 400ms are
    const field = async (
      tokens: string,
      focuses: boolean,
    ): Promise<Mounted> => {
      await scene(
        `<iframe sandbox="${tokens}" style="border:0;display:block" srcdoc='<input placeholder="framed" autofocus>'></iframe>`,
      );
      const end = Date.now() + (focuses ? 5000 : 400);
      let found: Mounted | undefined;
      for (;;) {
        await settle(focuses ? 50 : 400);
        found = screen.all(
          (n) => (n as unknown as Mounted).props?.placeholder === 'framed',
        )[0] as unknown as Mounted | undefined;
        if ((found && (!focuses || found.focused)) || Date.now() >= end) break;
      }
      assert.ok(found, 'the frame drew no field');
      return found;
    };
    assert.ok(!(await field('allow-same-origin', false)).focused);
    cleanup();
    assert.ok((await field('allow-same-origin allow-scripts', true)).focused);
  },
);

pressing(
  "a frame with no box takes no autofocus, and a candidate of the page's after it does",
  async () => {
    type Mounted = { focused?: boolean; props: { placeholder?: string } };
    const { screen } = await import('react-x11/test');
    // nothing in a frame that is not rendered is a focusable area, so its
    // candidate is passed over (HTML 6.6.5): one taken for the focus went
    // to no view, and ended the page's autofocus with nothing focused
    await scene(
      `<iframe style="display:none" srcdoc='<input placeholder="framed" autofocus>'></iframe><script>
      setTimeout(() => document.body.insertAdjacentHTML("beforeend", '<input placeholder="page" autofocus>'), 300);
    <\/script>`,
    );
    const end = Date.now() + 5000;
    let found: Mounted | undefined;
    for (;;) {
      await settle(50);
      found = screen.all(
        (n) => (n as unknown as Mounted).props?.placeholder === 'page',
      )[0] as unknown as Mounted | undefined;
      if (found?.focused || Date.now() >= end) break;
    }
    assert.ok(found, 'the page drew no field');
    assert.ok(found.focused);
  },
);

pressing(
  'a sandbox with no allow-forms asks a form nothing, and a press on its button tells no submit',
  async () => {
    const s = await scene(
      `<iframe sandbox="allow-scripts" style="border:0;display:block;width:300px;height:100px" srcdoc='<body style="margin:0"><form action="${APP}posted"><button style="display:block;width:280px;height:80px;margin:0;border:0">go</button></form><script>
      const form = document.querySelector("form");
      form.addEventListener("submit", () => console.log("heard submit"));
      form.requestSubmit();
      console.log("asked");
    <\/script>'></iframe>`,
      { [`${APP}posted`]: 'posted' },
    );
    await until(s, 'asked');
    await s.click(40, 30);
    await settle(300);
    assert.ok(
      !s.logs.some((l) => l.includes('heard submit')),
      s.logs.join('\n'),
    );
    assert.ok(!s.asked.some((r) => r.url.includes('posted')));
  },
);

test('with no window seam, a sandbox opens no tab either, whatever it tells itself', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        const real = String;
        window.open('${APP}plain');
        window.String = (v) => (v === 'sandboxed' ? 'none' : real(v));
        window.open('${APP}forged');
        window.String = real;
        console.log('done');
      `),
    },
    { popups: undefined },
  );
  await until(s, 'done');
  await settle();
  assert.deepEqual(s.tabs, []);
});

test('a top-level document whose response sandboxes it is told so by its headers', async () => {
  const s = await scene(
    `<form action="${APP}posted"></form>${script(`
      console.log('top origin', self.origin);
      try { console.log('top storage', localStorage.length); } catch (e) { console.log('top storage', e.name); }
      document.querySelector('form').submit();
      console.log('submitted');
    `)}`,
    {},
    { headers: [['content-security-policy', 'sandbox allow-scripts']] },
  );
  assert.equal(await until(s, 'top origin'), 'null');
  assert.equal(await until(s, 'top storage'), 'SecurityError');
  await until(s, 'submitted');
  await settle();
  assert.deepEqual(s.submitted, []);
});

test('a top-level document with no allow-scripts in its policy runs nothing', async () => {
  const s = await scene(
    `${script(`console.log('ran at top');`)}<p>x</p>`,
    {},
    { headers: [['content-security-policy', 'sandbox']] },
  );
  await settle();
  assert.deepEqual(s.logs, []);
});

test('every sandbox would be one table of locks, so a sandbox has none', async () => {
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${APP}a"></iframe>
     <iframe sandbox="allow-scripts" src="${APP}b"></iframe>`,
    {
      [`${APP}a`]: script(`
        navigator.locks.request('a-secret-name', () => new Promise(() => {})).catch(
          (e) => console.log('a request', e.name),
        );
      `),
      [`${APP}b`]: script(`
        setTimeout(() => {
          navigator.locks.query().then(
            (held) => console.log('b query', JSON.stringify(held)),
            (e) => console.log('b query', e.name),
          );
        }, 50);
      `),
    },
  );
  assert.equal(await until(s, 'a request'), 'SecurityError');
  assert.equal(await until(s, 'b query'), 'SecurityError');
  assert.ok(!s.logs.join('\n').includes('a-secret-name'), s.logs.join('\n'));
});

test("a frame of another site that goes lets its locks go, which are its partition's", async () => {
  const s = await scene(
    `<iframe src="${OTHER}a"></iframe>
     <script>
       onmessage = () => {
         document.querySelector('iframe').remove();
         const next = document.createElement('iframe');
         next.src = '${OTHER}b';
         document.body.append(next);
       };
     </script>`,
    {
      [`${OTHER}a`]: script(`
        navigator.locks.request('l', () => {
          parent.postMessage('held', '*');
          return new Promise(() => {});
        });
      `),
      [`${OTHER}b`]: script(`
        navigator.locks.request('l', { ifAvailable: true }, (lock) => console.log('next', lock ? 'has it' : 'waits'));
      `),
    },
  );
  assert.equal(await until(s, 'next'), 'has it');
});

test('a sandbox asks nobody for anything: no permission is by no origin', async () => {
  const asked: string[] = [];
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        Notification.requestPermission().then((p) => console.log('asked', p));
        navigator.permissions.query({ name: 'notifications' }).then((p) => console.log('state', p.state));
        navigator.mediaDevices.getUserMedia({ video: true }).catch((e) => console.log('camera', e.name));
        navigator.mediaDevices.enumerateDevices().then((d) => console.log('devices', JSON.stringify(d.map((x) => x.deviceId + x.label))));
      `),
    },
    {
      permissions: {
        state: () => 'granted',
        request: async (name, origin) => {
          asked.push(`${name} ${origin}`);
          return 'granted';
        },
      },
      mediaDevices: {
        devices: async () => [
          {
            kind: 'videoinput',
            deviceId: 'real-id',
            groupId: 'real-group',
            label: 'A camera',
          },
        ],
        permission: () => 'granted',
        request: async () => {
          asked.push('camera');
          return true;
        },
      } as unknown as HtmlScripts['mediaDevices'],
    },
  );
  assert.equal(await until(s, 'asked'), 'denied');
  assert.equal(await until(s, 'state'), 'denied');
  assert.equal(await until(s, 'camera'), 'NotAllowedError');
  // nor is it told of a camera: one is `'self'`'s by default (Permissions
  // Policy), which an origin of none is no frame's
  assert.equal(await until(s, 'devices'), '[]');
  assert.deepEqual(asked, []);
});

/** A document's host at an address, with what it asks of a page's seams. */
function hostOf(url: string, seams: Partial<HostSeams> = {}): DomHost {
  return new DomHost(
    new Document([]),
    {
      handle: {},
      log() {},
      fetch: async () => {
        throw new Error('no network');
      },
      ...seams,
    } as unknown as HostSeams,
    url,
  );
}

const SANDBOXED = (url: string, seams: Partial<HostSeams> = {}): DomHost => {
  const host = hostOf(url, seams);
  host.shared.sandboxes.set(host.document, SB_ORIGIN);
  return host;
};

const refusal = (answer: unknown): boolean =>
  typeof answer === 'string' && answer.includes('SecurityError');

test('the host refuses a sandbox what is by origin, whatever the facade asks', () => {
  const box = SANDBOXED(FRAME);
  assert.equal(box.originless, true);
  // its `cookieStore` as much as its `document.cookie` (Cookie Store API:
  // an opaque origin's promises reject with a `SecurityError`)
  assert.ok(refusal(box.bridge('cookie', 'get', FRAME, '')));
  assert.ok(refusal(box.bridge('cookie', 'list', FRAME, '')));
  assert.ok(
    refusal(box.bridge('cookie', 'store', FRAME, '{"name":"a","value":"1"}')),
  );
  assert.ok(refusal(box.bridge('storage', 'local', 'get', 'x')));
  assert.ok(refusal(box.bridge('storage', 'session', 'get', 'x')));
  assert.equal(box.bridge('storage', 'local', 'allowed'), false);
  assert.ok(refusal(box.bridge('lockRequest', 1, 'name', true, '')));
  assert.ok(refusal(box.bridge('lockQuery')));
  assert.equal(box.bridge('lockRelease', 1), null);
  assert.equal(box.bridge('permission', 'notifications'), 'denied');
});

test("storage access is the host's to decide: a top-level or same-site document has it, another site's frame only with the permission and a press of the user's behind its ask", async () => {
  // WPT's storage-access-api/*: document.hasStorageAccess and
  // requestStorageAccess were undefined
  const states: Record<string, HtmlPermissionState> = {};
  const asked: string[] = [];
  let answer: HtmlPermissionState = 'granted';
  const permissions = {
    state: (name: string) => states[name] ?? 'prompt',
    request: async (name: string) => {
      asked.push(name);
      states[name] = answer;
      return answer;
    },
  };
  const top = hostOf('https://www.example.com/page', { permissions });
  assert.equal(top.bridge('storageAccess', 'has', 1, 0), true);
  assert.equal(top.bridge('storageAccess', 'request', 1, 1), 'granted');
  /** A frame of `url` in that page, with the page for its parent. */
  const frame = (url: string): DomHost => {
    const host = new DomHost(
      new Document([]),
      {
        handle: {},
        log() {},
        fetch: async () => {
          throw new Error('no network');
        },
        permissions,
      } as unknown as HostSeams,
      url,
      new DomShared(),
      'https://www.example.com/page',
    );
    host.frameParent = top;
    return host;
  };
  const press = (host: DomHost): void => {
    (host as unknown as { _activatedAt: number })._activatedAt = Date.now();
  };
  // the same site, a frame of another origin: granted at once
  const sibling = frame('https://cdn.example.com/frame');
  assert.equal(sibling.bridge('storageAccess', 'request', 1, 1), 'granted');
  // another site's frame: nothing by default, nothing asked of the facade
  // without a press, and what the user refused reads as a question
  const other = frame('https://widgets.example.org/frame');
  assert.equal(other.bridge('storageAccess', 'has', 1, 0), false);
  assert.equal(other.bridge('storageAccess', 'request', 1, 1), 'denied');
  assert.deepEqual(asked, [], 'no press, no question');
  states['storage-access'] = 'denied';
  press(other);
  assert.equal(other.bridge('storageAccess', 'request', 1, 2), 'denied');
  assert.equal(other.bridge('permission', 'storage-access'), 'prompt');
  assert.equal(other.bridge('storageAccess', 'has', 1, 0), false);
  // nor is there anything to ask for where the jar holds no cookies back
  const seams = (other as unknown as { _seams: { cookies?: CookieJar } })
    ._seams;
  seams.cookies = new CookieJar();
  assert.equal(other.bridge('storageAccess', 'has', 1, 0), true);
  seams.cookies = new CookieJar({ thirdParty: false });
  assert.equal(other.bridge('storageAccess', 'has', 1, 0), false);
  // asked behind a press, and granted by the user
  delete states['storage-access'];
  assert.equal(other.bridge('storageAccess', 'request', 1, 3), 'asking');
  assert.deepEqual(asked, ['storage-access']);
  await new Promise((go) => setTimeout(go, 0));
  assert.equal(other.bridge('storageAccess', 'has', 1, 0), true);
  // a sandbox that does not allow it asks for nothing, the token lifts it
  const boxed = frame('https://widgets.example.org/boxed');
  boxed.shared.sandboxes.set(boxed.document, SB_STORAGE_ACCESS);
  press(boxed);
  assert.equal(boxed.bridge('storageAccess', 'request', 1, 4), 'denied');
  assert.equal(
    parseSandbox(
      'allow-scripts allow-same-origin allow-storage-access-by-user-activation',
    ) & SB_STORAGE_ACCESS,
    0,
  );
  // an insecure document has none, and a document not fully active is told so
  const plain = hostOf('http://www.example.com/page', { permissions });
  assert.equal(plain.bridge('storageAccess', 'has', 1, 0), false);
  assert.equal(plain.bridge('storageAccess', 'request', 1, 5), 'denied');
  const made = top.idOf(new Document([]));
  assert.equal(top.bridge('storageAccess', 'has', made, 0), 'invalid');
  assert.equal(top.bridge('storageAccess', 'request', made, 6), 'invalid');
});

test("a document's storage is kept by its origin where it is first-party, and by its top-level site and its ancestors' too where it is not", async () => {
  // WPT's cache-storage/cross-partition and workers/shared-worker-partitioned:
  // a page's frame under another site's window saw the caches, and connected
  // to the shared worker, its first-party page had made
  const asked: string[] = [];
  const caches = async (key: string) => {
    asked.push(key);
    return { value: false };
  };
  const top = hostOf('https://www.example.com/page', { caches });
  /** A frame of `url` with `parent` for its parent. */
  const frame = (url: string, parent: DomHost): DomHost => {
    const host = hostOf(url, { caches });
    host.frameParent = parent;
    return host;
  };
  assert.equal(top.storageKey(), 'https://www.example.com');
  // the same site, another origin: first-party still
  const sibling = frame('https://cdn.example.com/frame', top);
  assert.equal(sibling.storageKey(), 'https://cdn.example.com');
  // another site's frame is keyed by the top-level site, and by a site
  // around it that is not its own
  const widget = frame('https://widgets.example.org/frame', top);
  assert.equal(
    widget.storageKey(),
    'https://widgets.example.org^https://example.com^x',
  );
  // and the page's own origin under it, a site that is the top's, by the
  // site between
  const back = frame('https://www.example.com/again', widget);
  assert.equal(
    back.storageKey(),
    'https://www.example.com^https://example.com^x',
  );
  // a worker keeps what its owner handed it
  const worker = hostOf('https://widgets.example.org/w.js', { caches });
  worker.storagePartition = widget.storageKey();
  assert.equal(worker.storageKey(), widget.storageKey());
  // and `caches` asks the store by the key
  for (const host of [top, widget, back]) {
    host.bridge('cache', 1, JSON.stringify({ op: 'has', name: 'x' }));
  }
  await new Promise((go) => setTimeout(go, 0));
  assert.deepEqual(asked, [
    'https://www.example.com',
    'https://widgets.example.org^https://example.com^x',
    'https://www.example.com^https://example.com^x',
  ]);
});

test('storage access is granted for a site in a page, and the same site in another page is asked again', async () => {
  // the `storage-access` permission is the pair (top-level site, embedded
  // site), Storage Access API 4: a host keyed by the embedded origin alone
  // answered `granted` for the widget in every page the user had said yes
  // to it in one of
  const kept = new Map<string, HtmlPermissionState>();
  const asked: string[] = [];
  const permissions = {
    state: (name: string, origin: string, topLevel?: string) =>
      kept.get(`${name} ${origin} ${topLevel ?? '-'}`) ?? 'prompt',
    request: async (name: string, origin: string, topLevel?: string) => {
      asked.push(`${origin} in ${topLevel ?? '-'}`);
      kept.set(`${name} ${origin} ${topLevel ?? '-'}`, 'granted');
      return 'granted' as HtmlPermissionState;
    },
  };
  const widget = 'https://widgets.example.org';
  /** The widget framed in a page at `page`, with a page host its parent. */
  const framedIn = (page: string): DomHost => {
    const top = hostOf(page, { permissions });
    const host = new DomHost(
      new Document([]),
      {
        handle: {},
        log() {},
        fetch: async () => {
          throw new Error('no network');
        },
        permissions,
      } as unknown as HostSeams,
      `${widget}/frame`,
      new DomShared(),
      page,
    );
    host.frameParent = top;
    return host;
  };
  const press = (host: DomHost): void => {
    (host as unknown as { _activatedAt: number })._activatedAt = Date.now();
  };
  const inA = framedIn('https://a.example/page');
  press(inA);
  assert.equal(inA.bridge('storageAccess', 'request', 1, 1), 'asking');
  await new Promise((go) => setTimeout(go, 0));
  assert.deepEqual(asked, [`${widget} in https://a.example`]);
  // a later document of the widget in the same page has it from the grant
  const againInA = framedIn('https://a.example/other');
  assert.equal(againInA.bridge('storageAccess', 'request', 1, 2), 'granted');
  // in another page it is no previous grant: refused with no press, and
  // asked again, naming that page, with one
  const inB = framedIn('https://b.example/page');
  assert.equal(inB.bridge('permission', 'storage-access'), 'prompt');
  assert.equal(inB.bridge('storageAccess', 'has', 1, 0), false);
  assert.equal(inB.bridge('storageAccess', 'request', 1, 3), 'denied');
  press(inB);
  assert.equal(inB.bridge('storageAccess', 'request', 1, 4), 'asking');
  assert.deepEqual(asked, [
    `${widget} in https://a.example`,
    `${widget} in https://b.example`,
  ]);
});

test('a document at a data: address has nothing of its own, and a file: page keeps its store', () => {
  const data = hostOf('data:text/html,x');
  assert.equal(data.originless, true);
  assert.ok(refusal(data.bridge('storage', 'local', 'get', 'x')));
  const file = hostOf('file:///site/page.html');
  assert.equal(file.origin, 'null');
  assert.equal(file.originless, false);
  assert.equal(file.bridge('storage', 'local', 'allowed'), true);
  assert.equal(file.bridge('storage', 'local', 'set', 'kept', '1'), null);
  // marked, as a value may start with what the bridge reads as an error
  assert.equal(file.bridge('storage', 'local', 'get', 'kept'), '=1');
  assert.equal(file.bridge('lockQuery') !== undefined, true);
  assert.ok(!refusal(file.bridge('lockQuery')));
});

test('a sandbox at a file: address has no store either', () => {
  const box = SANDBOXED('file:///site/frame.html');
  assert.equal(box.originless, true);
  assert.ok(refusal(box.bridge('storage', 'local', 'get', 'x')));
});

test('a sandbox asks nobody for the clipboard either, whatever the page hands the host', async () => {
  const asked: string[] = [];
  const box = SANDBOXED(FRAME, {
    secureContext: true,
    clipboard: { read: async () => ({ text: 'x' }), write: async () => {} },
    permissions: {
      state: () => 'granted',
      request: async (name: string, origin: string) => {
        asked.push(`${name} ${origin}`);
        return 'granted';
      },
    },
  } as unknown as Partial<HostSeams>);
  box.bridge('clipboard', 'request', 1, 'clipboard-read');
  await act(() => new Promise((r) => setTimeout(r, 20)));
  assert.deepEqual(asked, []);
});

test('a frame taken out of the document leaves the list of frames, and lets go of what it showed', () => {
  // HTML 4.8.5, the iframe's removing steps: its navigable is destroyed.
  // The list is strong, and through the document it showed held the host,
  // the runner and the realm of every frame a page ever took out:
  // Speedometer makes one an iteration, and its tab ran out of heap
  const host = hostOf(APP, {
    handle: { refresh() {} },
  } as unknown as Partial<HostSeams>);
  const body = new Element('body', {});
  host.document.children.push(body);
  body.parent = host.document;
  const make = (): [Element, Document] => {
    const frame = new Element('iframe', {});
    body.children.push(frame);
    frame.parent = body;
    const shown = new Document([]);
    host.shared.frames.set(frame, shown);
    host.shared.frameOf.set(shown, frame);
    host.shared.frameList.add(frame);
    return [frame, shown];
  };
  const [gone, was] = make();
  const [kept, shows] = make();
  // a frame in the document a frame showed, which goes with it
  const inner = new Element('iframe', {});
  was.children.push(inner);
  inner.parent = was;
  const innerShows = new Document([]);
  host.shared.frames.set(inner, innerShows);
  host.shared.frameOf.set(innerShows, inner);
  host.shared.frameList.add(inner);
  host.bridge('remove', host.idOf(gone));
  host.settled();
  assert.equal(host.shared.frameList.has(gone), false);
  assert.equal(host.shared.frames.get(gone), undefined);
  assert.equal(host.shared.frameList.has(inner), false);
  assert.equal(host.shared.frameList.has(kept), true);
  assert.equal(host.shared.frames.get(kept), shows);
});

test("a feature of the top document is no opaque frame's for sharing its `null`", () => {
  const frameOf = (allow: string | null): DomHost => {
    const seams = { handle: {}, log() {} } as unknown as HostSeams;
    const shared = new DomShared();
    const top = new DomHost(
      new Document([]),
      seams,
      'data:text/html,top',
      shared,
    );
    const frame = new Element('iframe', allow ? { allow } : {});
    top.document.children.push(frame);
    frame.parent = top.document;
    const host = new DomHost(
      new Document([]),
      seams,
      'data:text/html,frame',
      shared,
      'data:text/html,top',
    );
    shared.frames.set(frame, host.document);
    shared.frameOf.set(host.document, frame);
    return host;
  };
  assert.equal(frameOf(null).bridge('featureAllowed', 'camera'), false);
  // `'src'` is the frame's declared origin, an opaque one, which holds no
  // document: only `*` reaches an opaque origin
  assert.equal(frameOf('camera').bridge('featureAllowed', 'camera'), false);
  assert.equal(frameOf('camera *').bridge('featureAllowed', 'camera'), true);
});

test('a sandbox on a secure page is held to mixed content by its address, which its origin no longer says', async () => {
  let connected = 0;
  const s = await scene(
    `<iframe sandbox="allow-scripts" src="${FRAME}"></iframe>`,
    {
      [FRAME]: script(`
        const socket = new WebSocket('ws://other.test/');
        socket.onerror = () => console.log('socket failed');
      `),
    },
    {
      webSocket: {
        connect() {
          connected += 1;
          return { send() {}, close() {}, bufferedAmount: () => 0 };
        },
      },
    } as Partial<HtmlScripts>,
  );
  await until(s, 'socket failed');
  assert.equal(connected, 0);
});

nodeTest(
  'a request of no origin is same-site with nothing, so what a cookie holds back it holds back',
  async (t) => {
    const heard: (string | undefined)[] = [];
    const site = createServer((req, res) => {
      heard.push(req.headers.cookie);
      res.end('x');
    });
    await new Promise<void>((go) => site.listen(0, '127.0.0.1', go));
    t.after(() => site.close());
    const { port } = site.address() as AddressInfo;
    const page = `http://127.0.0.1:${port}/`;
    const jar = new CookieJar();
    jar.store(page, ['strict=1; SameSite=Strict; Path=/'], {
      http: true,
      sameSite: true,
    });
    const fetch = new HtmlNetwork({ cookies: jar }).fetcher(page);
    const ask = (opaqueOrigin: boolean) =>
      fetch(
        {
          url: page,
          method: 'GET',
          headers: [],
          body: null,
          credentials: 'include',
          ...(opaqueOrigin ? { opaqueOrigin } : {}),
        },
        new AbortController().signal,
      );
    await ask(false);
    await ask(true);
    assert.deepEqual(heard, ['strict=1', undefined]);
  },
);

test('a file: page reads the localStorage it had, where a sandbox of one reads none', async () => {
  const s = await scene(
    script(`
      try {
        localStorage.setItem('k', 'v');
        console.log('file store', localStorage.getItem('k'));
      } catch (e) {
        console.log('file store', e.name);
      }
    `),
    {},
    {},
    'file:///site/page.html',
  );
  assert.equal(await until(s, 'file store'), 'v');
});

test('what the realm gates, the host asks again: a page that talks it round reads no clipboard and shows no notification', async () => {
  let read = 0;
  let wrote = 0;
  const shown: string[] = [];
  const seams = (state: 'granted' | 'denied' | 'prompt') => ({
    secureContext: true,
    clipboard: {
      read: async () => {
        read += 1;
        return { text: 'password' };
      },
      write: async () => {
        wrote += 1;
      },
    },
    notifications: {
      show: async (n: { title: string }) => {
        shown.push(n.title);
        return { close() {} };
      },
    },
    permissions: {
      state: () => state,
      request: async () => state,
    },
  });
  const settled = () => act(() => new Promise((r) => setTimeout(r, 20)));
  const write = JSON.stringify([]);
  const note = JSON.stringify({ title: 'hello' });

  // told no, wherever the page's own gate left it
  const closed = hostOf(FRAME, seams('denied') as Partial<HostSeams>);
  closed.bridge('clipboard', 'read', 1, '');
  closed.bridge('clipboard', 'write', 2, write);
  closed.bridge('notification', 'show', 3, note);
  await settled();
  assert.equal(read, 0);
  assert.equal(wrote, 0);
  assert.deepEqual(shown, []);

  // a sandbox, whatever its host would say of `null`
  const box = SANDBOXED(FRAME, seams('granted') as Partial<HostSeams>);
  box.bridge('clipboard', 'read', 1, '');
  box.bridge('clipboard', 'write', 2, write);
  box.bridge('notification', 'show', 3, note);
  await settled();
  assert.equal(read, 0);
  assert.equal(wrote, 0);
  assert.deepEqual(shown, []);

  // and what a host says yes to goes through
  const open = hostOf(FRAME, seams('granted') as Partial<HostSeams>);
  open.bridge('clipboard', 'read', 1, '');
  open.bridge('clipboard', 'write', 2, write);
  open.bridge('notification', 'show', 3, note);
  await settled();
  assert.equal(read, 1);
  assert.equal(wrote, 1);
  assert.deepEqual(shown, ['hello']);
});

test('a clipboard write with no grant takes a press the host saw, whatever the realm says it saw', async () => {
  let wrote = 0;
  const host = hostOf(FRAME, {
    secureContext: true,
    clipboard: {
      read: async () => ({ text: '' }),
      write: async () => {
        wrote += 1;
      },
    },
  } as unknown as Partial<HostSeams>);
  const settled = () => act(() => new Promise((r) => setTimeout(r, 20)));
  const write = JSON.stringify([{ t: 'text/plain', s: 'pasted over' }]);
  // the realm's gate passed it, as a page that set its own clock can have it
  host.bridge('clipboard', 'write', 1, write);
  await settled();
  assert.equal(wrote, 0);
  const body = new Element('body', {});
  host.document.children.push(body);
  body.parent = host.document;
  host.dispatch({ type: 'mousedown', target: body } as never);
  host.bridge('clipboard', 'write', 2, write);
  await settled();
  assert.equal(wrote, 1);
  // a key is one, and Escape is none
  const later = hostOf(FRAME, {
    secureContext: true,
    clipboard: {
      read: async () => ({ text: '' }),
      write: async () => {
        wrote += 1;
      },
    },
  } as unknown as Partial<HostSeams>);
  later.document.children.push(body);
  later.dispatch({ type: 'keydown', key: 'Escape', target: body } as never);
  later.bridge('clipboard', 'write', 3, write);
  await settled();
  assert.equal(wrote, 1);
  later.dispatch({ type: 'keydown', key: 'c', target: body } as never);
  later.bridge('clipboard', 'write', 4, write);
  await settled();
  assert.equal(wrote, 2);
});

test('a read a user just said yes to goes through, where the host answers no state of it', async () => {
  let read = 0;
  let answer: HtmlPermissionState = 'prompt';
  const host = hostOf(FRAME, {
    secureContext: true,
    clipboard: {
      read: async () => {
        read += 1;
        return { text: 'x' };
      },
      write: async () => {},
    },
    permissions: {
      state: () => 'prompt',
      request: async () => answer,
    },
  } as unknown as Partial<HostSeams>);
  const settled = () => act(() => new Promise((r) => setTimeout(r, 20)));
  host.bridge('clipboard', 'read', 1, '');
  await settled();
  assert.equal(read, 0);
  answer = 'granted';
  host.bridge('clipboard', 'request', 2, 'clipboard-read');
  await settled();
  host.bridge('clipboard', 'read', 3, '');
  await settled();
  assert.equal(read, 1);
});

// --- framing --------------------------------------------------------------

const refused = (
  headers: [string, string][],
  url: string,
  ancestors: string[],
  origin = new URL(url).origin,
) => framingRefused(headers, url, origin, ancestors);

test('X-Frame-Options reads as HTML has it', () => {
  const xfo = (v: string): [string, string][] => [['x-frame-options', v]];
  const site = 'https://site.test/x';
  const own = ['https://site.test'];
  const other = ['https://other.test'];
  assert.equal(refused([], site, other), null);
  assert.equal(refused(xfo('DENY'), site, own), 'x-frame-options');
  assert.equal(refused(xfo('  deny '), site, other), 'x-frame-options');
  assert.equal(refused(xfo('SAMEORIGIN'), site, own), null);
  assert.equal(refused(xfo('sameorigin'), site, other), 'x-frame-options');
  assert.equal(refused(xfo('ALLOWALL'), site, other), null);
  assert.equal(refused(xfo('nonsense'), site, other), null);
  assert.equal(refused(xfo('deny, sameorigin'), site, own), 'x-frame-options');
  assert.equal(refused(xfo('sameorigin, sameorigin'), site, own), null);
  assert.equal(
    refused(xfo('allowall, nonsense'), site, own),
    'x-frame-options',
  );
  assert.equal(refused(xfo('nonsense, other'), site, own), null);
  assert.equal(refused(xfo('"deny, x"'), site, own), null);
  // a vertical tab is no whitespace of HTTP's, whatever `trim` thinks
  assert.equal(refused(xfo('\x0BDENY'), site, own), null);
  // every document around it, and the top of them most of all
  assert.equal(
    refused(xfo('sameorigin'), site, [
      'https://site.test',
      'https://evil.test',
    ]),
    'x-frame-options',
  );
  assert.equal(
    refused(xfo('sameorigin'), site, own, 'null'),
    'x-frame-options',
  );
});

test('frame-ancestors asks of every document around the frame, and X-Frame-Options steps aside for it', () => {
  const csp = (v: string): [string, string][] => [
    ['content-security-policy', v],
  ];
  const site = 'https://site.test/x';
  const own = ['https://site.test'];
  const other = ['https://other.test'];
  assert.equal(
    refused(csp("frame-ancestors 'none'"), site, own),
    'frame-ancestors',
  );
  assert.equal(refused(csp("frame-ancestors 'self'"), site, own), null);
  assert.equal(
    refused(csp("frame-ancestors 'self'"), site, other),
    'frame-ancestors',
  );
  assert.equal(
    refused(csp('frame-ancestors https://other.test'), site, other),
    null,
  );
  assert.equal(
    refused(csp('frame-ancestors *.other.test'), site, [
      'https://a.other.test',
    ]),
    null,
  );
  assert.equal(refused(csp('frame-ancestors *'), site, other), null);
  assert.equal(refused(csp('frame-ancestors https:'), site, other), null);
  assert.equal(
    refused(csp("frame-ancestors 'self'"), site, [
      'https://site.test',
      'https://evil.test',
    ]),
    'frame-ancestors',
  );
  assert.equal(
    refused(csp('frame-ancestors *'), site, ['null']),
    'frame-ancestors',
  );
  // each policy has its say
  assert.equal(
    refused(csp("frame-ancestors *, frame-ancestors 'none'"), site, other),
    'frame-ancestors',
  );
  assert.equal(
    refused(
      [
        ['x-frame-options', 'DENY'],
        ['content-security-policy', "frame-ancestors 'self'"],
      ],
      site,
      own,
    ),
    null,
  );
  // no frame-ancestors, no say
  assert.equal(
    refused(
      [
        ['x-frame-options', 'DENY'],
        ['content-security-policy', "default-src 'self'"],
      ],
      site,
      own,
    ),
    'x-frame-options',
  );
  assert.equal(
    refused(
      [['content-security-policy-report-only', "frame-ancestors 'none'"]],
      site,
      other,
    ),
    null,
  );
  assert.equal(
    refused(csp("frame-ancestors 'none'"), 'data:text/html,x', other, 'null'),
    null,
  );
});

const DENY: Answer = {
  body: `<title>signed-in-title</title>${script(`
    console.log('framed ran');
  `)}<img src="${OTHER}tracked.png">`,
  headers: [['x-frame-options', 'DENY']],
};

test('a document that refuses its frame is not loaded there, and the frame shows that it refused', async () => {
  const s = await scene(
    `<iframe id=f src="${OTHER}deny"></iframe>${script(`
      const f = document.getElementById('f');
      f.onload = () => {
        let doc = 'none';
        try { doc = f.contentWindow.document; } catch (e) { doc = e.name; }
        console.log('loaded', f.contentDocument === null, doc);
      };
    `)}`,
    { [`${OTHER}deny`]: DENY },
  );
  assert.equal(await until(s, 'loaded'), 'true SecurityError');
  await settle();
  const all = s.logs.join('\n');
  assert.ok(!all.includes('framed ran'), all);
  assert.match(all, /Refused to display/);
});

test('a same-origin document refuses as any does, and the page has no document of it', async () => {
  const s = await scene(
    `<iframe id=f src="${APP}deny"></iframe>${script(`
      const f = document.getElementById('f');
      f.onload = () => console.log('loaded', f.contentDocument === null);
    `)}`,
    { [`${APP}deny`]: DENY },
  );
  assert.equal(await until(s, 'loaded'), 'true');
  await settle();
  assert.ok(!s.logs.join('\n').includes('framed ran'), s.logs.join('\n'));
});

test('a page of the site that is framed by another cannot lend the site its origin', async () => {
  const s = await scene(`<iframe src="${OTHER}outer"></iframe>`, {
    [`${OTHER}outer`]: `<iframe id=i src="${OTHER}inner"></iframe>${script(`
        document.getElementById('i').onload = () => console.log('inner load');
      `)}`,
    [`${OTHER}inner`]: {
      body: script(`console.log('inner ran');`),
      headers: [['x-frame-options', 'SAMEORIGIN']],
    },
  });
  await until(s, 'inner load');
  await settle();
  assert.ok(!s.logs.join('\n').includes('inner ran'), s.logs.join('\n'));
});

test("a frame of the page's own origin that allows itself loads as it did", async () => {
  const s = await scene(
    `<iframe id=f src="${FRAME}"></iframe>${script(`
      window.mine = 'kept';
      const f = document.getElementById('f');
      f.onload = () => console.log('title', f.contentDocument.title);
    `)}`,
    {
      [FRAME]: {
        body: `<title>own</title>${script(`console.log('heard', parent.mine);`)}`,
        headers: [
          ['x-frame-options', 'SAMEORIGIN'],
          ['content-security-policy', "frame-ancestors 'self'"],
        ],
      },
    },
  );
  assert.equal(await until(s, 'heard'), 'kept');
  assert.equal(await until(s, 'title'), 'own');
});

test('a data: frame of another page is of no origin, and runs', async () => {
  const s = await scene(
    `<iframe src="data:text/html,<script>console.log('data origin', self.origin)<\/script>"></iframe>`,
  );
  assert.equal(await until(s, 'data origin'), 'null');
});

test('a frame whose sandbox takes its scripts away is parsed with scripting off, so a <noscript> holds markup', async () => {
  // WPT html/syntax/parsing/inhead-noscript-head: in "in head noscript", a
  // <head> is ignored and a <style> is the <noscript>'s child
  const s = await scene(
    script(`
      for (const [id, sandbox] of [
        ['off', 'allow-same-origin'],
        ['on', 'allow-same-origin allow-scripts'],
      ]) {
        const f = document.createElement('iframe');
        f.srcdoc = '<!DOCTYPE html><head><noscript><head><style></style>';
        f.sandbox = sandbox;
        f.onload = () => console.log(id, String(
          f.contentDocument.querySelector('noscript').firstChild));
        document.body.append(f);
      }
    `),
  );
  assert.equal(await until(s, 'off'), '[object HTMLStyleElement]');
  assert.equal(await until(s, 'on'), '[object Text]');
});

test("an event handler content attribute is not compiled in a document whose sandbox takes its scripts away, and an IDL attribute's handler runs", async () => {
  // WPT html/webappapis/scripting/events/event-listener-sandboxed-scripts
  const s = await scene(
    script(`
      const f = document.createElement('iframe');
      f.sandbox = 'allow-same-origin';
      f.srcdoc = '<div id=target></div>';
      f.onload = () => {
        const el = f.contentDocument.getElementById('target');
        let idl = 0;
        window.handlerRan = false;
        el.setAttribute('onclick', 'top.handlerRan = true');
        const compiled = el.onclick !== null;
        el.dispatchEvent(new Event('click'));
        el.onclick = () => idl++;
        el.dispatchEvent(new Event('click'));
        console.log('handlers', [compiled, window.handlerRan, idl].join(','));
      };
      document.body.append(f);
    `),
  );
  assert.equal(await until(s, 'handlers'), 'false,false,1');
});

test("a frame's written import map resolves against the base before it, the markup's or one a script before it put in", async () => {
  // its realm is made as the writing ends, before its view has a base: the
  // map's base was the frame's address, and a map after a script went in
  // before that script had run
  const s = await scene(
    `<iframe id=a></iframe><iframe id=b></iframe>${script(`
      window.report = (id, url) => console.log('resolved-' + id, url);
      const write = (id, before) => {
        const d = document.getElementById(id).contentDocument;
        d.open();
        d.write(before +
          '<script type="importmap">{"imports": {"/x.js": "./mapped.js"}}<\\/script>' +
          '<script type="module">parent.report("' + id + '", import.meta.resolve("/x.js"));<\\/script>');
        d.close();
      };
      write('a', '<base href="https://other.test/app/">');
      write('b', '<script>const b = document.createElement("base"); b.href = "https://other.test/lib/"; document.currentScript.after(b);<\\/script>');
    `)}`,
  );
  assert.equal(
    await until(s, 'resolved-a'),
    'https://other.test/app/mapped.js',
  );
  assert.equal(
    await until(s, 'resolved-b'),
    'https://other.test/lib/mapped.js',
  );
});

test("a script written into a frame's about:blank runs with no close, as Kraken's driver writes its tests", async () => {
  // Kraken's driver calls `open()` and `write()` and names `close` with no
  // call: a browser runs what `write` closes as it is written, so the test
  // reports to the page and the driver goes on to the next
  const s = await scene(
    `<iframe id=f></iframe>${script(`
      window.recordResult = (n) => console.log('recorded', n);
      const f = document.getElementById('f');
      f.contentDocument.open();
      f.contentDocument.write("<body><script>var t = 7;<\\/script><script>parent.recordResult(t);<\\/script>");
      f.contentDocument.close;
    `)}`,
  );
  assert.equal(await until(s, 'recorded'), '7');
});

test("a frame's document a script writes constructs its custom elements as its parser meets them, and refuses open() and write() meanwhile", async () => {
  // WPT's throw-on-dynamic-markup-insertion-counter-construct: the parser
  // of a frame's document a script opened made each element of its own and
  // upgraded it after, so no constructor ran inside `write`, and the
  // document's throw-on-dynamic-markup-insertion counter was the page's
  // document's alone
  const s = await scene(
    `<iframe id=f></iframe>${script(`
      const w = document.getElementById('f').contentWindow;
      const d = w.document;
      d.open();
      const seen = [];
      class C extends w.HTMLElement {
        constructor() {
          super();
          for (const [name, go] of [['open', () => d.open()], ['write', () => d.write('x')], ['page', () => document.createElement('p')]]) {
            try { go(); seen.push(name + ' ok'); } catch (e) { seen.push(name + ' ' + e.name); }
          }
        }
      }
      w.customElements.define('some-element', C);
      d.write('<!DOCTYPE html><html><body><some-element></some-element></body></html>');
      console.log('in-write', seen.join(', '));
      d.close();
      console.log('upgraded', d.querySelector('some-element') instanceof C);
    `)}`,
  );
  assert.equal(
    await until(s, 'in-write'),
    'open InvalidStateError, write InvalidStateError, page ok',
  );
  assert.equal(await until(s, 'upgraded'), 'true');
});

test("a frame's document written with a script whose source is slow runs it, though its view mounted while it waited", async () => {
  // WPT's security-features harness writes into a frame's about:blank a
  // page whose scripts have a source: a view of the frame mounted while the
  // first was on its way, as a document with no realm, and took the
  // document for a bare entry of the frame's session, which swapped the
  // realm it had out of the session and disposed it, so nothing written
  // ran (upgrade-insecure-requests' iframe-blank-inherit, all 33 tests).
  // It takes the view's render landing before the write and its effect
  // after it, which the harness's own timers, the XHR and the frame made a
  // while after the page loaded, give
  const slow = `${APP}slow.js`;
  const s = await scene(
    `${script(`
      const x = new XMLHttpRequest();
      x.open('GET', 'data.json');
      x.onload = () => setTimeout(() => {
        const f = document.createElement('iframe');
        f.onload = () => {
          f.onload = null;
          setTimeout(() => {
            f.contentDocument.write('<script src="slow.js"><\\/script><script>parent.console.log("ran", typeof slowValue)<\\/script>');
            f.contentDocument.close();
          }, 0);
        };
        document.body.appendChild(f);
      }, 300);
      x.send();
    `)}`,
    { [`${APP}data.json`]: '{}' },
    {
      load: async (url) => {
        if (url !== slow) return null;
        await new Promise((r) => setTimeout(r, 400));
        return 'var slowValue = 1;';
      },
    },
  );
  // waited for as the runner waits, with no `act`: under one, React renders
  // the frame's view only after the page's timers have written it
  const end = Date.now() + 4000;
  let line: string | undefined;
  while (!(line = s.logs.find((l) => l.includes('ran'))) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(
    line?.slice(line.lastIndexOf('ran') + 3).trim(),
    'number',
    s.logs.join('\n'),
  );
});

test("an inline script a frame's policies refuse is refused once the scripts before it ran, so one of them hears the violation", async () => {
  // WPT's content-security-policy/script-src/srcdoc-doesnt-bypass-script-src:
  // every inline script of a frame parsed whole before its scripts ran was
  // asked of its policies as the page swept it, so the second was refused,
  // and its violation told, before the first had added the listener that
  // reports it
  const s = await scene(
    `${`<script nonce="abc">
      const f = document.createElement('iframe');
      f.srcdoc = "<script nonce='abc'>addEventListener('securitypolicyviolation', function (e) { parent.console.log('violated', e.violatedDirective); });<\\/script><script>parent.console.log('ran', 'blocked one');<\\/script>";
      document.body.appendChild(f);
    <\/script>`}`,
    {},
    { headers: [['content-security-policy', "script-src 'nonce-abc'"]] },
  );
  assert.equal(await until(s, 'violated'), 'script-src-elem');
  assert.ok(!s.logs.some((l) => l.includes('blocked one')), s.logs.join('\n'));
});

test("a frame's document opened again after its scripts took a realm of their own is parsed by that realm and loads again", async () => {
  // HTML 8.4.2: WPT's html5lib_write reuses each frame, `open`, `write` and
  // `close` a test at a time, and the second document of a frame whose
  // first had a script never told its frame `load`
  const s = await scene(
    `<iframe id=f></iframe>${script(`
      const f = document.getElementById('f');
      let n = 0;
      const go = () => {
        n += 1;
        f.onload = () => {
          console.log('frame' + n, f.contentDocument.head.innerHTML + ' ' + (window.ran || []).join());
          if (n < 3) setTimeout(go, 0);
        };
        f.contentDocument.open();
        f.contentDocument.write("<!doctype html><script>parent.ran = (parent.ran || []).concat(" + n + ")<\\/script><script>" + n + "</SCRIP");
        f.contentDocument.close();
      };
      go();
    `)}`,
  );
  assert.match(await until(s, 'frame1', 3000), / 1$/);
  assert.match(
    await until(s, 'frame2', 3000),
    /<script>2<\/SCRIP<\/script> 1,2$/,
  );
  assert.match(await until(s, 'frame3', 3000), / 1,2,3$/);
});

test("a frame's document written and never closed goes where its window's location sends it, and the page stays", async () => {
  // WPT's execution-timing/083: its realm was made before any view, with
  // the page's seams, and the frame's `location` navigated the page, whose
  // runner went, and its timers with it
  const s = await scene(
    `<iframe src="about:blank"></iframe>${script(`
      window.order = [];
      const doc = frames[0].document;
      doc.open('text/html');
      doc.write('<script>top.order.push("iframe script"); top.document.addEventListener("foo", function (e) { top.order.push("event " + e.type); });<\\/script>');
      window.fire = () => { const e = document.createEvent('Event'); e.initEvent('foo', true, true); document.dispatchEvent(e); };
      console.log('step', 'written', order.join(','));
    `)}${script(`
      fire();
      frames[0].location = 'about:blank';
      console.log('step', 'navigated');
      setTimeout(() => console.log('timer', 'ran'), 50);
      onload = () => console.log('loaded', 'yes');
    `)}`,
  );
  assert.equal(await until(s, 'step'), 'written iframe script');
  assert.equal(await until(s, 'loaded', 3000), 'yes');
  assert.equal(await until(s, 'timer', 3000), 'ran');
  assert.deepEqual(s.navigated, [], 'the page went nowhere');
});

test("a frame sent elsewhere while a script writes its document goes there, whatever the document's close() says after", async () => {
  // WPT's throw-on-dynamic-markup-insertion-counter-construct opens its
  // frame's window to another page from inside the writing: the written
  // document's `load` took the count a navigation on its way checks, and
  // `close()` dropped the navigation
  const s = await scene(
    `<iframe id=f></iframe>${script(`
      onmessage = (e) => console.log('heard', e.data);
      const w = document.getElementById('f').contentWindow;
      const d = w.document;
      d.open();
      d.write('<p>written');
      w.open('${FRAME}', '_self', '');
      d.close();
    `)}`,
    { [FRAME]: script(`parent.postMessage('arrived', '*')`) },
  );
  assert.equal(await until(s, 'heard'), 'arrived');
});

test("a document's locks and broadcast channels are kept by its storage key, so a third party's are not its first-party pages'", () => {
  // WPT's web-locks/partitioned-web-locks and
  // webmessaging/broadcastchannel/cross-partition: both were by origin, and
  // a page's frame under another site's window held its first-party page's
  // locks and heard its channels
  const top = hostOf('https://www.example.com/page', {});
  const frame = (url: string, parent: DomHost): DomHost => {
    const host = hostOf(url, {});
    host.frameParent = parent;
    return host;
  };
  const again = frame('https://www.example.com/again', top);
  const widget = frame('https://widgets.example.org/frame', top);
  const back = frame('https://www.example.com/back', widget);
  top.bridge('lockRequest', 1, 'kept', true, '');
  const names = (host: DomHost) =>
    JSON.stringify(host.bridge('lockQuery', 0, 0, 0, 0));
  assert.ok(names(again).includes('kept'), 'first-party, the same lock');
  assert.ok(!names(back).includes('kept'), 'third-party, another');
});

test("a frame's own policy holds the javascript: URLs and the string timers a page hands its window", async () => {
  // CSP 3, 4.2.4 and HTML 8.6, of a frame's document the page's realm runs
  // (WPT's to-javascript-parent-initiated-child-csp and
  // eval-scripts-setTimeout-setInterval-cross-realm)
  const policy = (text: string): Answer => ({
    body: '<p>held',
    headers: [['content-security-policy', text]],
  });
  const page = await scene(
    `<iframe id="none" src="${APP}none"></iframe>
     <iframe id="inline" src="${APP}inline"></iframe>` +
      script(`
        const win = (id) => document.getElementById(id).contentWindow;
        const told = [];
        addEventListener('message', (e) => told.push(e.data));
        addEventListener('securitypolicyviolation', () => told.push('page'));
        addEventListener('load', () => {
          win('none').addEventListener('securitypolicyviolation', (e) =>
            told.push(e.violatedDirective + ' ' + e.blockedURI));
          for (const id of ['none', 'inline']) {
            win(id).location.href = 'javascript:parent.postMessage("ran ' + id + '", "*")';
          }
          console.log('TIMERS ' + [
            win('inline').setTimeout('void 0', 0),
            win('inline').setInterval('void 0', 0),
            setTimeout('void 0', 0) > 0,
            win('inline').setTimeout.call(window, 'void 0', 0) > 0,
            win('inline').setTimeout(() => {}, 0) > 0,
          ]);
          setTimeout(() => console.log('TOLD ' + told.sort()), 300);
        });`),
    {
      [`${APP}none`]: policy("script-src 'none'"),
      [`${APP}inline`]: policy("script-src 'unsafe-inline'"),
    },
  );
  assert.equal(await until(page, 'TIMERS'), '0,0,true,true,true');
  assert.equal(await until(page, 'TOLD'), 'ran inline,script-src-elem inline');
});

test("a frame is referred from the document whose code set its location, the page's as much as its own", async () => {
  // HTML 7.2.4, "Location-object navigate": the incumbent's (WPT's
  // context-for-location)
  const page = await scene(
    `<iframe id="sent" src="${APP}sent"></iframe><iframe src="${APP}goes"></iframe>` +
      script(`addEventListener('load', () => {
        document.getElementById('sent').contentWindow.location = '${APP}by-page';
      });`),
    {
      [`${APP}sent`]: script('var a;'),
      [`${APP}goes`]: script(
        `onload = () => { location = '${APP}by-itself'; };`,
      ),
    },
    {},
    `${APP}page`,
  );
  const from = (path: string): string | null | undefined =>
    page.asked.find((r) => r.url === APP + path)?.referrer;
  for (let i = 0; !(from('by-page') && from('by-itself')) && i < 400; i += 1) {
    await settle(10);
  }
  assert.equal(from('by-page'), `${APP}page`);
  assert.equal(from('by-itself'), `${APP}goes`);
});

test('a frame whose own function sets its location is referred from itself, though its page called it', async () => {
  const page = await scene(
    `<iframe id="f" src="${APP}goes"></iframe>` +
      script(`addEventListener('load', () => {
        document.getElementById('f').contentWindow.go();
      });`),
    { [`${APP}goes`]: script(`function go() { location = '${APP}next'; }`) },
    {},
    `${APP}page`,
  );
  const next = () => page.asked.find((r) => r.url === `${APP}next`);
  for (let i = 0; !next() && i < 400; i += 1) await settle(10);
  assert.equal(next()?.referrer, `${APP}goes`);
});

/** Waits, up to ten seconds, until a page logged `count` lines. */
async function logged(page: Scene, count: number): Promise<string[]> {
  for (let i = 0; page.logs.length < count && i < 1000; i += 1) {
    await act(() => new Promise((go) => setTimeout(go, 10)));
  }
  return page.logs.map((l) => l.replace(/^log: /, ''));
}

const READS = `<!doctype html><script>
  onmessage = function (e) {
    var url = e.data.url;
    if (e.data.revoke) { URL.revokeObjectURL(url); return parent.postMessage('revoked', '*'); }
    fetch(url).then(function (r) { return r.text(); }).then(
      function (t) { top.postMessage(location.host + ' read ' + t, '*'); },
      function () { top.postMessage(location.host + ' refused', '*'); });
  };
</script>`;

test("a blob URL is read and revoked by the frames of its storage key, and not by its own site's frame inside another's", async () => {
  // File API 8.3 and 8.4 (WPT's BlobURL/cross-partition,
  // url/cross-global-revoke and storage-access-beyond-cookies'
  // thirdPartyBlobStorage)
  const page = await scene(
    `<iframe src="${APP}reads"></iframe><iframe src="${OTHER}around"></iframe>
     <script>
       var url = URL.createObjectURL(new Blob(['kept']));
       onmessage = function (e) {
         console.log(e.data);
         if (e.data === 'app.test read kept') frames[1][0].postMessage({ url: url }, '*');
         else if (e.data === 'app.test refused') frames[0].postMessage({ url: url, revoke: true }, '*');
         else fetch(url).then(function () { console.log('still'); }, function () { console.log('gone'); });
       };
       onload = function () { frames[0].postMessage({ url: url }, '*'); };
     </script>`,
    {
      [`${APP}reads`]: READS,
      [`${OTHER}around`]: `<!doctype html><script>var a;</script><iframe src="${APP}reads"></iframe>`,
    },
  );
  assert.deepEqual(await logged(page, 4), [
    'app.test read kept',
    'app.test refused',
    'revoked',
    'gone',
  ]);
});

test("a frame the user lets in is handed its origin's own stores, each apart from its partition's, and one it did not ask for is refused", async () => {
  // Extending the Storage Access API to Non-Cookie Storage; WPT's
  // storage-access-api/storage-access-beyond-cookies.*
  const page = await scene(
    `<iframe src="${OTHER}around"></iframe>
     <script>
       onstorage = function (e) { if (e.key === 'back') console.log('page heard', e.newValue, e.storageArea === localStorage); };
       (async function () {
         localStorage.setItem('k', 'page'); sessionStorage.setItem('k', 'page');
         await caches.open('box');
         var root = await navigator.storage.getDirectory();
         var file = await (await root.getFileHandle('f', { create: true })).createWritable();
         await file.write('file'); await file.close();
         await new Promise(function (go) {
           var open = indexedDB.open('db', 3);
           open.onupgradeneeded = function () { open.result.createObjectStore('s').put('kept', 1); };
           open.onsuccess = function () { open.result.close(); go(); };
         });
         navigator.locks.request('lock', function () { return new Promise(function () {}); });
         new BroadcastChannel('c').onmessage = function (e) { console.log('channel', e.data); };
         var blob = URL.createObjectURL(new Blob(['blob']));
         onmessage = function (e) {
           if (e.data === 'ready') frames[0][0].postMessage(blob, '*');
           else if (e.data === 'set') localStorage.setItem('sent', 'here');
           else console.log(e.data);
         };
         frames[0].postMessage('go', '*');
       })();
     </script>`,
    {
      [`${OTHER}around`]: `<!doctype html><script>
        onmessage = function () {
          var f = document.createElement('iframe'); f.src = '${APP}inner'; document.body.append(f);
        };</script><body>`,
      [`${APP}inner`]: `<!doctype html><script>
        var say = function () { top.postMessage([].join.call(arguments, ' '), '*'); };
        var read = function (url) { return fetch(url).then(function (r) { return r.text(); }, function () { return 'none'; }); };
        var fails = function (p) { return p.then(function () { return 'ok'; }, function (e) { return e.name; }); };
        onmessage = async function (e) {
          try {
            say('blob before', await read(e.data));
            say('empty', await fails(document.requestStorageAccess({})));
            var some = await document.requestStorageAccess({ localStorage: true });
            try { some.caches; } catch (e) { say('unasked', e.name); }
            var all = await document.requestStorageAccess({ all: true });
            say(all instanceof StorageAccessHandle, all.localStorage === some.localStorage);
            say('local', all.localStorage.getItem('k'), localStorage.getItem('k'));
            say('session', all.sessionStorage.getItem('k'), sessionStorage.getItem('k'));
            say('caches', await all.caches.has('box'), await caches.has('box'));
            var root = await all.getDirectory();
            say('files', root.name === '', await (await (await root.getFileHandle('f')).getFile()).text(),
              await fails(navigator.storage.getDirectory().then(function (d) { return d.getFileHandle('f'); })));
            say('usage', (await all.estimate()).usage > 0, (await navigator.storage.estimate()).usage);
            say('dbs', JSON.stringify(await all.indexedDB.databases()), (await indexedDB.databases()).length);
            await new Promise(function (go) {
              var open = all.indexedDB.open('db');
              open.onsuccess = function () {
                var db = open.result, get = db.transaction('s', 'readwrite').objectStore('s');
                get.put('back', 2);
                get.get(1).onsuccess = function (e) { say('db', db.name, e.target.result); };
                get.transaction.oncomplete = function () { db.close(); go(); };
              };
            });
            say('locks', (await all.locks.query()).held.map(function (l) { return l.name; }), (await navigator.locks.query()).held.length);
            new BroadcastChannel('c').postMessage('partitioned');
            all.BroadcastChannel('c').postMessage('own');
            URL.revokeObjectURL(e.data);
            var still = await read(e.data);
            all.revokeObjectURL(e.data);
            say('blob', still, await read(e.data));
            onstorage = function (e) {
              if (e.key !== 'sent') return;
              say('heard', e.newValue, e.storageArea === all.localStorage);
              all.localStorage.setItem('back', 'there');
            };
            top.postMessage('set', '*');
          } catch (e) { say('threw', e.name, e.message); }
        };
        top.postMessage('ready', '*');</script>`,
    },
    {
      storage: { ...memoryStorage(), indexedDB: new MemoryIndexedDB() },
      permissions: { state: () => 'granted', request: async () => 'granted' },
    },
  );
  const said = await logged(page, 17);
  assert.deepEqual(
    said.filter((l) => !l.startsWith('channel')),
    [
      'blob before none',
      'empty InvalidStateError',
      'unasked SecurityError',
      'true true',
      'local page ',
      'session page ',
      'caches true false',
      'files true file NotFoundError',
      'usage true 0',
      'dbs [{"name":"db","version":3}] 0',
      'db db kept',
      'locks lock 0',
      'blob blob none',
      'heard here true',
      'page heard there true',
    ],
  );
  assert.deepEqual(
    said.filter((l) => l.startsWith('channel')),
    ['channel own'],
  );
});

test("what a handle's stores ask is refused on the host without the grant, whatever the realm says", () => {
  const top = hostOf('https://www.example.com/page');
  const widget = hostOf('https://widgets.example.org/frame');
  widget.frameParent = top;
  for (const ask of [
    ['storage', 'local!', 'get', 'k'],
    ['bcOpen', 1, 'name', true],
    ['lockQuery', true],
    ['lockRequest', 1, 'name', true, 'f'],
    ['idb', 'list', '\u0000first:'],
    ['opfs', 'list', '["/"]'],
    ['blobFirst', 'blob:https://widgets.example.org/1', true],
  ] as Parameters<DomHost['bridge']>[]) {
    assert.ok(refusal(widget.bridge(...ask)), ask[0]);
  }
  // its own are its to have without one
  assert.equal(top.bridge('storage', 'local!', 'get', 'k'), null);
});

test("a blob URL a worker made is its page's to read until the worker ends, and a worker revokes one of its page's", async () => {
  // WPT's url/url-lifetime and url/cross-global-revoke
  const page = await scene(
    `<script>
       var code = 'onmessage = function (e) { if (e.data) { URL.revokeObjectURL(e.data); postMessage("revoked"); }' +
         ' else postMessage(URL.createObjectURL(new Blob(["made there"]))); }';
       var w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
       var mine = URL.createObjectURL(new Blob(['mine']));
       var read = function (url) {
         return fetch(url).then(function (r) { return r.text(); }).catch(function () { return 'gone'; });
       };
       var next = function (said) {
         return new Promise(function (go) { w.onmessage = function (e) { go(e.data); }; w.postMessage(said); });
       };
       (async function () {
         var url = await next('');
         console.log(await read(url));
         console.log(await read(mine), await next(mine), await read(mine));
         w.terminate();
         for (var i = 0, t = ''; t !== 'gone' && i < 200; i++) {
           await new Promise(function (go) { setTimeout(go, 20); });
           t = await read(url);
         }
         console.log(t);
       })();
     </script>`,
  );
  assert.deepEqual(await logged(page, 3), [
    'made there',
    'mine revoked gone',
    'gone',
  ]);
});

test('a bound postMessage a page adds as a listener in a frame posts as the page, and a function of the frame as the frame', async () => {
  // Web IDL 3.11, the callback context (WPT's
  // EventListener-incumbent-global-1 and -2)
  const page = await scene(
    `<iframe src="https://b.app.test/f"></iframe>
     <script>
       document.domain = 'app.test';
       onload = function () {
         var f = frames[0];
         f.addEventListener('one', f.postMessage.bind(f, 'page bound', '*', undefined));
         f.addEventListener('two', f.bound());
         f.postMessage('go', '*');
         f.says();
       };
       onmessage = function (e) { console.log(e.data); };
     </script>`,
    {
      'https://b.app.test/f': `<!doctype html><script>
        document.domain = 'app.test';
        function bound() { return postMessage.bind(this, 'frame bound', '*', undefined); }
        function says() { postMessage('called', '*'); }
        onmessage = function (e) {
          if (e.data === 'go') {
            dispatchEvent(new Event('one'));
            dispatchEvent(new Event('two'));
          } else parent.postMessage([e.data, e.origin, e.source === parent].join(' '), '*');
        };
      </script>`,
    },
    {},
    'https://a.app.test/',
  );
  assert.deepEqual((await logged(page, 3)).sort(), [
    'called https://b.app.test false',
    'frame bound https://a.app.test true',
    'page bound https://a.app.test true',
  ]);
});

test('a worker made of a blob URL that names nothing hears an error, and its constructor throws nothing', async () => {
  // HTML 10.2.6.3: the script is fetched after the constructor returned
  // (WPT's BlobURL/cross-partition-worker-creation)
  const page = await scene(
    `<script>
       var url = URL.createObjectURL(new Blob(['postMessage("ran")']));
       URL.revokeObjectURL(url);
       var w = new Worker(url), s = new SharedWorker(url);
       w.onerror = function (e) { console.log('worker', e.type); };
       s.onerror = function (e) { console.log('shared', e.type); };
     </script>`,
  );
  assert.deepEqual((await logged(page, 2)).sort(), [
    'shared error',
    'worker error',
  ]);
});

test("a frame another site's document sends somewhere is asked for as that site's, and as the page's where the page sends it", async () => {
  // Fetch 2.2.5: the `Origin` and `Sec-Fetch-Site` a server tells a forged
  // form by (WPT's navigation-headers and same-site-cookies)
  const posts = `<!doctype html><form method="post" action="${APP}post"></form>
    <script>onload = function () { document.forms[0].submit(); };</script>`;
  const page = await scene(
    `<iframe src="${OTHER}posts"></iframe><iframe src="${APP}goes"></iframe>
     <iframe sandbox="allow-scripts allow-forms" src="${APP}sandboxed"></iframe>
     <iframe src="${OTHER}holds"></iframe>`,
    {
      [`${OTHER}posts`]: posts,
      [`${APP}goes`]: `<!doctype html><script>onload = function () { location.href = '${APP}gone'; };</script>`,
      [`${APP}sandboxed`]: posts.replace('post"></form>', 'opaque"></form>'),
      [`${OTHER}holds`]: `<!doctype html><script>var a;</script><iframe src="${APP}held"></iframe>`,
      [`${APP}held`]: `<!doctype html><script>onload = function () { location.href = '${APP}within'; };</script>`,
    },
  );
  const told = (path: string): unknown[] | null => {
    const request = page.asked.find((r) => r.url === APP + path);
    return request
      ? [
          new URL(request.client ?? APP).origin,
          !!request.opaqueOrigin,
          request.sameSiteCookies ?? '',
        ]
      : null;
  };
  const paths = ['post', 'gone', 'opaque', 'held', 'within'];
  for (let i = 0; !paths.every(told) && i < 1000; i += 1) {
    await act(() => new Promise((go) => setTimeout(go, 10)));
  }
  assert.deepEqual(Object.fromEntries(paths.map((p) => [p, told(p)])), {
    post: ['https://other.test', false, ''],
    gone: ['https://app.test', false, ''],
    opaque: ['https://app.test', true, ''],
    held: ['https://other.test', false, 'none'],
    within: ['https://app.test', false, 'none'],
  });
});

test("the network sends another site's document in a frame none of the page's SameSite cookies, and says whose the request is", async () => {
  const cookies = new CookieJar();
  for (const [name, more] of [
    ['strict', 'SameSite=Strict'],
    ['lax', 'SameSite=Lax'],
    ['none', 'SameSite=None'],
  ]) {
    cookies.store(APP, [`${name}=1; Secure; ${more}`], {
      http: true,
      sameSite: true,
    });
  }
  const sent: Record<string, string>[] = [];
  const network = new HtmlNetwork({
    cookies,
    fetch: async (_url, init) => {
      sent.push(Object.fromEntries(new Headers(init.headers)));
      return new Response('');
    },
  });
  for (const client of [APP, OTHER]) {
    await network.request(
      {
        url: `${APP}post`,
        method: 'POST',
        headers: [],
        body: '',
        credentials: 'include',
        mode: 'navigate',
        destination: 'iframe',
        client,
      },
      APP,
      new AbortController().signal,
    );
  }
  assert.deepEqual(
    sent.map((h) => [h.origin, h['sec-fetch-site'], h.cookie]),
    [
      ['https://app.test', 'same-origin', 'strict=1; lax=1; none=1'],
      ['https://other.test', 'cross-site', 'none=1'],
    ],
  );
});

test("a form in an about:blank frame a script was written into is the page's own to the server", async () => {
  const page = await scene(
    `<iframe id="f"></iframe>` +
      script(`addEventListener('load', () => {
        const doc = document.getElementById('f').contentDocument;
        doc.write('<form method="post" action="${APP}written"></form><script>var a; onload = () => document.forms[0].submit();<' + '/script>');
        doc.close();
      });`),
  );
  const sent = () => page.asked.find((r) => r.url === `${APP}written`);
  for (let i = 0; !sent() && i < 400; i += 1) await settle(10);
  assert.equal(sent()?.method, 'POST');
  assert.equal(!!sent()?.opaqueOrigin, false);
  assert.equal(new URL(sent()?.client ?? APP).origin, 'https://app.test');
});
