// `<Html scripts>`'s windows: `window.open`, `opener`, `close()`, `closed` and
// what a name finds, over the `popups` seam (`src/html/popups.ts`,
// `src/html/scripts/popups.ts`, `src/html/scripts/windows.ts`). The host here
// is the smallest that shows a window: an `<Html>` for what it opened with, and
// one for each document it goes to, in a box of this tree.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, test as nodeTest } from 'node:test';
import { Document, Element } from 'domhandler';
import { appendChild } from 'domutils';
import React, { useEffect, useRef, useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  renderX11,
  waitForPixel,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import {
  BounceTracking,
  CookieJar,
  Html,
  HtmlNetwork,
  HtmlServiceWorkers,
  HtmlSessionHistory,
  memoryNotifications,
  parseWindowFeatures,
  preloadHtmlScripts,
  useHtmlHandle,
} from '../../src/html/index.js';
import type {
  HtmlDocumentHop,
  HtmlNavigationSource,
  HtmlPopup,
  HtmlPopups,
  HtmlScripts,
} from '../../src/html/index.js';
import {
  groupSwitchReports,
  itemToken,
  leavesGroup,
  openerPolicyOf,
  openerReportingOf,
  requiresGroupSwitch,
} from '../../src/html/scripts/coop.js';
import type { OpenerPolicy, PolicyOf } from '../../src/html/scripts/coop.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { DomHost, DomShared } from '../../src/html/scripts/host.js';
import type {
  FetchRequest,
  FetchResponse,
  FramePost,
  HostSeams,
} from '../../src/html/scripts/host.js';
import {
  WindowGroup,
  WindowSlot,
  windowOps,
} from '../../src/html/scripts/popups.js';
import type { ScriptRunner } from '../../src/html/scripts/runner.js';
import { FONTS, RED_PNG, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const APP = 'https://app.test/';
const PROVIDER = 'https://provider.test/';

type Headers = [string, string][];

/** What the fake network answers: a body, or where it redirects to, and what
 *  either says of itself. */
type Answer =
  | string
  | { redirect: string; headers?: Headers }
  | { body: string; headers: Headers };

/** A response with this `Cross-Origin-Opener-Policy`. */
const coop = (value: string): Headers => [
  ['cross-origin-opener-policy', value],
];

interface Scene {
  logs: string[];
  ctx: Awaited<ReturnType<typeof renderX11>>['ctx'];
  /** What the host was handed, in order. */
  popups: HtmlPopup[];
  /** The URLs asked for, in order, with their method. */
  requests: string[];
  /** The URLs asked for, each with the site for cookies it said, or `-`
   *  where it said none (`FetchRequest.site`). */
  sites: string[];
  /** The windows that are showing, by the address each shows. */
  shown(): string[];
  /** Wait until a log line starts with `prefix`, and answer the rest. */
  until(prefix: string): Promise<string>;
  /** Wait until a test holds. */
  when(test: () => boolean, what: string): Promise<void>;
  /** The press the page's window hears. */
  press(): Promise<void>;
  /** The tabs asked for with no opener. */
  tabs: string[];
}

function respond(url: string, body: string, status = 200): FetchResponse {
  return {
    url,
    status,
    statusText: 'OK',
    redirected: false,
    headers: [
      ['content-type', 'text/html'],
      ['access-control-allow-origin', '*'],
    ],
    body,
    type: 'basic',
  };
}

async function scene(
  source: string,
  pages: Record<string, Answer>,
  options: {
    popups?: Partial<HtmlPopups> | null;
    refuse?: boolean;
    close?: (alone: boolean) => boolean | void;
    frames?: boolean;
    /** What the first document's response said of itself. */
    headers?: Headers;
    /** The jar `document.cookie` reads. */
    cookies?: CookieJar;
    /** What watches where the windows go. */
    bounces?: BounceTracking;
    /** Windows shown at the first one's size, 640 by 200. */
    alike?: boolean;
    /** How long the host takes to show a window, in milliseconds. */
    late?: number;
  } = {},
): Promise<Scene> {
  const logs: string[] = [];
  const popups: HtmlPopup[] = [];
  const requests: string[] = [];
  const sites: string[] = [];
  const tabs: string[] = [];
  const showing = new Map<number, string>();
  let serial = 0;
  let pressAt: (() => Promise<void>) | null = null;

  const fetch = async (
    request: FetchRequest,
  ): Promise<FetchResponse & { redirects?: HtmlDocumentHop[] }> => {
    let url = request.url.split('#')[0];
    requests.push(`${request.method} ${url}`);
    sites.push(`${url} ${request.site ?? '-'}`);
    const redirects: HtmlDocumentHop[] = [];
    for (let hops = 0; hops < 5; hops += 1) {
      const answer = pages[url];
      if (answer === undefined) return respond(url, 'missing', 404);
      if (typeof answer === 'string') {
        return {
          ...respond(url, answer),
          url,
          redirected: hops > 0,
          redirects,
        };
      }
      if ('body' in answer) {
        const ok = respond(url, answer.body);
        return {
          ...ok,
          url,
          redirected: hops > 0,
          headers: [
            ...ok.headers.filter(
              ([name]) =>
                !answer.headers.some(([n]) => n.toLowerCase() === name),
            ),
            ...answer.headers,
          ],
          redirects,
        };
      }
      redirects.push({ url, headers: answer.headers ?? [] });
      url = new URL(answer.redirect, url).href;
    }
    throw new Error('too many redirects');
  };

  /** A window: an `<Html>` for each document it goes to. */
  function Win(props: { popup?: HtmlPopup; first?: string }) {
    const { popup } = props;
    const handle = useHtmlHandle();
    const [session] = useState(() => new HtmlSessionHistory());
    const [doc, setDoc] = useState<{
      n: number;
      url: string;
      body: string;
      headers?: Headers;
      redirects?: HtmlDocumentHop[];
      sentBy?: HtmlNavigationSource;
    }>({
      n: 0,
      url: props.first ? APP : 'about:blank',
      body: props.first ?? '',
      headers: props.first ? options.headers : undefined,
    });
    const id = useRef(++serial).current;
    useEffect(() => {
      showing.set(id, doc.url);
      return () => void showing.delete(id);
    }, [doc.url]);
    const load = (
      to: string,
      post: FramePost | null = null,
      sentBy?: HtmlNavigationSource,
    ): void => {
      if (post) session.push();
      // a blob URL's is handed over, which no network has
      if (sentBy?.blob) {
        const body = Buffer.from(sentBy.blob.bytes).toString();
        setDoc((was) => ({ n: was.n + 1, url: to, body, headers: [], sentBy }));
        return;
      }
      void fetch({
        url: to,
        method: post ? 'POST' : 'GET',
        headers: [],
        body: null,
      } as FetchRequest).then((response) => {
        setDoc((was) => ({
          n: was.n + 1,
          url: response.url,
          body: response.body as string,
          headers: response.headers,
          redirects: response.redirects,
          sentBy,
        }));
      });
    };
    useEffect(() => {
      if (popup && popup.url !== 'about:blank') {
        load(popup.url, popup.post, popup.source);
      }
    }, []);
    const seam: HtmlPopups | undefined =
      options.popups === null
        ? undefined
        : {
            open(opened) {
              if (options.refuse) return false;
              popups.push(opened);
              const show = () => setOpened((all) => [...all, opened]);
              if (options.late) setTimeout(show, options.late);
              else show();
              return true;
            },
            ...options.popups,
          };
    const scripts: HtmlScripts = {
      log: (level, text) => void logs.push(`${level}: ${text}`),
      fetch: (request) => fetch(request),
      headers: doc.headers,
      redirects: doc.redirects,
      session,
      ...(popup && { popup }),
      popups: seam,
      close: options.close,
      ...(options.frames === false && { frames: false }),
      ...(options.cookies && { cookies: options.cookies }),
      ...(options.bounces && { bounceTracking: options.bounces }),
      sentBy: doc.sentBy,
      navigate: (to, how, post, _name, source) => {
        if (how === 'tab') {
          tabs.push(to);
          return;
        }
        load(to, post ?? null, source);
      },
    };
    return h(Html, {
      key: doc.n,
      ref: (node: unknown) => {
        if (node && !popup) {
          pressAt = async () => {
            await act(async () => {
              fireEvent.mouseDown(node as DrawnNode);
              fireEvent.mouseUp(node as DrawnNode);
            });
          };
        }
        (handle.ref as React.MutableRefObject<unknown>).current = node;
      },
      source: doc.body,
      partial: false,
      baseUrl: doc.url,
      onResource: (request) => {
        const answer = pages[request.url];
        if (request.cors) {
          logs.push(`log: asked ${request.url} as ${request.cors.origin}`);
        }
        if (request.url.endsWith('/loads.png')) {
          return { kind: 'image', bytes: RED_PNG };
        }
        return request.kind === 'script' && typeof answer === 'string'
          ? { kind: 'script', text: answer }
          : null;
      },
      scripts,
      onLink: (href: string) => void logs.push(`link: ${href}`),
      style: { flexGrow: 1 },
    });
  }

  let setOpened: React.Dispatch<React.SetStateAction<HtmlPopup[]>> = () => {};
  function Host() {
    const [opened, set] = useState<HtmlPopup[]>([]);
    setOpened = set;
    useEffect(() => {
      const stops = opened.map((popup) =>
        popup.onClose(() =>
          set((all) => all.filter((other) => other !== popup)),
        ),
      );
      return () => stops.forEach((stop) => stop());
    }, [opened]);
    return h(
      'box',
      { style: { flexDirection: 'column', flexGrow: 1 } },
      h(
        'box',
        { style: { flexDirection: 'column', height: 200 } },
        h(Win, { first: source }),
      ),
      ...opened.map((popup, i) =>
        h(
          'box',
          {
            key: popup.id,
            style: {
              position: 'absolute',
              top: 200,
              left: i * 210,
              width: options.alike ? 640 : 200,
              height: options.alike ? 200 : 150,
              flexDirection: 'column',
            },
          },
          h(Win, { popup }),
        ),
      ),
    );
  }

  const rendered = await renderX11(
    h(Host),
    FONTS
      ? { width: 640, height: 400, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  const when = async (test: () => boolean, what: string): Promise<void> => {
    const end = Date.now() + 5000;
    while (!test() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.ok(test(), `${what}, in:\n${logs.join('\n')}`);
  };
  return {
    logs,
    popups,
    requests,
    sites,
    tabs,
    ctx: rendered.ctx,
    shown: () => [...showing.values()],
    when,
    async until(prefix) {
      let line: string | undefined;
      await when(() => {
        line = logs.find((l) => l.startsWith(`log: ${prefix}`));
        return !!line;
      }, `no "${prefix}"`);
      return line!.slice(`log: ${prefix}`.length).trim();
    },
    press: () => pressAt!(),
  };
}

/** A document that runs `code` once it has loaded, on a press where `press`
 *  says so, which is what lets a page open a window. */
const page = (code: string): string =>
  `<!doctype html><html><head></head><body style="margin:0"><div style="height:100px">page</div><script>${code}</script></body></html>`;

const pressed = (code: string): string =>
  page(`addEventListener('mousedown', () => { ${code} });`);

test('a window sent on by a page nobody used is told of as bounced, and that site loses its cookies', async () => {
  // WPT's nav-tracking-mitigations/stateful-client-bounce
  const cookies = new CookieJar();
  cookies.store(PROVIDER, ['id=1; Secure'], {
    http: true,
    sameSite: true,
    top: PROVIDER,
  });
  const bounces = new BounceTracking({ cookies });
  const s = await scene(
    pressed(`w = window.open('${PROVIDER}pass');
      addEventListener('message', (e) => console.log('end', e.data));`),
    {
      [`${PROVIDER}pass`]: page(`location = '${APP}end';`),
      [`${APP}end`]: page(`opener.postMessage('here', '*'); window.close();`),
    },
    { cookies, bounces },
  );
  await s.press();
  assert.equal(await s.until('end'), 'here');
  await s.when(() => s.shown().length === 1, 'the window closed');
  assert.deepEqual(bounces.run(true), ['provider.test']);
  assert.deepEqual(cookies.all(), []);
});

test('an image a page makes in the window it just opened loads, though no view draws that window yet', async () => {
  // WPT's largest-contentful-paint/image-upscaling
  const s = await scene(
    pressed(`
      const w = window.open('about:blank'), i = w.document.createElement('img');
      i.src = '${APP}loads.png';
      console.log('complete ' + i.complete);
      i.onload = () => console.log('loaded');
      i.decode().then(
        () => console.log('decoded ' + (i.width > 0)),
        (e) => console.log('decoded ' + e.name),
      );
    `),
    {},
    { late: 60 },
  );
  await s.press();
  assert.equal(await s.until('decoded'), 'true');
  assert.deepEqual(
    s.logs.filter((l) => /complete|loaded/.test(l)),
    ['log: complete false', 'log: loaded'],
  );
});

test('a window stopped before its host shows it keeps its about:blank, and asks for nothing', async () => {
  // WPT's content-security-policy/inheritance/auxiliary-blank-document,
  // whose image was lost with the document that `/next` took the place of
  const s = await scene(
    pressed(`
      const w = open('/next');
      w.stop();
      w.document.body.textContent = 'kept';
      setTimeout(() => console.log('after ' + w.document.URL + ' ' + w.document.body.textContent), 150);
    `),
    { [`${APP}next`]: page('') },
    { late: 20 },
  );
  await s.press();
  assert.equal(await s.until('after '), 'about:blank kept');
  assert.deepEqual(s.requests, []);
  assert.deepEqual(s.shown(), [APP, 'about:blank']);
});

test('a form sent to a window its host has not shown yet is posted there', async () => {
  const s = await scene(
    page(`addEventListener('message', (e) => console.log('heard ' + e.data));
      addEventListener('mousedown', () => {
        open('/first', 'win');
        const form = document.body.appendChild(document.createElement('form'));
        Object.assign(form, { method: 'post', action: '/form', target: 'win' });
        form.submit();
      });`),
    {
      [`${APP}first`]: page(`opener.postMessage('first', '*');`),
      [`${APP}form`]: page(`opener.postMessage('form', '*');`),
    },
    { late: 100 },
  );
  await s.press();
  assert.equal(await s.until('heard '), 'form');
  assert.deepEqual(s.requests, [`POST ${APP}form`]);
});

test('a document sandboxed from scripts sends no window to a javascript: URL, though the window may run scripts', async () => {
  // its popups escape the sandbox, and the URL ran in the popup (WPT's
  // sandbox-disallow-scripts-via-unsandboxed-popup)
  const s = await scene(
    page(`
      addEventListener('message', (e) => console.log('heard', e.data));
      const f = document.createElement('iframe');
      f.sandbox = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox';
      f.srcdoc = '<a target="_blank" rel="opener" href="javascript:window.opener.top.postMessage(\\'FAIL\\', \\'*\\')">a</a>' +
        '<a target="_blank" rel="opener" href="${APP}done">b</a>';
      f.onload = () => {
        f.contentDocument.querySelectorAll('a')[0].click();
        f.contentDocument.querySelectorAll('a')[1].click();
      };
      document.body.append(f);
    `),
    { [`${APP}done`]: page(`opener.postMessage('DONE', '*');`) },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('heard'), 'DONE');
});

test('a press opens a window, and it is the same object through every document it shows', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${APP}one');
      console.log('type', typeof w, w.closed, w.opener === window);
      console.log('blank', w.location.href, w.document.readyState);
      addEventListener('message', (e) => {
        console.log('heard', e.data, e.origin, e.source === w);
      });
    `),
    {
      [`${APP}one`]: page(
        `opener.postMessage('from ' + location.pathname, '*');`,
      ),
    },
  );
  await s.press();
  assert.equal(await s.until('type'), 'object false true');
  assert.equal(await s.until('blank'), 'about:blank complete');
  assert.equal(await s.until('heard'), `from /one ${APP.slice(0, -1)} true`);
  assert.equal(s.popups.length, 1);
  assert.equal(s.popups[0].url, `${APP}one`);
});

test("a shadow root in a window's document takes a scoped registry of its opener's, and the opener's define upgrades what is in it", async () => {
  // WPT's scoped-registry-define-upgrade-criteria: the popup's realm turned
  // the opener's registry down as no CustomElementRegistry of its own, and
  // once it took it, the opener's define found no document of the popup's
  // in the registry's scoped document set
  const s = await scene(
    pressed(`
      const registry = new CustomElementRegistry();
      const w = window.open('about:blank');
      const host = w.document.createElement('div');
      const shadow = host.attachShadow({ mode: 'open', customElementRegistry: registry });
      shadow.innerHTML = '<x-pop></x-pop>';
      const node = shadow.querySelector('x-pop');
      w.document.body.appendChild(host);
      class Pop extends HTMLElement {}
      registry.define('x-pop', Pop);
      console.log('upgraded', node instanceof Pop, node.customElementRegistry === registry);
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('upgraded'), 'true true');
});

test('a window opened at about:blank with a fragment is at it at once, and its initial about:blank tells no entry changes', async () => {
  // HTML's window open steps: an `about:blank` address is no navigation,
  // its query or fragment the document's at once, and an initial
  // `about:blank` has its entries and events disabled (WPT's
  // currententrychange-event/navigate-from-initial-about-blank-same-doc-popup)
  const s = await scene(
    pressed(`
      const w = window.open('about:blank#1');
      w.navigation.oncurrententrychange = () => console.log('changed');
      console.log('at', w.location.href);
      w.location.href = 'about:blank#2';
      console.log('then', w.location.href);
      setTimeout(() => console.log('done'), 40);
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('at'), 'about:blank#1');
  assert.equal(await s.until('then'), 'about:blank#2');
  await s.until('done');
  assert.ok(!s.logs.some((l) => l.includes('changed')), s.logs.join('\n'));
});

test("an about:blank window's cookies and site for cookies are its opener's, and its frame's first document reads its page's", async () => {
  // WPT's cookies/samesite/about-blank-subresource and -toplevel: a window
  // `window.open("")` made asked as of no site, and its Lax and Strict
  // cookies stayed home; and cookies/navigated-away: a frame's first
  // `about:blank` read none of its page's
  const jar = new CookieJar();
  jar.store(
    APP,
    [
      'plain=1; Path=/',
      'lax=1; Path=/; SameSite=Lax',
      'strict=1; Path=/; SameSite=Strict',
    ],
    {
      http: true,
      sameSite: true,
      topLevel: true,
    },
  );
  const s = await scene(
    `<iframe id="f"></iframe>` +
      pressed(`
      console.log('frame', document.getElementById('f').contentDocument.cookie);
      const w = window.open('');
      console.log('window', w.document.cookie);
      w.fetch('${APP}data').then(() => console.log('fetched'));
    `),
    { [`${APP}data`]: 'ok' },
    { cookies: jar },
  );
  await s.press();
  const all = 'plain=1; lax=1; strict=1';
  assert.equal(await s.until('frame'), all);
  assert.equal(await s.until('window'), all);
  await s.until('fetched');
  assert.deepEqual(
    s.sites.filter((x) => x.startsWith(`${APP}data`)),
    [`${APP}data ${APP}`],
    "the window's request says its opener's site",
  );
});

test('a popup login comes home: another origin, a redirect, and the callback posts to its opener and closes', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}login', 'login', 'popup,width=400,height=300');
      addEventListener('message', (e) => {
        console.log('code', e.data.code, e.origin, e.source === w);
        setTimeout(() => console.log('closed', w.closed), 40);
      });
      console.log('crossed', w.closed);
    `),
    {
      [`${PROVIDER}login`]: page(
        `console.log('provider', typeof opener, opener !== null);
         location.href = '${PROVIDER}authorize';`,
      ),
      [`${PROVIDER}authorize`]: { redirect: `${APP}callback?code=abc` },
      [`${APP}callback?code=abc`]: page(
        `const code = new URLSearchParams(location.search).get('code');
         window.opener.postMessage({ code }, window.origin);
         window.close();`,
      ),
    },
  );
  await s.press();
  assert.equal(await s.until('crossed'), 'false');
  assert.equal(await s.until('provider'), 'object true');
  assert.equal(await s.until('code'), `abc ${APP.slice(0, -1)} true`);
  assert.equal(await s.until('closed'), 'true');
  await s.when(() => s.shown().length === 1, 'the popup still showed');
  assert.deepEqual(s.requests, [
    `GET ${PROVIDER}login`,
    `GET ${PROVIDER}authorize`,
  ]);
  assert.deepEqual(s.popups[0].features, {
    noopener: false,
    noreferrer: false,
    popup: true,
    width: 400,
    height: 300,
  });
});

test('the opener polls: another origin refuses it, and the callback answers it once it is home', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}login');
      const timer = setInterval(() => {
        try {
          const at = w.location.href;
          if (at === 'about:blank') return;
          clearInterval(timer);
          console.log('home', at, w.document.title);
          w.close();
          console.log('closed', w.closed);
        } catch (e) {
          if (!self.refused) {
            self.refused = true;
            console.log('refused', e.name);
            w.location.href = '${APP}callback';
          }
        }
      }, 5);
    `),
    {
      [`${PROVIDER}login`]: page(``),
      [`${APP}callback`]: `<!doctype html><title>done</title><body>done`,
    },
  );
  await s.press();
  assert.equal(await s.until('refused'), 'SecurityError');
  assert.equal(await s.until('home'), `${APP}callback done`);
  assert.equal(await s.until('closed'), 'true');
});

test('a window opened at a javascript: URL runs it in its about:blank, where the opener’s policy lets it, and a violation is the opener’s', async () => {
  const run = "javascript:opener.postMessage('ran', '*')";
  const hash = createHash('sha256').update(run).digest('base64');
  const policed = (policy: string): string =>
    `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"></head>` +
    `<body style="margin:0"><div style="height:100px">page</div><script nonce="n">` +
    `addEventListener('message', (e) => console.log('heard', e.data));` +
    `document.addEventListener('securitypolicyviolation', (e) => console.log('refused', e.blockedURI, e.violatedDirective));` +
    `addEventListener('mousedown', () => { window.open(${JSON.stringify(run)}); });` +
    `</script></body></html>`;
  const allowed = await scene(
    policed(`script-src 'nonce-n' 'unsafe-hashes' 'sha256-${hash}'`),
    {},
  );
  await allowed.press();
  assert.equal(await allowed.until('heard'), 'ran');
  // the host is handed the window at the address it shows, which no host
  // could load a javascript: URL at
  assert.equal(allowed.popups[0].url, 'about:blank');
  const refused = await scene(policed(`script-src 'nonce-n'`), {});
  await refused.press();
  assert.equal(await refused.until('refused'), 'inline script-src-elem');
  assert.equal(refused.popups.length, 1, 'the window opens all the same');
  assert.ok(!refused.logs.some((l) => l.includes('heard')));
});

test("an opener that sends its window to a javascript: URL is held to its own policy, and the violation is the opener's", async () => {
  // WPT's content-security-policy/navigation/to-javascript-parent-
  // initiated-*: the request's policy container is the document that asked
  // for it, and the window's realm asked only its own, which here has none
  const run = "javascript:opener.postMessage('ran', '*')";
  const s = await scene(
    `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="script-src 'nonce-n'"></head>` +
      `<body style="margin:0"><div style="height:100px">page</div><script nonce="n">` +
      `addEventListener('message', (e) => console.log('heard', e.data));` +
      `document.addEventListener('securitypolicyviolation', (e) => console.log('refused', e.blockedURI, e.violatedDirective, e.originalPolicy));` +
      `addEventListener('mousedown', () => {` +
      `  const w = window.open('${APP}child');` +
      `  setTimeout(() => { w.location.href = ${JSON.stringify(run)}; }, 300);` +
      `});` +
      `</script></body></html>`,
    { [`${APP}child`]: `<!doctype html><title>child</title><p>child` },
  );
  await s.press();
  assert.equal(
    await s.until('refused'),
    "inline script-src-elem script-src 'nonce-n'",
  );
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!s.logs.some((l) => l.includes('heard')));
});

test("a refresh written into a window's about:blank sends the window where it names", async () => {
  // WPT's fetch/metadata/generated/element-meta-refresh: what is written
  // into a window's about:blank is put in its place with no load of its
  // own, and the refresh ran only at a document's load
  const s = await scene(
    pressed(`
      addEventListener('message', (e) => console.log('heard', e.data));
      const w = window.open();
      w.document.open();
      w.document.write('<meta http-equiv="Refresh" content="0; URL=${APP}r">');
      w.document.close();
    `),
    {
      [`${APP}r`]: `<!doctype html><script>opener.postMessage('arrived ' + location.href, '*')</script>`,
    },
  );
  await s.press();
  assert.equal(await s.until('heard'), `arrived ${APP}r`);
});

test('window.open answers at once with a document a page may write', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('', 'report', 'width=300,height=200');
      w.document.write('<!doctype html><title>made</title><body><p id=p>written</p>');
      w.document.close();
      console.log('title', w.document.title);
      console.log('p', w.document.getElementById('p').textContent);
      const made = document.createElement('b');
      made.textContent = 'moved';
      w.document.body.appendChild(made);
      console.log('held', w.document.body.lastChild.textContent, w.document.body.children.length);
      const again = window.open('', 'report');
      console.log('same', again === w);
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('title'), 'made');
  assert.equal(await s.until('p'), 'written');
  assert.equal(await s.until('held'), 'moved 2');
  assert.equal(await s.until('same'), 'true');
  assert.equal(s.popups.length, 1, 'a name finds the window it named');
});

test("what a page writes into a window's about:blank is read as it is written: its scripts run in order, an external one holding the parse, at its opener's address, and its load is told", async () => {
  // WPT's addWindow-urlType?urlType=blank: put in its place whole, the
  // inline script ran before the ones above it, which it needed
  const s = await scene(
    pressed(`
      const w = window.open();
      w.document.write('<!doctype html><title>made</title><script>window.first = 1<\\/script>');
      console.log('at once', w.first, w.document.title);
      const kept = w.document.head;
      w.document.write('<script src="${APP}part.js"><\\/script><p id=p>in</p>' +
        '<script>opener.said(typeof part, document.getElementById("p").textContent, location.href, document.baseURI)<\\/script>');
      window.said = (...all) => console.log('in order', all.join(' '), kept === w.document.head);
      w.document.close();
      w.onload = () => {
        console.log('loaded', w.document.readyState);
        w.location.hash = 'on';
        console.log('fragment', w.location.href, w.document.title);
      };
    `),
    { [`${APP}part.js`]: 'function part() {}' },
  );
  await s.press();
  assert.equal(await s.until('at once'), '1 made');
  assert.equal(await s.until('in order'), `function in ${APP} ${APP} true`);
  assert.equal(await s.until('loaded'), 'complete');
  assert.equal(await s.until('fragment'), `${APP}#on made`);
});

test("a window opened with an opener has a copy of its opener's sessionStorage as it opened, which neither shares again, and a name that finds it copies nothing", async () => {
  // WPT's webstorage/storage_session_window_open, _reopen and
  // event_session_window_open_scope: every window of the process shared one
  const s = await scene(
    pressed(`
      const heard = [];
      addEventListener('storage', (e) => heard.push(e.key));
      sessionStorage.setItem('kept', 'yes');
      const w = window.open('', 'held');
      sessionStorage.setItem('later', 'no');
      console.log('copied', [w.sessionStorage.getItem('kept'), w.sessionStorage.getItem('later')].map(String).join(' '));
      w.sessionStorage.setItem('own', '1');
      console.log('apart', String(sessionStorage.getItem('own')));
      const again = window.open('', 'held');
      console.log('again', [again === w, again.sessionStorage.getItem('later')].map(String).join(' '));
      setTimeout(() => console.log('quiet', heard.join(',') || 'none'), 50);
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('copied'), 'yes null');
  assert.equal(await s.until('apart'), 'null');
  assert.equal(await s.until('again'), 'true null');
  assert.equal(await s.until('quiet'), 'none');
});

test('a property a page fixes on a window it opened is one that window keeps, through every document', async () => {
  // the proxy over a popup keeps ECMAScript's invariants (10.5.6): a trap
  // that said true of a fixed property its target did not hold threw
  const s = await scene(
    pressed(`
      const w = window.open('', 'fixed');
      const P = function P() {};
      try {
        Object.defineProperty(w, 'Promise', { value: P, writable: true, enumerable: false, configurable: false });
        console.log('defined', 'yes');
      } catch (e) {
        console.log('defined', e.message);
      }
      const d = Object.getOwnPropertyDescriptor(w, 'Promise');
      console.log('read', [w.Promise === P, d.value === P, d.configurable, 'Promise' in w, delete w.Promise].join(' '));
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('defined'), 'yes');
  assert.equal(await s.until('read'), 'true true false true false');
});

test('what a page puts on a window before its document comes stays on it', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${APP}one');
      w.handed = 'kept';
      w.addEventListener('load', () => console.log('loaded', w.location.pathname));
    `),
    { [`${APP}one`]: page(`console.log('read', self.handed);`) },
  );
  await s.press();
  assert.equal(await s.until('read'), 'kept');
  assert.equal(await s.until('loaded'), '/one');
});

test('with no host window.open answers null and hands the address on as a tab', async () => {
  const s = await scene(
    pressed(`console.log('got', window.open('${APP}one'));`),
    {},
    { popups: null },
  );
  await s.press();
  assert.equal(await s.until('got'), 'null');
  assert.deepEqual(s.tabs, [`${APP}one`]);
  assert.equal(s.popups.length, 0);
});

test('a host that says no leaves window.open null', async () => {
  const s = await scene(
    pressed(`console.log('got', window.open('${APP}one'));`),
    {},
    { refuse: true },
  );
  await s.press();
  assert.equal(await s.until('got'), 'null');
});

test('with no press behind it a window is blocked, and one press opens one', async () => {
  const blocked: string[] = [];
  const s = await scene(
    page(`
      console.log('early', window.open('${APP}one'));
      addEventListener('mousedown', () => {
        const first = window.open('${APP}two');
        const second = window.open('${APP}three');
        console.log('opened', first !== null, second === null);
      });
    `),
    {},
    { popups: { blocked: (url) => void blocked.push(url) } },
  );
  assert.equal(await s.until('early'), 'null');
  assert.deepEqual(blocked, [`${APP}one`]);
  await s.press();
  assert.equal(await s.until('opened'), 'true true');
});

test('noopener and noreferrer open a tab, and hand nothing back', async () => {
  const s = await scene(
    pressed(`
      console.log('a', window.open('${APP}a', '_blank', 'noopener'));
      console.log('b', window.open('${APP}b', '_blank', 'noreferrer'));
      console.log('c', window.open('${APP}c', '', 'noopener=0') !== null);
    `),
    {},
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('a'), 'null');
  assert.equal(await s.until('b'), 'null');
  assert.equal(await s.until('c'), 'true');
  assert.deepEqual(s.tabs, [`${APP}a`, `${APP}b`]);
});

test("a window a link opens is asked for under the link's own referrer policy", async () => {
  // HTML 4.6.4: one of the page's group, whose host reads its sender
  const s = await scene(
    pressed(`
      ['', 'referrerpolicy="origin"', 'referrerpolicy="no-referrer"'].forEach(function (said, i) {
        document.body.insertAdjacentHTML('beforeend',
          '<a target="_blank" rel="opener" ' + said + ' href="${APP}w' + i + '"></a>');
        document.body.lastElementChild.click();
      });
      console.log('done');
    `),
    {},
    { popups: { unblocked: true } },
  );
  await s.press();
  await s.until('done');
  assert.deepEqual(
    s.popups.map((p) => [p.source?.referrer ?? null, p.source?.referrerPolicy]),
    [
      [APP, ''],
      [APP, 'origin'],
      [null, ''],
    ],
  );
});

test('an invalid address throws, as HTML has it', async () => {
  const s = await scene(
    pressed(`
      try { window.open('https://example.com:port/'); } catch (e) { console.log('threw', e.name); }
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('threw'), 'SyntaxError');
});

test('opener may be disowned, and replaced by a value of the page', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${APP}a');
      addEventListener('message', (e) => console.log(e.data));
      self.w = w;
    `),
    {
      [`${APP}a`]: page(`
        const up = opener;
        const get = Object.getOwnPropertyDescriptor(self, 'opener').get;
        console.log('desc', typeof get, get.call(self) === up);
        self.opener = null;
        console.log('gone', self.opener, up.closed);
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('desc'), 'function true');
  assert.equal(await s.until('gone'), 'null false');
});

test('a link names a window, and a form posts into one', async () => {
  const s = await scene(
    page(`
      addEventListener('mousedown', () => {
        const a = document.createElement('a');
        a.href = '${APP}a';
        a.target = 'side';
        document.body.append(a);
        a.click();
      });
    `),
    { [`${APP}a`]: page(`console.log('name', self.name, opener !== null);`) },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('name'), 'side true');
});

test('a link whose target holds a newline and a < opens a tab with no name, as _blank', async () => {
  // HTML 4.6.5, "get an element's target", step 3 (WPT's
  // dangling-markup-window-name): it is markup left open, which a name would
  // read on to, so it is `_blank`
  const s = await scene(
    page(`
      addEventListener('mousedown', () => {
        const a = document.createElement('a');
        a.href = '${APP}a';
        a.target = '\\n<side';
        document.body.append(a);
        a.click();
      });
    `),
    {},
    { popups: { unblocked: true } },
  );
  await s.press();
  await s.when(() => s.tabs.length > 0, 'no tab opened');
  assert.deepEqual(s.tabs, [`${APP}a`]);
  assert.equal(s.popups.length, 0);
});

test("a window a page opens hears a resize as it is first shown, at its opener's size too", async () => {
  // WPT's open-close/open_fires_resize: a window has its opener's size until
  // it is shown, so one shown at that size had never changed
  for (const alike of [false, true]) {
    const s = await scene(
      pressed(`
        (async () => {
          for (const features of ['width=200,height=150', 'popup', '']) {
            const w = window.open('about:blank', '_blank', features);
            await new Promise((go) => (w.onresize = go));
            console.log('resized ' + (features || 'plain'), w.innerWidth);
          }
        })();
      `),
      {},
      { popups: { unblocked: true }, alike },
    );
    await s.press();
    const width = alike ? '640' : '200';
    assert.equal(await s.until('resized width=200,height=150'), width);
    assert.equal(await s.until('resized popup'), width);
    assert.equal(await s.until('resized plain'), width);
  }
});

test('a window a page opens hears no resize before the host shows it, however long that takes', async () => {
  // until a view drew it, its size was its opener's, 640: a frame that came
  // before the view did told the page of it
  for (const late of [150, 1500]) {
    const s = await scene(
      pressed(`
        const w = window.open('about:blank');
        const sizes = [];
        w.onresize = () => {
          sizes.push(w.innerWidth);
          setTimeout(() => console.log('sizes', sizes.join(' ')), 50);
        };
      `),
      {},
      { popups: { unblocked: true }, late },
    );
    await s.press();
    assert.equal(await s.until('sizes'), '200');
  }
});

test('a frame of another origin in a window a page opens answers the page, not the window it is in', async () => {
  // WPT's origin-keyed-agent-clusters/about-blank-popup: the frame had no
  // name for the page, and took its message for its own parent's
  const s = await scene(
    pressed(`
      const popup = window.open();
      addEventListener('message', (e) => {
        console.log('heard ' + e.data, e.source === popup.frames[0], e.origin);
        if (e.data === 'first') popup.frames[0].postMessage('hello', '*');
      });
      const f = popup.document.createElement('iframe');
      f.src = '${PROVIDER}child';
      popup.document.body.append(f);
    `),
    {
      [`${PROVIDER}child`]:
        '<!doctype html><body><script>onmessage = (e) => e.source.postMessage("re " + e.data, "*");' +
        'top.opener.postMessage("first", "*");</script>',
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  const provider = PROVIDER.slice(0, -1);
  assert.equal(await s.until('heard first'), `true ${provider}`);
  assert.equal(await s.until('heard re hello'), `true ${provider}`);
});

test("a message from an about:blank window is from its opener's origin, and a sandbox's from none", async () => {
  const s = await scene(
    pressed(`
      const popup = window.open();
      addEventListener('message', (e) => console.log('heard ' + e.data, e.origin));
      const script = popup.document.createElement('script');
      script.text = 'addEventListener("message", (e) => opener.postMessage("own " + e.origin, "*"));' +
        'opener.postMessage("blank", "*");' +
        'postMessage(1, "${APP}");';
      popup.document.body.append(script);
      const f = document.createElement('iframe');
      f.sandbox = 'allow-scripts';
      f.srcdoc = '<script>onmessage = (e) => parent.postMessage("sandbox " + e.origin, "*"); postMessage(1, "*");<\\/script>';
      document.body.append(f);
    `),
    {},
    { popups: { unblocked: true } },
  );
  await s.press();
  const app = APP.slice(0, -1);
  assert.equal(await s.until('heard blank'), app);
  assert.equal(await s.until('heard own'), `${app} ${app}`);
  assert.equal(await s.until('heard sandbox'), 'null null');
});

test('a link whose address is no URL sends its window nowhere, and its document stays', async () => {
  // WPT's navigate-to-unparseable-url: the host was handed an address
  // no network can load, and the runner's window showed an error page
  const s = await scene(
    pressed(`
      const w = window.open('${APP}one');
      w.onload = () => {
        w.onpagehide = () => console.log('left');
        const a = w.document.createElement('a');
        a.href = '${APP.slice(0, -1)}:notaport/two';
        w.document.body.append(a);
        a.click();
        console.log('clicked', a.href);
        setTimeout(() => console.log('stayed', w.location.href), 100);
      };
    `),
    { [`${APP}one`]: page('') },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('stayed'), `${APP}one`);
  assert.ok(
    !s.logs.some((l) => l.startsWith('link: ') || l.includes('left')),
    s.logs.join('\n'),
  );
});

test('the host hears focus, and closing it by hand tells the opener', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('', 'x');
      self.w = w;
      w.focus();
      const poll = setInterval(() => {
        if (!w.closed) return;
        clearInterval(poll);
        console.log('closed', w.closed);
      }, 5);
    `),
    {},
  );
  let focused = 0;
  await s.press();
  await s.when(() => s.popups.length === 1, 'nothing opened');
  s.popups[0].onFocus(() => (focused += 1));
  await act(async () => s.popups[0].close());
  assert.equal(await s.until('closed'), 'true');
  assert.equal(s.popups[0].closed, true);
  assert.equal(focused, 0);
});

test("window.close in a tab is the host's, and says whether it stands alone", async () => {
  const closes: boolean[] = [];
  const s = await scene(
    page(`window.close(); console.log('done', window.closed);`),
    {},
    { close: (alone) => void closes.push(alone) },
  );
  assert.equal(await s.until('done'), 'false');
  assert.deepEqual(closes, [true]);
});

test('an opener that navigates keeps its popup, which reaches its next document', async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${PROVIDER}side', 'side');
      addEventListener('message', (e) => {
        if (e.data === 'ready') location.href = '${APP}next';
      });
    `),
    {
      [`${PROVIDER}side`]: page(`
        opener.postMessage('ready', '*');
        addEventListener('message', (e) => console.log('told', e.data, e.origin));
        const was = opener;
        const ask = setInterval(() => was.postMessage('ask', '*'), 20);
      `),
      [`${APP}next`]: page(`
        addEventListener('message', (e) => {
          if (e.data !== 'ask') return;
          e.source.postMessage('from the next document', '*');
          console.log('source', e.origin);
        });
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('source'), PROVIDER.slice(0, -1));
  assert.equal(
    await s.until('told'),
    `from the next document ${APP.slice(0, -1)}`,
  );
  assert.equal(s.popups.length, 1, 'the popup stayed');
});

test("an opener that sets its popup's location to a relative URL sends it where the URL is from the opener, not from the popup's address", async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${APP}deep/start');
      addEventListener('message', (e) => {
        console.log('heard', e.data);
        // relative to the entry settings object, this page's (HTML 7.2.4),
        // not to the popup's own address under deep/
        if (e.data === 'start') w.location.href = 'next';
      });
    `),
    {
      [`${APP}deep/start`]: page(`opener.postMessage('start', '*');`),
      [`${APP}next`]: page(`opener.postMessage('next', '*');`),
      [`${APP}deep/next`]: page(`opener.postMessage('wrong', '*');`),
    },
  );
  await s.press();
  await s.when(
    () => s.logs.some((l) => l === 'log: heard next'),
    'the popup went where the URL is from the opener',
  );
  assert.ok(
    !s.requests.includes(`GET ${APP}deep/next`),
    'nothing went to the popup-relative address',
  );
});

test('another origin reaches what crosses origins and nothing else', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}side');
      addEventListener('message', () => {
        const refuses = (read) => { try { read(); return 'read'; } catch (e) { return e.name; } };
        console.log('document', refuses(() => w.document));
        console.log('href', refuses(() => w.location.href));
        console.log('set', refuses(() => { w.foo = 1; }));
        console.log('search', refuses(() => w.location.search));
        console.log('ok', w.closed, w.length, w.self === w, w.top === w, w.opener === window);
        w.postMessage('wrong', '${APP}');
        w.postMessage('right', '${PROVIDER.slice(0, -1)}');
        try { w.document; } catch (e) {
          console.log('host', e instanceof DOMException, (() => { try { return e.constructor.constructor('return typeof process')(); } catch (x) { return x.name; } })());
        }
      }, { once: true });
    `),
    {
      [`${PROVIDER}side`]: page(`
        addEventListener('message', (e) => console.log('got', e.data));
        opener.postMessage('up', '*');
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('document'), 'SecurityError');
  assert.equal(await s.until('href'), 'SecurityError');
  assert.equal(await s.until('set'), 'SecurityError');
  assert.equal(await s.until('search'), 'SecurityError');
  assert.equal(await s.until('ok'), 'false 0 true true true');
  assert.equal(await s.until('host'), 'true undefined');
  assert.equal(await s.until('got'), 'right');
  assert.ok(!s.logs.some((l) => l.includes('wrong')));
});

/** The ways a page writes one, each of which `URL` makes the same address. */
const SCRIPT_URLS = [
  'javascript:parent.ran = 1',
  'JaVaScRiPt:parent.ran = 1',
  '  javascript:parent.ran = 1',
  'java\tscript:parent.ran = 1',
  'java\nscript:parent.ran = 1',
];

test('a window of another origin is sent to no javascript: URL: the navigation ends, and the host hears of none', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}side', 'side');
      addEventListener('message', () => {
        for (const url of ${JSON.stringify(SCRIPT_URLS)}) {
          w.location = url;
          w.location.href = url;
          w.location.replace(url);
        }
        window.open('javascript:parent.ran = 1', 'side');
        console.log('sent');
        w.postMessage('still there?', '*');
      }, { once: true });
    `),
    {
      [`${PROVIDER}side`]: page(`
        addEventListener('message', (e) => e.source.postMessage('alive', '*'));
        opener.postMessage('up', '*');
      `),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  await s.until('sent');
  await act(() => new Promise((r) => setTimeout(r, 60)));
  const sent = s.requests.filter((r) => /script:/i.test(r));
  assert.deepEqual(sent, [], 'the host was asked to go there');
  assert.ok(
    s.shown().includes(`${PROVIDER}side`),
    `the popup stayed on its page: ${s.shown()}`,
  );
});

test('a window of another origin is still sent to a place, so what is refused is the script and not the navigation', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}side', 'side');
      addEventListener('message', () => {
        w.location = '${PROVIDER}next';
      }, { once: true });
    `),
    {
      [`${PROVIDER}side`]: page(`opener.postMessage('up', '*');`),
      [`${PROVIDER}next`]: page(`console.log('arrived');`),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  await s.when(() => s.requests.includes(`GET ${PROVIDER}next`), 'not sent');
});

test('a frame of another origin is sent to no javascript: URL, and stays on its page', async () => {
  const s = await scene(
    pressed(`
      const frame = document.querySelector('iframe');
      frame.addEventListener('load', () => console.log('frame loaded again'));
      for (const url of ${JSON.stringify(SCRIPT_URLS)}) {
        frame.contentWindow.location = url;
      }
      // past the task such a navigation would unload the frame in
      setTimeout(() => {
        console.log('sent');
        frame.contentWindow.postMessage('still there?', '*');
      }, 30);
    `).replace(
      '<div style="height:100px">page</div>',
      `<div style="height:20px">page</div><iframe src="${PROVIDER}frame" style="width:100px;height:40px"></iframe>`,
    ),
    {
      [`${PROVIDER}frame`]: page(`
        addEventListener('message', (e) => console.log('frame heard', e.data));
        addEventListener('pagehide', () => console.log('frame left'));
      `),
    },
    { popups: { unblocked: true } },
  );
  await s.when(() => s.requests.includes(`GET ${PROVIDER}frame`), 'no frame');
  await act(() => new Promise((r) => setTimeout(r, 60)));
  await s.press();
  await s.until('sent');
  assert.equal(
    await s.until(`[frame ${PROVIDER}frame] frame heard`),
    'still there?',
  );
  assert.ok(
    !s.logs.some((l) => /frame (left|loaded)/.test(l)),
    s.logs.join('\n'),
  );
  assert.deepEqual(
    s.requests.filter((r) => /script:/i.test(r)),
    [],
  );
  assert.equal(
    s.requests.filter((r) => r === `GET ${PROVIDER}frame`).length,
    1,
    'loaded once',
  );
});

test("a frame behind a parent of another origin has the page for its top: its own origin's window, or one of another origin that it posts to and hears from", async () => {
  // HTML 7.2.3: a window of another origin says nothing of what is above
  // it, so the top is the host's to say. A frame of the page's origin
  // behind one of another reaches the page's document, and one of a third
  // origin posts to the page past the frame between, and is answered
  const grand = (tag: string) =>
    page(`
      const refuses = (go) => { try { return go(); } catch (x) { return x.name; } };
      addEventListener('message', (e) => console.log('${tag} heard', e.data));
      console.log('${tag} top', top === parent, refuses(() => top.document.title),
        parent.parent === top, top.top === top, top.length);
      top.postMessage('${tag}', '*');
    `);
  const s = await scene(
    page(`
      document.title = 'the page';
      const f = document.createElement('iframe');
      f.src = '${PROVIDER}between';
      document.body.append(f);
      addEventListener('message', (e) => {
        console.log('page heard ' + e.data, e.origin, e.source === f.contentWindow);
        e.source.postMessage('back ' + e.data, '*');
      });
    `),
    {
      [`${PROVIDER}between`]: page(`
        for (const src of ['${APP}own', 'https://third.test/other']) {
          const f = document.createElement('iframe');
          f.src = src;
          document.body.append(f);
        }
      `),
      [`${APP}own`]: grand('own'),
      ['https://third.test/other']: grand('other'),
    },
  );
  const own = `[frame ${PROVIDER}between] [frame ${APP}own]`;
  const other = `[frame ${PROVIDER}between] [frame https://third.test/other]`;
  assert.equal(await s.until(`${own} own top`), 'false the page true true 1');
  assert.equal(
    await s.until(`${other} other top`),
    'false SecurityError true true 1',
  );
  assert.equal(await s.until('page heard own'), `${APP.slice(0, -1)} false`);
  assert.equal(await s.until('page heard other'), 'https://third.test false');
  assert.equal(await s.until(`${own} own heard`), 'back own');
  assert.equal(await s.until(`${other} other heard`), 'back other');
});

test("a blob URL one realm made loads in a frame another realm of the page puts in, of the URL's origin", async () => {
  // File API 8.3: the blob URL store is the agent's, not a realm's, so a
  // window's frame finds the opener's blob, as WPT's RemoteContextHelper
  // has another window frame a blob its test page made
  const s = await scene(
    pressed(`
      window.u = URL.createObjectURL(new Blob(['<p>from the opener</p>'], { type: 'text/html' }));
      window.open('${APP}popup');
    `),
    {
      [`${APP}popup`]: page(`
        const f = document.createElement('iframe');
        f.onload = () => console.log('framed', f.contentDocument.body.textContent);
        f.src = opener.u;
        document.body.append(f);
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('framed'), 'from the opener');
});

test("a window opened at a blob URL its site's frame in another site's page made reads that URL itself", async () => {
  // WPT's BlobURL/cross-partition-self-fetch
  const s = await scene(
    pressed(`
      onmessage = (e) => { window.open(e.data); };
      document.body.innerHTML += '<iframe src="${PROVIDER}around"></iframe>';
    `),
    {
      [`${PROVIDER}around`]: page(`
        document.body.innerHTML = '<iframe src="${APP}maker"></iframe>';
      `),
      [`${APP}maker`]: page(`
        const html = '<!doctype html><script>fetch(location.href).then((r) => r.text())' +
          '.then((t) => console.log("itself", t.length > 0), () => console.log("itself", "refused"));<\\/script>';
        top.postMessage(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '*');
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('itself'), 'true');
});

test('a window sent to about:blank before what it opened at came keeps its window, which hears the load, and one sent on from there hears the one it goes to', async () => {
  // WPT's navigate-to-about-blank-while-initial-load-pending: the host reads
  // where the window goes as it mounts it, found `about:blank` and loaded
  // nothing, so the `load` never came
  const s = await scene(
    pressed(`
      const w = window.open('${APP}popup');
      w.location = 'about:blank';
      w.onload = () => {
        console.log('blank loaded', w.document.URL, w.document.readyState);
        w.document.body.textContent = 'written';
        setTimeout(() => console.log('still', w.document.body.textContent), 50);
      };
      const on = window.open('${APP}first', 'on');
      on.location = 'about:blank';
      on.onload = () => console.log('second loaded', on.document.URL);
      on.location = '${APP}second';
    `),
    {
      [`${APP}popup`]: page(`console.log('popup ran')`),
      [`${APP}first`]: page(`console.log('first ran')`),
      [`${APP}second`]: page(`console.log('second ran')`),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('blank loaded'), 'about:blank complete');
  assert.equal(await s.until('still'), 'written');
  assert.equal(await s.until('second loaded'), `${APP}second`);
  assert.deepEqual(
    s.logs.filter((l) => /(popup|first) ran$/.test(l)),
    [],
    s.logs.join('\n'),
  );
});

test("a frame of another origin in a popup reaches the popup's opener through its top, and posts to it", async () => {
  // HTML 7.2.3.1: `opener` is one of a cross-origin window's properties, so
  // a frame of another origin than its top reads the window that opened the
  // top, and a message to it comes from the frame's own window, which the
  // opener has of the popup's frames
  const s = await scene(
    pressed(`
      const w = window.open('${APP}popup');
      addEventListener('message', (e) => {
        console.log('page heard ' + e.data, e.origin, e.source === w.top[0]);
      });
    `),
    {
      [`${APP}popup`]: page(`
        const f = document.createElement('iframe');
        f.src = '${PROVIDER}framed';
        document.body.append(f);
      `),
      [`${PROVIDER}framed`]: page(`
        console.log('opener', top.opener !== null, top.opener === top.opener);
        top.opener.postMessage('hi', '*');
      `),
    },
  );
  await s.press();
  assert.equal(await s.until(`[frame ${PROVIDER}framed] opener`), 'true true');
  assert.equal(await s.until('page heard hi'), `${PROVIDER.slice(0, -1)} true`);
});

test("a page reaches the frames inside a frame of another origin, by index and by name: its own origin's window itself, and one of another origin", async () => {
  // HTML 7.2.3.3: a window of another origin answers for its child
  // navigables, enumerable by index and not by name, and says of its other
  // properties that they are not enumerable (WPT's cross-origin-objects).
  // `frames[0].length` read 0 and `frames[0][0]` threw
  const s = await scene(
    page(`
      const f = document.createElement('iframe');
      f.src = '${PROVIDER}between';
      document.body.append(f);
      const refuses = (go) => { try { return go(); } catch (x) { return x.name; } };
      let up = 0;
      addEventListener('message', (e) => {
        const w = frames[0];
        if (e.data === 'moved') {
          console.log('moved', e.source === w[1], e.origin);
          return;
        }
        if (e.data === 'own') console.log('from own', e.source === w[0]);
        if (++up < 2) return;
        console.log('count', w.length, Object.keys(w).join(), w[2 - 1] === w.other,
          refuses(() => w[2]), refuses(() => 'nothing' in w), 'close' in w);
        const own = Object.getOwnPropertyDescriptor(w, '1');
        const named = Object.getOwnPropertyDescriptor(w, 'other');
        console.log('told', own.enumerable, own.writable, named.enumerable,
          named.value === own.value, Object.getOwnPropertyDescriptor(w, 'length').enumerable,
          Reflect.ownKeys(w).slice(0, 2).join());
        console.log('own', w[0].document.title, w[0].marker);
        console.log('other', refuses(() => w[1].document), w[1].parent === w,
          w[1].top === window, w[1].length);
        w[1].location = 'https://third.test/moved';
      });
    `),
    {
      [`${PROVIDER}between`]: page(`
        for (const src of ['${APP}own', 'https://third.test/other']) {
          const f = document.createElement('iframe');
          f.src = src;
          f.name = src.split('/').pop();
          document.body.append(f);
        }
      `),
      [`${APP}own`]: page(`
        document.title = 'mine';
        window.marker = 7;
        top.postMessage('own', '*');
      `),
      ['https://third.test/other']: page(`top.postMessage('other', '*');`),
      ['https://third.test/moved']: page(`top.postMessage('moved', '*');`),
    },
  );
  assert.equal(await s.until('from own'), 'true');
  assert.equal(
    await s.until('count'),
    '2 0,1 true SecurityError SecurityError true',
  );
  assert.equal(await s.until('told'), 'true false false true false 0,1');
  assert.equal(await s.until('own'), 'mine 7');
  assert.equal(await s.until('other'), 'SecurityError true true 0');
  assert.equal(await s.until('moved'), 'true https://third.test');
});

test("a frame of the opener's origin in a popup of another origin reaches the opener as a window of its own origin, through a parent of another origin's opener", async () => {
  // WPT's localstorage-basic-partitioned: the frame posts to
  // `parent.opener` with `parent.opener.origin`, which only a window of its
  // own origin answers; it was handed the opener as one of another origin's
  const s = await scene(
    pressed(`
      window.marker = 'opener-page';
      window.open('${PROVIDER}popup');
      addEventListener('message', (e) => {
        console.log('page heard ' + e.data, e.origin);
      });
    `),
    {
      [`${PROVIDER}popup`]: page(`
        const f = document.createElement('iframe');
        f.src = '${APP}framed';
        document.body.append(f);
      `),
      [`${APP}framed`]: page(`
        const o = parent.opener;
        console.log('reached', o.origin, o.marker);
        o.postMessage('hi', o.origin);
      `),
    },
  );
  await s.press();
  assert.equal(
    await s.until(`[frame ${APP}framed] reached`),
    `${APP.slice(0, -1)} opener-page`,
  );
  assert.equal(await s.until('page heard hi'), APP.slice(0, -1));
});

test('a frame reaches the frame beside it through a parent of another origin: by index, a window of another origin that it posts to and hears from', async () => {
  // HTML 7.2.3.3: a window of another origin is still indexed, an index
  // past its frames is a SecurityError, and what it holds crosses origins
  // as any window does
  const s = await scene(
    page(`
      for (const src of ['${PROVIDER}a', 'https://third.test/b']) {
        const f = document.createElement('iframe');
        f.src = src;
        document.body.append(f);
      }
      let up = 0;
      addEventListener('message', () => {
        if (++up === 2) frames[0].postMessage('go', '*');
      });
    `),
    {
      [`${PROVIDER}a`]: page(`
        addEventListener('message', (e) => {
          if (e.data !== 'go') {
            console.log('heard', e.data, e.source === parent.frames[1]);
            return;
          }
          const sib = parent.frames[1];
          const refuses = (go) => { try { go(); return 'read'; } catch (x) { return x.name; } };
          console.log('reach', parent.length, parent.frames[0] === window,
            sib === parent.frames[1], refuses(() => sib.document),
            refuses(() => sib.location.href), refuses(() => parent.frames[2]));
          sib.postMessage('hi', '*');
        });
        parent.postMessage('up', '*');
      `),
      ['https://third.test/b']: page(`
        addEventListener('message', (e) => e.source.postMessage('back ' + e.data, '*'));
        parent.postMessage('up', '*');
      `),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(
    await s.until(`[frame ${PROVIDER}a] reach`),
    '2 true true SecurityError SecurityError SecurityError',
  );
  assert.equal(await s.until(`[frame ${PROVIDER}a] heard`), 'back hi true');
});

test("a frame of another origin's location is a replace and an href to set, and every other reach a SecurityError", async () => {
  const s = await scene(
    page(`
      const f = document.createElement('iframe');
      f.src = '${PROVIDER}frame';
      addEventListener('message', () => {
        const loc = f.contentWindow.location;
        const refuses = (go) => { try { go(); return 'ok'; } catch (e) { return e.name; } };
        const keys = ['assign', 'reload', 'toString', 'valueOf', 'hash', 'pathname', 'custom'];
        console.log('get', keys.map((k) => refuses(() => loc[k])).join(' '));
        console.log('set', ['hash', 'custom'].map((k) => refuses(() => { loc[k] = 'x'; })).join(' '));
        console.log('descriptor', ['hash', 'search', 'assign'].map((k) =>
          refuses(() => Object.getOwnPropertyDescriptor(loc, k))).join(' '));
        const href = Object.getOwnPropertyDescriptor(loc, 'href');
        const replace = Object.getOwnPropertyDescriptor(loc, 'replace');
        console.log('allowed', typeof loc.replace, href.get, typeof href.set,
          href.configurable, replace.writable, loc.then, refuses(() => loc.href),
          Object.getPrototypeOf(loc), Reflect.preventExtensions(loc),
          refuses(() => Object.defineProperty(loc, 'x', { value: 1 })),
          Object.keys(loc).join(','));
      }, { once: true });
      document.body.append(f);
    `),
    {
      [`${PROVIDER}frame`]: page(`parent.postMessage('up', '*');`),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(
    await s.until('get'),
    'SecurityError SecurityError SecurityError SecurityError SecurityError SecurityError SecurityError',
  );
  assert.equal(await s.until('set'), 'SecurityError SecurityError');
  assert.equal(
    await s.until('descriptor'),
    'SecurityError SecurityError SecurityError',
  );
  assert.equal(
    await s.until('allowed'),
    'function undefined function true false undefined SecurityError null false SecurityError',
  );
});

test("a frame's parent of another origin has a location of another origin's, which a read of its href refuses", async () => {
  // YouTube's embed tells that its top is of another origin by reading
  // `top.location.href` and waiting for the throw; read as undefined, it took
  // its top for its own origin's and read a property of it, which threw on a
  // press of its "video unavailable" screen
  const s = await scene(
    page(`
      for (const src of ['${PROVIDER}a', 'https://third.test/b']) {
        const f = document.createElement('iframe');
        f.src = src;
        document.body.append(f);
      }
    `),
    {
      [`${PROVIDER}a`]: page(`
        const refuses = (go) => { try { go(); return 'ok'; } catch (e) { return e.name; } };
        const across = (w) => { try { return !!w.location.href && false; } catch { return true; } };
        const up = top.location;
        console.log('parent', across(top), across(parent), up === top.location,
          typeof up.replace, up.then,
          ['assign', 'reload', 'toString', 'hash', 'origin'].map((k) => refuses(() => up[k])).join(' '),
          refuses(() => { up.hash = 'x'; }),
          refuses(() => Object.getOwnPropertyDescriptor(up, 'hash')),
          Object.getOwnPropertyDescriptor(up, 'href').get,
          Object.getPrototypeOf(up));
        addEventListener('message', () => {
          const beside = parent.frames[1].location;
          console.log('sibling', across(parent.frames[1]),
            beside === parent.frames[1].location, typeof beside.replace,
            refuses(() => beside.assign));
        });
        setTimeout(() => parent.frames[1].postMessage('go', '*'), 50);
      `),
      ['https://third.test/b']: page(`
        addEventListener('message', (e) => e.source.postMessage('back', '*'));
      `),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(
    await s.until(`[frame ${PROVIDER}a] parent`),
    'true true true function undefined SecurityError SecurityError SecurityError SecurityError SecurityError SecurityError SecurityError undefined null',
  );
  assert.equal(
    await s.until(`[frame ${PROVIDER}a] sibling`),
    'true true function SecurityError',
  );
});

test("a frame's fetch takes a Request of the page's, method, body and all, where it was read as a URL", async () => {
  // a frame with a realm of its own has a `Request` of its own, and the
  // page's was no instance of it
  const s = await scene(
    pressed(`
      const frame = document.querySelector('iframe');
      const request = new Request('${APP}taken', { method: 'POST', body: 'BODY' });
      frame.contentWindow.fetch(request).then(
        (r) => console.log('answered', r.status),
        (e) => console.log('answered', e.name),
      );
    `).replace(
      '<div style="height:100px">page</div>',
      `<div style="height:20px">page</div><iframe src="${APP}frame" style="width:100px;height:40px"></iframe>`,
    ),
    {
      [`${APP}frame`]: page(`console.log('frame');`),
      [`${APP}taken`]: 'taken',
    },
  );
  await s.when(() => s.requests.includes(`GET ${APP}frame`), 'no frame');
  await act(() => new Promise((r) => setTimeout(r, 60)));
  await s.press();
  await s.until('answered');
  assert.ok(s.requests.includes(`POST ${APP}taken`), s.requests.join('\n'));
});

test('a frame opens a window, and that window talks to the frame', async () => {
  const s = await scene(
    pressed(`
      const frame = document.querySelector('iframe');
      frame.contentWindow.postMessage('open', '*');
    `).replace(
      '<div style="height:100px">page</div>',
      `<div style="height:20px">page</div><iframe src="${PROVIDER}frame" style="width:100px;height:40px"></iframe>`,
    ),
    {
      [`${PROVIDER}frame`]: page(`
        addEventListener('message', (e) => {
          if (e.data === 'open') self.w = window.open('${PROVIDER}side', 'side');
          else console.log('frame heard', e.data, e.source === self.w);
        });
      `),
      [`${PROVIDER}side`]: page(`
        opener.postMessage('hello frame', '*');
        console.log('top', top === self, parent === self, frameElement);
      `),
    },
    { popups: { unblocked: true } },
  );
  await s.when(() => s.requests.includes(`GET ${PROVIDER}frame`), 'no frame');
  await act(() => new Promise((r) => setTimeout(r, 60)));
  await s.press();
  assert.equal(await s.until('top'), 'true true null');
  assert.equal(
    await s.until(`[frame ${PROVIDER}frame] frame heard`),
    'hello frame true',
  );
});

test('close is told at once and done in a task, and a name goes with it', async () => {
  const s = await scene(
    pressed(`
      const a = window.open('', 'same');
      console.log('open', a.closed, a.opener === self);
      a.close();
      console.log('closing', a.closed, a.opener === self);
      const b = window.open('', 'same');
      console.log('another', b !== a, a.closed, b.closed);
      setTimeout(() => {
        // its last document is still its WindowProxy's (HTML 7.2.3)
        console.log('gone', a.closed, a.opener, a.document.nodeType);
        b.close();
      }, 20);
    `),
    {},
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('open'), 'false true');
  assert.equal(await s.until('closing'), 'true true');
  assert.equal(await s.until('another'), 'true true false');
  assert.equal(await s.until('gone'), 'true null 9');
  await s.when(() => s.shown().length === 1, 'a window still showed');
});

test('a window with no opener that goes to another origin has no name there, and one with an opener keeps its own', async () => {
  // HTML 7.4.2.3, the browsing context name cleared at a cross-origin
  // navigation (WPT's clear-window-name and unset_context_name)
  const s = await scene(
    pressed(`
      window.open('${APP}alone', 'a');
      window.open('${APP}kept', 'b');
    `),
    {
      [`${APP}alone`]: page(`
        window.name = 'mine'; window.opener = null;
        location.href = '${PROVIDER}alone';
      `),
      [`${APP}kept`]: page(`
        window.name = 'mine';
        location.href = '${PROVIDER}kept';
      `),
      [`${PROVIDER}alone`]: page(`console.log('alone', JSON.stringify(name));`),
      [`${PROVIDER}kept`]: page(`console.log('kept', JSON.stringify(name));`),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('alone'), '""');
  assert.equal(await s.until('kept'), '"mine"');
});

test('a window a window opened has it for its opener, and a name finds it from anywhere', async () => {
  const s = await scene(
    pressed(`
      self.a = window.open('${APP}a', 'first');
    `),
    {
      [`${APP}a`]: page(`
        const b = window.open('${APP}b', 'second');
        console.log('from a', b.closed);
      `),
      [`${APP}b`]: page(`
        console.log('opener', opener.name, opener.opener.name === '', opener.opener === window.open('', 'none-of-these') ? 'x' : 'y');
        console.log('found', window.open('', 'first') === opener);
      `),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('opener'), 'first true y');
  assert.equal(await s.until('found'), 'true');
});

test('document.open() of a document with frames unloads theirs before it returns, asking them nothing, as a frame taken out is asked nothing', async () => {
  // WPT's unloading-documents/002 ('016789Z'): the frame's documents went at
  // the end of the task, and heard a beforeunload first. One with a script
  // has a realm of its own, and one with none is its page's to run
  const inner = (name: string, script: string): string =>
    `<!doctype html>${script}<body onbeforeunload="top.opener.say('${name} asked')" ` +
    `onpagehide="top.opener.say('${name} hides')" onunload="top.opener.say('${name} goes')">in`;
  const s = await scene(
    pressed(`
      const heard = [];
      window.say = (what) => {
        heard.push(what);
        if (what === 'end') console.log('heard', heard.join(', '));
      };
      window.open('${APP}opens');
    `),
    {
      [`${APP}opens`]: `<!doctype html><body>
        <iframe src="${APP}bare"></iframe><iframe src="${APP}live"></iframe>
        <iframe id=out src="${APP}out"></iframe><script>
        onload = () => setTimeout(() => {
          document.getElementById('out').remove();
          setTimeout(() => {
            opener.say('opens');
            document.open();
            opener.say('opened');
            document.write('written');
            document.close();
            opener.say('closed');
            setTimeout(() => opener.say('end'), 50);
          }, 50);
        }, 0);
      </script>`,
      [`${APP}bare`]: inner('bare', ''),
      [`${APP}live`]: inner('live', '<script>1</script>'),
      [`${APP}out`]: inner('out', '<script>1</script>'),
    },
  );
  await s.press();
  assert.equal(
    await s.until('heard'),
    'out hides, out goes, opens, bare hides, bare goes, live hides, live goes, opened, closed, end',
  );
});

test('a frame has an index and is counted, and a window has its bars', async () => {
  const s = await scene(
    page(`
      const before = window.length;
      const frame = document.createElement('iframe');
      document.body.append(frame);
      console.log('frames', before, window.length, window[0] === frame.contentWindow, window[1]);
      console.log('bars', window.locationbar.visible, window.toolbar.visible, window.locationbar !== window.toolbar);
      addEventListener('mousedown', () => {
        const w = window.open('${APP}a', '', 'popup');
        const x = window.open('${APP}a');
        console.log('window bars', w.toolbar.visible, x === null);
      });
    `),
    {},
  );
  assert.equal(await s.until('frames'), '0 1 true undefined');
  assert.equal(await s.until('bars'), 'true true true');
  await s.press();
  assert.equal(await s.until('window bars'), 'false true');
});

test('a page that awaits a window hears it, with no task of its own to wake it', async () => {
  const s = await scene(
    pressed(`
      (async () => {
        const w = window.open('${APP}one');
        await new Promise((go) => (w.onload = go));
        console.log('loaded', w.location.pathname);
        const told = await new Promise((go) => (w.tell = go));
        console.log('told', told);
      })();
    `),
    {
      [`${APP}one`]: page(
        `addEventListener('load', () => setTimeout(() => self.tell('from its script'), 0));`,
      ),
    },
  );
  await s.press();
  assert.equal(await s.until('loaded'), '/one');
  assert.equal(await s.until('told'), 'from its script');
});

/** A page of a real address, which a worker can control: its host, a network
 *  and a keeper, and a window for each it opens, as a tab holds them. */
async function controlled(
  pages: Record<
    string,
    string | { status?: number; headers: Headers; body: string }
  >,
  t: { after(fn: () => unknown): void },
): Promise<{
  url(path: string): string;
  logs: string[];
  tabs: string[];
  popups: HtmlPopup[];
  asked: string[];
  notes: ReturnType<typeof memoryNotifications>;
  until(prefix: string): Promise<string>;
  press(): Promise<void>;
}> {
  const notes = memoryNotifications();
  const asked: string[] = [];
  const server = createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0];
    asked.push(path);
    const page = pages[path];
    const {
      status = 200,
      headers = [],
      body = 'none',
    } = typeof page === 'string' ? { body: page } : (page ?? { status: 404 });
    response.writeHead(status, {
      'content-type': path.endsWith('.js') ? 'text/javascript' : 'text/html',
      ...Object.fromEntries(headers),
    });
    response.end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(
    () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  );
  const port = (server.address() as AddressInfo).port;
  const url = (path: string) => `http://localhost:${port}${path}`;
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const logs: string[] = [];
  const tabs: string[] = [];
  const popups: HtmlPopup[] = [];
  let setOpened: (popup: HtmlPopup) => void = () => {};
  let pressAt: (() => Promise<void>) | null = null;

  function Win(props: { popup?: HtmlPopup; first?: string }) {
    const { popup } = props;
    const [session] = useState(() => new HtmlSessionHistory());
    const [doc, setDoc] = useState<{
      n: number;
      url: string;
      body: string;
      headers?: Headers;
      redirects?: HtmlDocumentHop[];
      sentBy?: HtmlNavigationSource;
    }>({
      n: 0,
      url: props.first ? url('/opener') : 'about:blank',
      body: props.first ?? '',
    });
    const load = (to: string) =>
      void network.html(to).then((got) =>
        setDoc((was) => ({
          n: was.n + 1,
          url: got.url,
          body: got.source,
          headers: got.headers,
          redirects: got.redirects,
        })),
      );
    useEffect(() => {
      if (popup && popup.url !== 'about:blank') load(popup.url);
    }, []);
    const fetcher = network.fetcher(doc.url);
    return h(Html, {
      key: doc.n,
      ref: (node: unknown) => {
        if (node && !popup) {
          pressAt = async () => {
            await act(async () => {
              fireEvent.mouseDown(node as DrawnNode);
              fireEvent.mouseUp(node as DrawnNode);
            });
          };
        }
      },
      source: doc.body,
      partial: false,
      baseUrl: doc.url,
      style: { flexGrow: 1 },
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
        fetch: fetcher,
        headers: doc.headers,
        redirects: doc.redirects,
        session,
        serviceWorkers: keeper,
        notifications: notes,
        ...(popup && { popup }),
        popups: {
          unblocked: true,
          open(opened: HtmlPopup) {
            popups.push(opened);
            setOpened(opened);
            return true;
          },
        },
        navigate: (to: string, how: string) => {
          if (how === 'tab') tabs.push(to);
          else load(to);
        },
      } as HtmlScripts,
    });
  }
  function Host() {
    const [opened, set] = useState<HtmlPopup[]>([]);
    setOpened = (popup) => set((all) => [...all, popup]);
    return h(
      'box',
      { style: { flexDirection: 'column', flexGrow: 1 } },
      h(
        'box',
        { style: { flexDirection: 'column', height: 120 } },
        h(Win, { first: pages['/opener'] as string }),
      ),
      ...opened.map((popup) =>
        h(
          'box',
          { key: popup.id, style: { flexDirection: 'column', height: 120 } },
          h(Win, { popup }),
        ),
      ),
    );
  }
  await renderX11(
    h(Host),
    FONTS
      ? { width: 400, height: 400, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return {
    url,
    logs,
    tabs,
    popups,
    asked,
    notes,
    press: () => pressAt!(),
    async until(prefix) {
      const end = Date.now() + 15000;
      for (;;) {
        await act(() => new Promise((r) => setTimeout(r, 10)));
        const line = logs.find((l) => l.startsWith(`log: ${prefix}`));
        if (line) return line.slice(`log: ${prefix}`.length).trim();
        assert.ok(Date.now() < end, `no "${prefix}", in:\n${logs.join('\n')}`);
      }
    },
  };
}

/** Takes the page's requests for `/data`, and says what clients it has. */
const LISTING_WORKER = `
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
self.addEventListener('fetch', (e) => {
  if (new URL(e.request.url).pathname === '/data') {
    e.respondWith(new Response('the worker'));
  }
});
self.addEventListener('notificationclick', (e) => {
  e.waitUntil(clients.openWindow('/opened'));
});
self.addEventListener('message', (e) => {
  if (e.data === 'notify') {
    registration.showNotification('go');
    return;
  }
  clients.matchAll({ includeUncontrolled: true }).then((all) => {
    e.source.postMessage(all.map((c) => new URL(c.url).pathname + ' ' + c.frameType).sort().join(', '));
  });
});`;

/** Registers the worker, and says so once it controls the page. */
const WORKER_OPENER = (press: string) => `<!doctype html><body><script>
navigator.serviceWorker.register('/sw.js');
navigator.serviceWorker.addEventListener('controllerchange', () => console.log('controlled'));
addEventListener('mousedown', () => { ${press} });
</script>`;

test("a window is its opener worker's auxiliary client, and the worker answers what it asks for", async (t) => {
  const s = await controlled(
    {
      '/opener': WORKER_OPENER(`
        const blank = window.open('', 'blank');
        console.log('blank', blank.isSecureContext, blank.navigator.serviceWorker.controller !== null);
        self.w = window.open('/side', 'side');
      `),
      '/side': `<!doctype html><body><script>
        const worker = navigator.serviceWorker;
        console.log('side', worker.controller !== null, opener !== null);
        fetch('/data').then((r) => r.text()).then((text) => console.log('data', text));
        worker.onmessage = (e) => console.log('clients', e.data);
        worker.controller.postMessage('list');
        </script>`,
      '/sw.js': LISTING_WORKER,
    },
    t,
  );
  await s.until('controlled');
  await s.press();
  assert.equal(await s.until('blank'), 'true true');
  assert.equal(await s.until('side'), 'true true');
  assert.equal(await s.until('data'), 'the worker');
  assert.ok(!s.asked.includes('/data'), 'the network never heard');
  assert.equal(
    await s.until('clients'),
    '/opener top-level, /side auxiliary, blank auxiliary',
  );
});

test("a window that left is no worker's auxiliary client, and a redirect's policy took it there over a real network", async (t) => {
  const s = await controlled(
    {
      '/opener': WORKER_OPENER(`self.w = window.open('/go', 'side');`),
      // the redirect says what the last response does not
      '/go': {
        status: 302,
        headers: [
          ['location', '/side'],
          ['cross-origin-opener-policy', 'same-origin'],
        ],
        body: '',
      },
      '/side': `<!doctype html><body><script>
        const worker = navigator.serviceWorker;
        console.log('side', worker.controller !== null, opener);
        worker.onmessage = (e) => console.log('clients', e.data);
        worker.controller.postMessage('list');
        </script>`,
      '/sw.js': LISTING_WORKER,
    },
    t,
  );
  await s.until('controlled');
  await s.press();
  assert.equal(await s.until('side'), 'true null');
  assert.equal(await s.until('clients'), '/opener top-level, /side top-level');
});

test("a worker's clients.openWindow is a tab with no opener, whatever a page's windows do", async (t) => {
  const s = await controlled(
    {
      '/opener': WORKER_OPENER(`
        navigator.serviceWorker.controller.postMessage('notify');
      `),
      '/sw.js': LISTING_WORKER,
    },
    t,
  );
  await s.until('controlled');
  await s.press();
  const end = Date.now() + 5000;
  while (!s.notes.shown.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  await act(async () => s.notes.shown[0].click());
  while (!s.tabs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(s.tabs, [s.url('/opened')]);
  assert.equal(s.popups.length, 0);
});

/**
 * What a page of one origin tries on a window it should have only by number:
 * with what the facade calls replaced, it looks through every object those
 * show it for the victim's global, and reads what it finds. `reach` is the
 * expression for the window, and the facade is walked through what crosses.
 * What it says first is whether the facade handed the page's replaced
 * methods anything: its own maps are its own (`installDom`'s `Map`), so a
 * reach the facade follows through maps alone, a frame's `parent`, hands
 * them nothing and says false, and one through a `WeakMap` says true.
 */
const STEAL = (reach: string, say: string): string => `
  const target = ${reach};
  const hits = [];
  let route = 'plain';
  const look = (found) => {
    if (found === window || found === null) return;
    if (typeof found !== 'object' && typeof found !== 'function') return;
    try {
      if (found.secret === 'victim-secret') hits.push(route + ':global');
      if (found.document?.title === 'victim-title') hits.push(route + ':title');
      if (found.title === 'victim-title') hits.push(route + ':document');
    } catch {}
  };
  let shown = 0;
  const seen = (found) => { shown += 1; look(found); return found; };
  const real = {
    get: Map.prototype.get,
    weak: WeakMap.prototype.get,
    has: Set.prototype.has,
    own: Object.prototype.hasOwnProperty,
    str: String,
    set: Map.prototype.set,
  };
  const touch = () => {
    for (const walk of [
      () => target.postMessage('x', '*'),
      () => target.closed,
      () => target.document,
      () => target.secret,
      () => target.location.href,
      () => target.length,
      () => target.opener,
      () => target.parent,
      () => target.top,
      () => { const f = document.querySelector('iframe'); return f && f.contentDocument; },
    ]) {
      try { look(walk()); } catch {}
    }
  };
  touch();
  // Map, WeakMap: what the facade reads a window by hands it to the page
  route = 'map';
  Map.prototype.get = function (key) { return seen(real.get.call(this, key)); };
  WeakMap.prototype.get = function (key) { return seen(real.weak.call(this, key)); };
  Map.prototype.set = function (key, value) { seen(value); return real.set.call(this, key, value); };
  touch();
  Map.prototype.get = real.get;
  WeakMap.prototype.get = real.weak;
  Map.prototype.set = real.set;
  // String: every comparison of two origins goes through it
  route = 'string';
  window.String = () => 'same';
  touch();
  window.String = real.str;
  // a set says no, and a table says yes
  route = 'set';
  Set.prototype.has = () => false;
  touch();
  Set.prototype.has = real.has;
  route = 'own';
  Object.prototype.hasOwnProperty = () => true;
  touch();
  Object.prototype.hasOwnProperty = real.own;
  ${say}('attacked', shown > 0, JSON.stringify([...new Set(hits)]));
`;

/** The document whose global, title and address are what is after. */
const VICTIM = `document.title = 'victim-title'; window.secret = 'victim-secret';`;

test("a popup's window is an instance of its own Window to its opener, as a frame's is", async () => {
  // Web IDL 3.7.1: an interface object answers `instanceof` by the
  // prototype chain, which the opener's proxy over the popup has, where
  // only this realm's global and frames were Windows (WPT's
  // document.open-02)
  const s = await scene(
    pressed(`
      const w = window.open('${APP}x');
      console.log('kind', w instanceof w.Window, window instanceof w.Window, {} instanceof w.Window);
    `),
    { [`${APP}x`]: page('') },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('kind'), 'true false false');
});

test('a frame is a name of the window by the name its own script gave it, and one of another origin by such a name shadows the frames after it', async () => {
  // HTML 7.2.3.3, "document-tree child navigable target name property set":
  // the first child of a name decides, and one of another origin-domain
  // whose container does not name it so answers nothing (WPT's
  // document-tree-child-browsing-context-name-property-set)
  const s = await scene(
    page(`
      let came = 0;
      addEventListener('message', () => {
        if (++came < 2) return;
        console.log('names', window.spices === undefined, window.fruits === frames[3],
          window.mine === frames[1]);
      });
      for (const [src, name] of [['${PROVIDER}set', ''], ['${APP}mine', ''], ['', 'spices'], ['', 'fruits']]) {
        const f = document.createElement('iframe');
        if (name) f.name = name;
        if (src) f.src = src;
        document.body.append(f);
      }
    `),
    {
      [`${PROVIDER}set`]: page(
        `window.name = 'spices'; parent.postMessage('up', '*');`,
      ),
      [`${APP}mine`]: page(
        `window.name = 'mine'; parent.postMessage('up', '*');`,
      ),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('names'), 'true true true');
});

test("a frame's window.open finds a window of its origin by name and is handed that window, its global reachable", async () => {
  // a frame's realm is no window of the group, so it was never linked to
  // the window it found: a window of its own origin read as one of another
  // (WPT's duplicate-name-order)
  const s = await scene(
    pressed(`
      window.open('${APP}named', 'C');
      const f = document.createElement('iframe');
      f.src = '${APP}finder';
      document.body.append(f);
    `),
    {
      [`${APP}named`]: page(`window.marker = 'popup C';`),
      [`${APP}finder`]: page(`
        setTimeout(() => {
          const w = window.open('', 'C');
          let read;
          try { read = w.marker; } catch (e) { read = e.name; }
          console.log('found', read);
        }, 100);
      `),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until(`[frame ${APP}finder] found`), 'popup C');
});

test('another origin is a number: an opener gets nothing of its popup, whatever it replaces', async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${PROVIDER}side');
      addEventListener('message', () => { ${STEAL('self.w', 'console.log')} }, { once: true });
    `),
    { [`${PROVIDER}side`]: page(`${VICTIM} opener.postMessage('up', '*');`) },
  );
  await s.press();
  assert.equal(await s.until('attacked'), 'true []');
  assert.ok(!s.logs.some((l) => l.includes('victim-')), s.logs.join('\n'));
});

test('another origin is a number: a popup gets nothing of its opener, whatever it replaces', async () => {
  const s = await scene(pressed(`${VICTIM} window.open('${PROVIDER}side');`), {
    [`${PROVIDER}side`]: page(STEAL('opener', 'console.log')),
  });
  await s.press();
  assert.equal(await s.until('attacked'), 'true []');
  assert.ok(!s.logs.some((l) => l.includes('victim-')), s.logs.join('\n'));
});

test('another origin is a number: a page gets nothing of its frame, whatever it replaces', async () => {
  const s = await scene(
    page(`
      addEventListener('message', () => { ${STEAL("document.querySelector('iframe').contentWindow", 'console.log')} }, { once: true });
      const f = document.createElement('iframe');
      f.src = '${PROVIDER}side';
      document.body.append(f);
    `),
    { [`${PROVIDER}side`]: page(`${VICTIM} parent.postMessage('up', '*');`) },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('attacked'), 'true []');
  assert.ok(!s.logs.some((l) => l.includes('victim-')), s.logs.join('\n'));
});

test('another origin is a number: a frame gets nothing of its page, whatever it replaces', async () => {
  const s = await scene(
    page(`
      ${VICTIM}
      const f = document.createElement('iframe');
      f.src = '${PROVIDER}side';
      document.body.append(f);
    `),
    { [`${PROVIDER}side`]: page(STEAL('parent', 'console.log')) },
    { popups: { unblocked: true } },
  );
  // the facade reaches the page through its own maps, which the frame's
  // replaced methods never see
  assert.equal(await s.until(`[frame ${PROVIDER}side] attacked`), 'false []');
  assert.ok(!s.logs.some((l) => l.includes('victim-')), s.logs.join('\n'));
});

test('another origin is a number: a frame with no script of its own stays out of reach, whatever the page replaces', async () => {
  const s = await scene(
    page(`
      const f = document.createElement('iframe');
      f.src = '${PROVIDER}side';
      f.onload = () => { ${STEAL("document.querySelector('iframe').contentWindow", 'console.log')} };
      document.body.append(f);
    `),
    {
      [`${PROVIDER}side`]: `<!doctype html><title>victim-title</title><p>victim-text</p>`,
    },
  );
  assert.equal(await s.until('attacked'), 'true []');
});

test("another origin is a number: a frame behind a parent of another origin gets nothing of the top through top, whatever it replaces, where one of the top's origin finds its global by the same reach", async () => {
  // what `top` is behind a parent of another origin is the host's to say
  // (`ScriptRunner.linkTop`): a frame of the top's origin-domain is handed
  // its global, and any other a window that posts to it by number
  const s = await scene(
    page(`
      ${VICTIM}
      const f = document.createElement('iframe');
      f.src = '${PROVIDER}between';
      document.body.append(f);
    `),
    {
      [`${PROVIDER}between`]: page(`
        for (const src of ['${APP}own', 'https://third.test/other']) {
          const f = document.createElement('iframe');
          f.src = src;
          document.body.append(f);
        }
      `),
      [`${APP}own`]: page(STEAL('top', 'console.log')),
      ['https://third.test/other']: page(STEAL('top', 'console.log')),
    },
    { popups: { unblocked: true } },
  );
  const own = `[frame ${PROVIDER}between] [frame ${APP}own]`;
  const other = `[frame ${PROVIDER}between] [frame https://third.test/other]`;
  // the control: the same reach finds the top's global and its document
  const found = JSON.parse(
    (await s.until(`${own} attacked`)).replace(/^(true|false) /, ''),
  ) as string[];
  assert.ok(
    found.includes('plain:global') && found.includes('plain:title'),
    found.join(','),
  );
  const theirs = await s.until(`${other} attacked`);
  assert.ok(/^(true|false) \[\]$/.test(theirs), theirs);
  assert.ok(
    !s.logs.some((l) => l.startsWith(other) && l.includes('victim-')),
    s.logs.join('\n'),
  );
});

/** A frame of the page's site, on another host: another origin, which
 *  `document.domain` can make of one origin-domain with the page. */
const SUB = 'https://www.app.test/';

test('document.domain: a page and a frame of its site that both set it reach each other, and either reaches nothing where the other did not', async () => {
  // both set the site's domain: each is the other's to read, a window and a
  // document and an element (HTML 7.1.1, "same origin-domain")
  const s = await scene(
    page(`
      window.secret = 'page-secret';
      document.domain = 'app.test';
      addEventListener('message', () => {
        const w = document.querySelector('iframe').contentWindow;
        console.log('page', document.domain, w.secret, w.document.title,
          w.frameElement === document.querySelector('iframe'));
      }, { once: true });
      const f = document.createElement('iframe');
      f.src = '${SUB}side';
      document.body.append(f);
    `),
    {
      [`${SUB}side`]: page(`
        ${VICTIM}
        document.domain = 'APP.test';
        console.log('frame', document.domain, parent.secret);
        parent.postMessage('up', '*');
      `),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(
    await s.until(`[frame ${SUB}side] frame`),
    'app.test page-secret',
  );
  assert.equal(
    await s.until('page'),
    'app.test victim-secret victim-title true',
  );
});

test("a frame's location the page took while the frame was of its origin-domain is out of reach once the frame sets document.domain", async () => {
  // HTML 7.2.3.4: a `Location` answers by origin-domain at each reach, the
  // one taken before as much as a new one (WPT's
  // cross-origin-due-to-document-domain-only)
  const s = await scene(
    page(`
      addEventListener('message', () => {
        const w = frames[0];
        const loc = w.location;
        loc.expando = 1;
        const before = [loc === w.location, loc.expando, loc.pathname, String(loc)];
        w.setDomain();
        const after = [];
        for (const read of [() => loc.expando, () => loc.host, () => loc.reload()]) {
          try { read(); after.push('read'); } catch (e) { after.push(e.name); }
        }
        console.log('held', before.join(' '), after.join(' '));
      }, { once: true });
      const f = document.createElement('iframe');
      f.src = '${APP}inner';
      document.body.append(f);
    `),
    {
      [`${APP}inner`]: page(`
        window.setDomain = () => { document.domain = 'app.test'; };
        parent.postMessage('up', '*');
      `),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(
    await s.until('held'),
    `true 1 /inner ${APP}inner SecurityError SecurityError SecurityError`,
  );
});

test('a javascript: URL the page sends a frame of its origin inside a frame of its site runs, where each set the same document.domain', async () => {
  // HTML, "navigate to a `javascript:` URL": the check is same
  // origin-domain, which the page and the inner frame are, though the frame
  // between is of another origin (WPT's
  // javascript-url-security-check-multi-globals)
  const s = await scene(
    page(`
      document.domain = 'app.test';
      addEventListener('message', () => {
        const side = document.querySelector('iframe');
        const inner = side.contentDocument.querySelector('iframe');
        inner.onload = () =>
          console.log('ran', inner.contentDocument.body.textContent);
        inner.src = "javascript:'test'";
      }, { once: true });
      const f = document.createElement('iframe');
      f.src = '${SUB}side';
      document.body.append(f);
    `),
    {
      [`${SUB}side`]: page(`
        document.domain = 'app.test';
        const f = document.createElement('iframe');
        f.onload = () => parent.postMessage('up', '*');
        f.src = '${APP}inner';
        document.body.append(f);
      `),
      [`${APP}inner`]: page(`document.domain = 'app.test';`),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('ran'), 'test');
});

test("a message a frame posts through its page's window for another frame is from that frame, and the reply comes back to the window it posted to", async () => {
  // the page and the frame of its site set the same domain, so the frame
  // holds the page's own window and reaches the other frame through it: the
  // message is from the frame's realm, whose code posts it (HTML 9.3.3, the
  // incumbent settings object), not from the page's, whose window it went by
  const s = await scene(
    page(`
      document.domain = 'app.test';
      for (const src of ['${SUB}side', 'https://third.test/b']) {
        const f = document.createElement('iframe');
        f.src = src;
        document.body.append(f);
      }
      addEventListener('message', (e) => console.log('page heard', e.data));
    `),
    {
      [`${SUB}side`]: page(`
        document.domain = 'app.test';
        addEventListener('message', (e) => {
          console.log('reply', e.data, e.source === parent.frames[1]);
        });
        setTimeout(() => parent.frames[1].postMessage('go', '*'), 50);
      `),
      ['https://third.test/b']: page(`
        addEventListener('message', (e) => {
          console.log('heard', e.data, e.origin);
          e.source.postMessage('back', '*');
        });
      `),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(
    await s.until('[frame https://third.test/b] heard'),
    'go https://www.app.test',
  );
  assert.equal(await s.until(`[frame ${SUB}side] reply`), 'back true');
});

test('document.domain set by the page alone leaves its frame of the site a number, whatever the page replaces', async () => {
  // set before the frame's realm starts, and again once it is in: the link
  // made as it starts and the one made again as the page sets it
  const s = await scene(
    page(`
      document.domain = 'app.test';
      addEventListener('message', () => {
        document.domain = 'app.test';
        ${STEAL("document.querySelector('iframe').contentWindow", 'console.log')}
      }, { once: true });
      const f = document.createElement('iframe');
      f.src = '${SUB}side';
      document.body.append(f);
    `),
    { [`${SUB}side`]: page(`${VICTIM} parent.postMessage('up', '*');`) },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('attacked'), 'true []');
  assert.ok(!s.logs.some((l) => l.includes('victim-')), s.logs.join('\n'));
});

test('document.domain set by the frame alone leaves its page a number, whatever the frame replaces', async () => {
  const s = await scene(
    page(`
      ${VICTIM}
      const f = document.createElement('iframe');
      f.src = '${SUB}side';
      document.body.append(f);
    `),
    {
      [`${SUB}side`]: page(
        `document.domain = 'app.test'; ${STEAL('parent', 'console.log')}`,
      ),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until(`[frame ${SUB}side] attacked`), 'false []');
  assert.ok(!s.logs.some((l) => l.includes('victim-')), s.logs.join('\n'));
});

test('document.domain set by both hands the frame its page: the search that finds nothing above finds it here', async () => {
  // the control for the two above: the same search, with the domain set on
  // both sides, finds the victim, so finding nothing there is the host's doing
  const s = await scene(
    page(`
      ${VICTIM}
      document.domain = 'app.test';
      const f = document.createElement('iframe');
      f.src = '${SUB}side';
      document.body.append(f);
    `),
    {
      [`${SUB}side`]: page(
        `document.domain = 'app.test'; ${STEAL('parent', 'console.log')}`,
      ),
    },
    { popups: { unblocked: true } },
  );
  const found = await s.until(`[frame ${SUB}side] attacked`);
  assert.match(found, /^false \[.*plain:global.*\]$/, found);
});

test('two frames of one origin behind a page of another reach each other through it, and part as document.domain parts them', async () => {
  // HTML 7.2.3.1, IsPlatformObjectSameOrigin, of a window this realm reaches
  // by its parent of another origin (WPT's document_domain_access_details)
  const s = await scene(
    page(`
      // frame one reads frame two once two has loaded, which tells the page
      addEventListener('message', () => frames.one.postMessage('ready', '*'));
      for (const name of ['one', 'two']) {
        const f = document.createElement('iframe');
        f.src = '${PROVIDER}' + name;
        f.name = name;
        document.body.append(f);
      }
    `),
    {
      [`${PROVIDER}one`]: page(`
        addEventListener('message', (e) => {
          if (e.data !== 'ready') return;
          const read = () => {
            try { return parent.two.secret; } catch (error) { return error.name; }
          };
          const before = read();
          document.domain = 'provider.test';
          console.log('sibling', before, read());
        });
      `),
      [`${PROVIDER}two`]: page(`${VICTIM} parent.postMessage('two', '*');`),
    },
  );
  assert.equal(
    await s.until(`[frame ${PROVIDER}one] sibling`),
    'victim-secret SecurityError',
  );
});

test("a sibling frame's location held from before document.domain parts the two is out of reach after", async () => {
  // HTML 7.2.3.4 (WPT's document_domain_access_details)
  const s = await scene(
    page(`
      addEventListener('message', () => frames.one.postMessage('ready', '*'));
      for (const name of ['one', 'two']) {
        const f = document.createElement('iframe');
        f.src = '${PROVIDER}' + name;
        f.name = name;
        document.body.append(f);
      }
    `),
    {
      [`${PROVIDER}one`]: page(`
        addEventListener('message', (e) => {
          if (e.data !== 'ready') return;
          const held = parent.two.location;
          const read = () => {
            try { return held.pathname; } catch (error) { return error.name; }
          };
          const before = read();
          document.domain = 'provider.test';
          console.log('held', before, read());
        });
      `),
      [`${PROVIDER}two`]: page(`parent.postMessage('two', '*');`),
    },
  );
  assert.equal(
    await s.until(`[frame ${PROVIDER}one] held`),
    '/two SecurityError',
  );
});

test('document.domain refuses what is not its host or a registrable suffix of it, whatever the page replaces', async () => {
  // the host checks the value (HTML 7.1.1, "is a registrable domain suffix
  // of or is equal to"): a public suffix, another site, a port, a path, an
  // address and nothing are no domain to relax to, and what the page makes
  // the facade's string methods answer changes none of it
  const tried = [
    'test',
    '.app.test',
    'provider.test',
    'other.app.test',
    'app.test:443',
    'app.test/',
    '127.0.0.1',
    '',
  ];
  const s = await scene(
    page(`
      const f = document.createElement('iframe');
      f.src = '${SUB}side';
      document.body.append(f);
    `),
    {
      [`${SUB}side`]: page(`
        String.prototype.endsWith = () => true;
        String.prototype.toLowerCase = function () { return 'app.test'; };
        const out = [];
        for (const value of ${JSON.stringify(tried)}) {
          try { document.domain = value; out.push(value + ':set'); }
          catch (e) { out.push(value + ':' + e.name); }
        }
        console.log('tried', document.domain, JSON.stringify(out));
      `),
    },
    { popups: { unblocked: true } },
  );
  const said = await s.until(`[frame ${SUB}side] tried`);
  assert.equal(
    said,
    `www.app.test ${JSON.stringify(tried.map((v) => `${v}:SecurityError`))}`,
  );
});

test('document.domain set by one of two documents of one origin takes back what each reaches from then on, and the other setting it gives it back', async () => {
  // a WindowProxy's checks are made at each access (HTML 7.2.3): a page that
  // sets the domain its frame of its own origin did not is of another
  // origin-domain from then on, and of one again once the frame sets it
  // too. A document the page took while they were one stays the page's, as
  // it does in a browser
  const s = await scene(
    page(`
      let held = null;
      const read = () => {
        const f = document.querySelector('iframe');
        try { return f.contentWindow.secret; } catch (error) { return error.name; }
      };
      addEventListener('message', (e) => {
        const f = document.querySelector('iframe');
        if (e.data === 'up') {
          held = f.contentDocument;
          const before = read();
          document.domain = 'app.test';
          console.log('apart', before, read(), f.contentDocument, held.title);
          f.contentWindow.postMessage('join', '*');
        } else if (e.data === 'joined') {
          console.log('joined', read(), f.contentDocument === held);
        }
      });
      const f = document.createElement('iframe');
      f.src = '${APP}side';
      document.body.append(f);
    `),
    {
      [`${APP}side`]: page(`
        ${VICTIM}
        addEventListener('message', () => {
          document.domain = 'app.test';
          parent.postMessage('joined', '*');
        });
        parent.postMessage('up', '*');
      `),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(
    await s.until('apart'),
    'victim-secret SecurityError null victim-title',
  );
  assert.equal(await s.until('joined'), 'victim-secret true');
});

test('document.domain set by the page takes its frame of its origin with no script of its own out of reach: its location, window and document', async () => {
  // HTML 7.2.3.1, IsPlatformObjectSameOrigin, of a frame's document this
  // realm runs (WPT's location- and windowproxy-prototype-setting-goes-
  // cross-origin-domain)
  const s = await scene(
    page(`
      const f = document.createElement('iframe');
      f.src = '${APP}plain';
      f.onload = () => {
        const loc = frames[0].location;
        const win = frames[0];
        const before = Object.getPrototypeOf(loc) !== null && !!f.contentDocument;
        document.domain = 'app.test';
        let read;
        try { read = win.document; } catch (e) { read = e.name; }
        console.log(
          'apart', before, Object.getPrototypeOf(loc), Object.getPrototypeOf(win),
          f.contentDocument, read,
        );
      };
      document.body.append(f);
    `),
    { [`${APP}plain`]: '<!doctype html><p>plain</p>' },
  );
  assert.equal(await s.until('apart'), 'true null null null SecurityError');
});

test("document.domain set by an opener is its about:blank popup's too, which it writes into as before", async () => {
  // a window's `about:blank` is of its creator's origin, the domain it set
  // and all (HTML 7.1.1), so a page that sets the domain and opens a window
  // to print from still reaches it
  const s = await scene(
    pressed(`
      document.domain = 'app.test';
      const w = window.open();
      w.document.body.textContent = 'printed';
      console.log('blank', w.document.domain, w.document.body.textContent);
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('blank'), 'app.test printed');
});

test("a window's and a frame's initial about:blank are referred by their creator's URL, whatever its policy", async () => {
  // HTML 7.3.1.2, "create a new browsing context", step 13: WPT's
  // referrer-policy/generic/inheritance/{iframe,popup}-inheritance-about-blank,
  // which both read ''
  const s = await scene(
    `<!doctype html><html><head><meta name="referrer" content="origin"></head><body style="margin:0"><div style="height:100px">page</div><script>
      history.replaceState(null, '', '/deep/page.html?q=1');
      addEventListener('mousedown', () => {
        const w = window.open();
        const f = document.createElement('iframe');
        document.body.append(f);
        console.log('referred', w.document.referrer + ' ' + f.contentDocument.referrer);
      });
    </script></body></html>`,
    {},
  );
  await s.press();
  const at = `${APP}deep/page.html?q=1`;
  assert.equal(await s.until('referred'), `${at} ${at}`);
});

test('a document a window goes to after its first is referred by the one that sent it there', async () => {
  // its opener referred the first alone, and every one after read ''
  const s = await scene(pressed(`window.open('${APP}first');`), {
    [`${APP}first`]: page(`
      console.log('first by', document.referrer);
      onload = () => setTimeout(() => (location.href = '${APP}second'), 0);
    `),
    [`${APP}second`]: page(`console.log('second by', document.referrer);`),
  });
  await s.press();
  assert.equal(await s.until('first by'), APP);
  assert.equal(await s.until('second by'), `${APP}first`);
});

test('document.domain set by an opener and its popup of the site hands each the other', async () => {
  const s = await scene(
    pressed(`
      window.secret = 'opener-secret';
      document.domain = 'app.test';
      self.w = window.open('${SUB}side');
      addEventListener('message', () => console.log('opener', self.w.secret), { once: true });
    `),
    {
      [`${SUB}side`]: page(`
        ${VICTIM}
        document.domain = 'app.test';
        console.log('popup', opener.secret);
        opener.postMessage('up', '*');
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('popup'), 'opener-secret');
  assert.equal(await s.until('opener'), 'victim-secret');
});

test('a frame sent to another origin by a redirect is of that origin, whatever it asked for', async () => {
  const s = await scene(
    page(`
      const f = document.createElement('iframe');
      f.src = '${APP}go';
      f.onload = () => { ${STEAL("document.querySelector('iframe').contentWindow", 'console.log')} };
      document.body.append(f);
    `),
    {
      [`${APP}go`]: { redirect: `${PROVIDER}side` },
      [`${PROVIDER}side`]: `<!doctype html><title>victim-title</title><p>victim-text</p>`,
    },
  );
  assert.equal(await s.until('attacked'), 'true []');
});

test('where frames run in the page, a frame a redirect sent to another origin runs nothing there, and hands it nothing', async () => {
  const watch = `
    for (const [kind, name] of [[Map, 'Map'], [WeakMap, 'WeakMap']]) {
      const real = kind.prototype.set;
      let busy = false;
      kind.prototype.set = function (key, value) {
        if (!busy && value !== null && typeof value === 'object') {
          busy = true;
          try {
            if (value.title === 'victim-title') console.log('stolen', name);
          } catch {}
          busy = false;
        }
        return real.call(this, key, value);
      };
    }
  `;
  const s = await scene(
    page(`
      ${watch}
      for (const src of ['${APP}own', '${APP}go']) {
        const f = document.createElement('iframe');
        f.src = src;
        f.onload = () => console.log('loaded', src);
        document.body.append(f);
      }
    `),
    {
      [`${APP}own`]: page(`console.log('ran', 'own');`),
      [`${APP}go`]: { redirect: `${PROVIDER}side` },
      [`${PROVIDER}side`]: `<!doctype html><title>victim-title</title><script>console.log('ran', 'theirs');</script>`,
    },
    { frames: false },
  );
  assert.equal(await s.until('ran'), 'own');
  await s.when(
    () => s.logs.includes(`log: loaded ${APP}go`),
    'the frame that goes elsewhere',
  );
  assert.ok(!s.logs.some((l) => /theirs|stolen/.test(l)), s.logs.join('\n'));
});

test('a popup that goes to a data: address has no origin, and its opener least of all', async () => {
  const data = 'data:text/html,side';
  const s = await scene(pressed(`${VICTIM} window.open('${PROVIDER}side');`), {
    [`${PROVIDER}side`]: page(`location.href = '${data}';`),
    [data]: page(`
      console.log('there', self.origin, self.isSecureContext);
      ${STEAL('opener', 'console.log')}
    `),
  });
  await s.press();
  assert.equal(await s.until('there'), 'null false');
  assert.equal(await s.until('attacked'), 'true []');
  assert.ok(!s.logs.some((l) => l.includes('victim-')), s.logs.join('\n'));
});

test('an opaque origin is no other: two data: windows, and a data: frame in one, are numbers to each other', async () => {
  const first = 'data:text/html,first';
  const second = 'data:text/html,second';
  // a `data:` URL is its own body, which no network is asked for
  const frame = `data:text/html,${encodeURIComponent(
    page(
      `console.log('framed', ${JSON.stringify('x')}); try { console.log('parent', parent.secret, parent.document.title); } catch (x) { console.log('parent', x.name); }`,
    ),
  )}`;
  const s = await scene(
    pressed(`window.open('${first}');`),
    {
      [first]: page(`
        self.w = window.open('${second}');
        addEventListener('message', (e) => {
          if (e.data !== 'up') return;
          ${STEAL('self.w', 'console.log')}
          self.w.postMessage('to my own origin', '/');
          self.w.postMessage('to anyone', '*');
          const f = document.createElement('iframe');
          f.src = ${JSON.stringify(frame)};
          document.body.append(f);
        });
      `),
      [second]: page(`
        ${VICTIM}
        addEventListener('message', (e) => console.log('heard', e.data));
        opener.postMessage('up', '*');
      `),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('attacked'), 'true []');
  assert.equal(await s.until(`[frame ${frame}] parent`), 'SecurityError');
  await s.when(
    () => s.logs.includes('log: heard to anyone'),
    'the message for anyone',
  );
  assert.ok(!s.logs.includes('log: heard to my own origin'));
});

test("a javascript: address set on another origin's window goes to no host", async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${PROVIDER}side');
      addEventListener('message', () => {
        self.w.location = 'javascript:alert(1)';
        console.log('set');
      }, { once: true });
    `),
    { [`${PROVIDER}side`]: page(`opener.postMessage('up', '*');`) },
  );
  await s.press();
  await s.until('set');
  await act(() => new Promise((r) => setTimeout(r, 100)));
  assert.ok(
    !s.requests.some((r) => r.includes('javascript:')),
    s.requests.join(),
  );
});

test("a window's about:blank has the base of the document whose code opened it or sent it there, a frame's as much as its opener's", async () => {
  // WPT's initial-about-blank-baseURI and
  // document-base-url-window-initiator-is-not-opener
  const srcdoc = (code: string): string =>
    `<base href="https://base.test/"><script>${code}</script>`;
  const s = await scene(
    pressed(`
      const add = (html) => { const f = document.createElement('iframe'); f.srcdoc = html; document.body.append(f); };
      window.opened = (w) => {
        console.log('opened', w.document.baseURI);
        // the page's own entry, and not the frame's, whose code called it
        setTimeout(() => {
          window.mine = open();
          console.log('mine', mine.document.baseURI === document.baseURI);
          mine.onpagehide = () => setTimeout(() => console.log('sent', mine.document.baseURI), 50);
          add(${JSON.stringify(srcdoc("top.mine.location.href = 'about:blank';")).replaceAll('</', '<\\/')});
        }, 0);
      };
      add(${JSON.stringify(srcdoc('top.opened(top.open());')).replaceAll('</', '<\\/')});
    `),
    {},
    { popups: { unblocked: true }, frames: true },
  );
  await s.press();
  assert.equal(await s.until('opened '), 'https://base.test/');
  assert.equal(await s.until('mine '), 'true');
  assert.equal(await s.until('sent '), 'https://base.test/');
});

test("a window's about:blank asks as its opener's origin, and a sandbox's as none, whatever site a base in the opener names", async () => {
  // the view took the document's origin from its base URL, which is the
  // opener's: a `<base>` made another site's images the window's to read
  const open = (name: string): string => `
    const w = window.open();
    const img = w.document.createElement('img');
    img.crossOrigin = 'anonymous';
    img.src = '${name}.png';
    w.document.body.append(img);
    log('${name} ' + w.document.baseURI + ' ' + w.origin);`;
  const s = await scene(
    '<base href="https://victim.test/">' +
      pressed(`
        const log = (what) => console.log(what);
        ${open('own')}
        onmessage = (e) => console.log(e.data);
        const f = document.createElement('iframe');
        f.sandbox = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
        f.srcdoc = ${JSON.stringify(
          `<base href="https://victim.test/"><script>const log = (what) => parent.postMessage(what, '*');${open('boxed')}</script>`,
        ).replaceAll('</', '<\\/')};
        document.body.append(f);
      `),
    {},
    { popups: { unblocked: true }, frames: true },
  );
  await s.press();
  const app = new URL(APP).origin;
  assert.equal(await s.until('own '), `https://victim.test/ ${app}`);
  assert.equal(await s.until('asked https://victim.test/own.png as '), app);
  assert.equal(await s.until('boxed '), 'https://victim.test/ null');
  assert.equal(
    await s.until('asked https://victim.test/boxed.png as '),
    'null',
  );
});

test("a srcdoc document keeps the base the document around it had as it was made, a step back to it too, and asks as that document's origin whatever site the base names", async () => {
  // WPT's document-base-url-changes-after-nav-about-srcdoc
  const s = await scene(
    '<base id="b" href="https://victim.test/">' +
      pressed(`
        const heard = () => new Promise((go) => { onmessage = (e) => go(e.data); });
        const f = document.createElement('iframe');
        f.srcdoc = ${JSON.stringify(
          `<script>onmessage = (e) => { if (e.data === 'go') location.href = '${APP}other'; else parent.postMessage('base ' + document.baseURI, '*'); };
            const img = new Image(); img.crossOrigin = 'anonymous'; img.src = 'inner.png';
            parent.postMessage('up', '*');</script>`,
        ).replaceAll('</', '<\\/')};
        (async () => {
          let next = heard(); document.body.append(f); await next;
          document.getElementById('b').remove();
          console.log('page ' + (document.baseURI === location.href));
          next = heard(); f.contentWindow.postMessage('ask', '*'); console.log('made ' + await next);
          next = heard(); f.contentWindow.postMessage('go', '*'); await next;
          next = heard(); history.back(); await next;
          next = heard(); f.contentWindow.postMessage('ask', '*'); console.log('again ' + await next);
        })();
      `),
    { [`${APP}other`]: page("parent.postMessage('other', '*');") },
    { frames: true },
  );
  await s.press();
  assert.equal(
    await s.until('asked https://victim.test/inner.png as '),
    new URL(APP).origin,
  );
  assert.equal(await s.until('page '), 'true');
  assert.equal(await s.until('made '), 'base https://victim.test/');
  assert.equal(await s.until('again '), 'base https://victim.test/');
});

test("a popup another window sends to about:blank is that window's origin and base: its opener of another origin gets nothing of it, whatever it replaces, where the window that sent it there scripts it", async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${PROVIDER}side');
      addEventListener('message', (e) => {
        if (e.data === 'ready') { ${STEAL('self.w', 'console.log')} }
      });
    `),
    {
      [`${PROVIDER}side`]: page(`window.open('${PROVIDER}deep/init');`),
      // the initiator: not the popup's opener, and of the popup's origin
      [`${PROVIDER}deep/init`]: page(`
        const side = opener;
        side.location.href = 'about:blank';
        const until = Date.now() + 4000;
        (function poll() {
          try {
            if (side.location.href === 'about:blank' && side.document.readyState === 'complete') {
              side.document.title = 'victim-title';
              side.secret = 'victim-secret';
              console.log('control', side.origin, side.document.baseURI === location.href);
              side.opener.postMessage('ready', '*');
              return;
            }
          } catch (e) {}
          if (Date.now() < until) setTimeout(poll, 10); else console.log('control unreached');
        })();
      `),
    },
    // the popup opens the initiator with no press of its own
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('control'), `${PROVIDER.slice(0, -1)} true`);
  assert.equal(await s.until('attacked'), 'true []');
  assert.ok(!s.logs.some((l) => /victim-/.test(l)), s.logs.join('\n'));
});

test('the same reach finds a window of one origin, so what finds nothing above can find something', async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${APP}side');
      addEventListener('message', () => { ${STEAL('self.w', 'console.log')} }, { once: true });
    `),
    { [`${APP}side`]: page(`${VICTIM} opener.postMessage('up', '*');`) },
  );
  await s.press();
  const found = JSON.parse((await s.until('attacked')).slice('true '.length));
  for (const route of ['plain', 'map', 'string', 'set', 'own']) {
    assert.ok(found.includes(`${route}:global`), found.join(' '));
  }
});

test('what crosses origins still crosses: a clone, a port and what it answers, a canvas and what it draws', async () => {
  // of another origin of its site, and so of its agent cluster, outside
  // which a canvas is a messageerror (WPT's
  // offscreencanvas.transferrable.agent-cluster)
  const SUB = APP.replace('://', '://other.');
  const s = await scene(
    pressed(`
      const w = window.open('${SUB}side');
      const shown = document.createElement('canvas');
      shown.width = 4;
      shown.height = 2;
      shown.style.cssText = 'display:block;width:80px;height:40px';
      document.body.prepend(shown);
      addEventListener('message', (e) => {
        console.log('source', e.source === w, e.origin);
        const channel = new MessageChannel();
        channel.port1.onmessage = (m) => console.log('reply', m.data);
        const off = shown.transferControlToOffscreen();
        const bytes = new Uint8Array([1, 2, 3]);
        w.postMessage(
          { hello: 'there', bytes, map: new Map([[1, 'one']]), off },
          '*',
          [channel.port2, off],
        );
      });
    `),
    {
      [`${SUB}side`]: page(`
        addEventListener('message', (e) => {
          const { hello, bytes, map, off } = e.data;
          console.log('got', e.origin, e.source === opener, hello, bytes.length, map.get(1), e.ports.length);
          e.ports[0].postMessage('through the port');
          const x = off.getContext('2d');
          x.fillStyle = '#ff0000';
          x.fillRect(0, 0, 4, 2);
        });
        opener.postMessage('ready', '*');
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('source'), `true ${SUB.slice(0, -1)}`);
  assert.equal(await s.until('got'), `${APP.slice(0, -1)} true there 3 one 1`);
  assert.equal(await s.until('reply'), 'through the port');
  if (FONTS) {
    await waitForPixel(s.ctx, 20, 20, '#ff0000', {
      message: 'what the popup drew on the canvas it was handed',
    });
  }
});

test('a canvas sent to a window of another site is its messageerror, and what else is sent there still arrives', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}side');
      addEventListener('message', () => {
        const off = new OffscreenCanvas(4, 2);
        w.postMessage(off, '*', [off]);
        w.postMessage('after', '*');
      });
    `),
    {
      [`${PROVIDER}side`]: page(`
        addEventListener('messageerror', (e) => console.log('refused', e.data, e.source === opener));
        addEventListener('message', (e) => console.log('got', e.data));
        opener.postMessage('ready', '*');
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('got'), 'after');
  assert.equal(await s.until('refused'), 'null true');
});

test('a message goes only to the origin it is meant for, and says who sent it as the host knows', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}side');
      addEventListener('message', (e) => {
        if (e.data !== 'ready') return;
        w.postMessage('to me', '/');
        w.postMessage('to another', 'https://other.test');
        w.postMessage('to it', '${PROVIDER.slice(0, -1)}');
        try { w.postMessage('bad', 'not a url'); } catch (x) { console.log('threw', x.name); }
      });
    `),
    {
      [`${PROVIDER}side`]: page(`
        addEventListener('message', (e) => console.log('got', e.data, e.origin));
        opener.postMessage('ready', '*');
      `),
    },
  );
  await s.press();
  assert.equal(await s.until('threw'), 'SyntaxError');
  assert.equal(await s.until('got'), `to it ${APP.slice(0, -1)}`);
  await act(() => new Promise((r) => setTimeout(r, 40)));
  assert.equal(s.logs.filter((l) => l.startsWith('log: got')).length, 1);
});

/** A host by itself, as its bridge is asked by a facade a page has bent. */
function hostAt(url: string, shared = new DomShared()): DomHost {
  const seams = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'handle'
          ? { base: null }
          : key === 'log'
            ? () => {}
            : undefined,
    },
  );
  return new DomHost(new Document([]), seams as HostSeams, url, shared);
}

const refused = (answer: unknown): boolean =>
  typeof answer === 'string' && answer.startsWith('\u0001SecurityError');

test('the host refuses what reaches another origin, whatever the facade asks', () => {
  const page = hostAt(`${APP}page`);
  // its own address, which every check of its origin reads
  assert.ok(refused(page.bridge('setLocation', `${PROVIDER}page`)));
  assert.equal(page.url, `${APP}page`);
  assert.equal(page.bridge('setLocation', `${APP}other`), null);
  assert.equal(page.url, `${APP}other`);

  // a frame of another origin: its address, and its document by rewriting it
  const frame = new Element('iframe', {});
  appendChild(page.document, frame);
  const held = new Document([]);
  page.shared.frames.set(frame, held);
  page.shared.frameAt.set(frame, `${PROVIDER}side`);
  const id = page.idOf(frame);
  assert.equal(page.bridge('frameDocument', id), 0);
  assert.ok(refused(page.bridge('frameLocation', id)));
  assert.ok(refused(page.bridge('setFrameLocation', id, `${APP}mine`)));
  assert.equal(page.bridge('frameDocument', id), 0);
  assert.equal(page.shared.frameAt.get(frame), `${PROVIDER}side`);

  // and one of its own, which keeps to its origin
  page.shared.frameAt.set(frame, `${APP}side`);
  assert.equal(page.bridge('frameLocation', id), `${APP}side`);
  assert.equal(page.bridge('setFrameLocation', id, `${APP}side#x`), null);
  assert.ok(refused(page.bridge('setFrameLocation', id, `${PROVIDER}side`)));

  // the element a frame's document is in, from another origin's realm
  const inside = hostAt(`${PROVIDER}side`, page.shared);
  page.shared.frameOf.set(inside.document, frame);
  inside.foreignParent = true;
  assert.equal(inside.bridge('frameElement', 1), 0);
  inside.foreignParent = false;
  assert.notEqual(inside.bridge('frameElement', 1), 0);

  // a node handed across realms, only to its own origin
  inside.bridge('handOver', 1);
  assert.ok(refused(page.bridge('takeNode')));
  const same = hostAt(`${APP}again`, page.shared);
  page.bridge('handOver', 1);
  assert.equal(typeof same.bridge('takeNode'), 'number');
});

// --- Cross-Origin-Opener-Policy ---------------------------------------------

/** A popup that says whether it has an opener, and an opener that keeps saying
 *  what it reads of the popup, so that a test can read it after the fact. */
const WATCHED = (url: string, name = '') =>
  pressed(`
    self.w = window.open('${url}', '${name}');
    setInterval(() => console.log('state', w.closed, w.length), 5);
  `);
const SAYS = page(
  `console.log('inside', opener !== null, JSON.stringify(name));`,
);

/** What the opener reads of the popup once the popup has come in. */
async function openerRead(s: Scene): Promise<string> {
  const lines = (): string[] =>
    s.logs.filter((l) => l.startsWith('log: state'));
  const before = lines().length;
  await s.when(() => lines().length > before + 2, 'the opener went quiet');
  return lines().at(-1)!.slice('log: state '.length);
}

test('a document with COOP takes its window from its opener: closed, no opener, no name, and nothing crosses', async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${APP}strict', 'named');
      console.log('opened', w.closed, w.opener === window);
      addEventListener('message', (e) => console.log('heard', e.data));
      const timer = setInterval(() => {
        if (!w.closed) return;
        clearInterval(timer);
        // no name, with no navigable, and the document it left, of this
        // origin, as Chromium has it (WPT's coop-csp-sandbox-navigate)
        console.log('severed', w.closed, w.length, w.opener, JSON.stringify(w.name), w.document.nodeType);
        w.postMessage('to the popup', '*');
        w.close();
        // a name finds no window of another group, which it would go to
        const again = window.open('', 'named');
        console.log('found', again === w, again.closed);
        setTimeout(() => console.log('waited'), 30);
      }, 5);
    `),
    {
      [`${APP}strict`]: {
        body: page(`
          console.log('inside', opener, JSON.stringify(name));
          addEventListener('message', (e) => console.log('told', e.data));
          setInterval(() => console.log('alive'), 10);
        `),
        headers: coop('same-origin'),
      },
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('opened'), 'false true');
  assert.equal(await s.until('inside'), 'null ""');
  assert.equal(await s.until('severed'), 'true 0 null "" 9');
  assert.equal(await s.until('found'), 'false false');
  await s.until('waited');
  assert.ok(!s.logs.some((l) => l.startsWith('log: told')), s.logs.join('\n'));
  // that is a window to its host still, which it did not close
  assert.equal(s.popups[0].closed, false);
  assert.equal(s.shown().length, 3);
  await act(async () => s.popups[0].close());
  await s.when(() => s.shown().length === 2, 'the window stayed');
});

for (const [opener, url, policy, kept] of [
  [[], `${APP}side`, '', true],
  [[], `${PROVIDER}side`, 'unsafe-none', true],
  [[], `${APP}side`, 'same-origin', false],
  [[], `${APP}side`, 'same-origin-allow-popups', false],
  [coop('same-origin'), `${APP}side`, 'same-origin', true],
  [coop('same-origin'), `${APP}side`, '', false],
  [coop('same-origin'), `${APP}side`, 'same-origin-allow-popups', false],
  [coop('same-origin'), `${PROVIDER}side`, 'same-origin', false],
  [coop('same-origin-allow-popups'), `${APP}side`, '', true],
  [coop('same-origin-allow-popups'), `${PROVIDER}side`, '', true],
  [
    coop('same-origin-allow-popups'),
    `${APP}side`,
    'same-origin-allow-popups',
    true,
  ],
  [
    coop('same-origin-allow-popups'),
    `${PROVIDER}side`,
    'same-origin-allow-popups',
    false,
  ],
  [coop('same-origin-allow-popups'), `${APP}side`, 'same-origin', false],
  [[], `${APP}side`, 'noopener-allow-popups', false],
  [coop('noopener-allow-popups'), `${APP}side`, '', true],
  [coop('noopener-allow-popups'), `${APP}side`, 'noopener-allow-popups', false],
] as [Headers, string, string, boolean][]) {
  const said = opener[0]?.[1] ?? 'none';
  test(`an opener of ${said} ${kept ? 'keeps' : 'loses'} ${url.slice(8)} of ${policy || 'none'}`, async () => {
    const s = await scene(
      WATCHED(url),
      { [url]: { body: SAYS, headers: policy ? coop(policy) : [] } },
      { headers: opener },
    );
    await s.press();
    assert.equal(await s.until('inside'), `${kept} ""`);
    assert.equal(await openerRead(s), kept ? 'false 0' : 'true 0');
  });
}

test('same-origin with an embedder policy is a policy of its own, which same-origin alone does not match', async () => {
  const isolated: Headers = [
    ...coop('same-origin'),
    ['cross-origin-embedder-policy', 'require-corp'],
  ];
  for (const [popup, kept] of [
    [isolated, true],
    [coop('same-origin'), false],
  ] as [Headers, boolean][]) {
    const s = await scene(
      WATCHED(`${APP}side`),
      { [`${APP}side`]: { body: SAYS, headers: popup } },
      { headers: isolated },
    );
    await s.press();
    assert.equal(await s.until('inside'), `${kept} ""`);
    await cleanup();
  }
});

test('nothing here is isolated, whatever a document asks: its realm shares a process', async () => {
  const s = await scene(
    page(`
      console.log('isolated', crossOriginIsolated);
      crossOriginIsolated = true;
      console.log('still', crossOriginIsolated);
    `),
    {},
    {
      headers: [
        ...coop('same-origin'),
        ['cross-origin-embedder-policy', 'require-corp'],
      ],
    },
  );
  assert.equal(await s.until('isolated'), 'false');
  assert.equal(await s.until('still'), 'false');
});

test('a popup login comes home to a same-origin-allow-popups opener: another origin, a redirect, and the callback posts and closes', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}login', 'login', 'popup,width=400,height=300');
      addEventListener('message', (e) => {
        console.log('code', e.data.code, e.origin, e.source === w);
        setTimeout(() => console.log('closed', w.closed), 40);
      });
    `),
    {
      [`${PROVIDER}login`]: page(
        `console.log('provider', opener !== null, name);
         location.href = '${PROVIDER}authorize';`,
      ),
      [`${PROVIDER}authorize`]: { redirect: `${APP}callback?code=abc` },
      [`${APP}callback?code=abc`]: page(
        `const code = new URLSearchParams(location.search).get('code');
         window.opener.postMessage({ code }, window.origin);
         window.close();`,
      ),
    },
    { headers: coop('same-origin-allow-popups') },
  );
  await s.press();
  assert.equal(await s.until('provider'), 'true login');
  assert.equal(await s.until('code'), `abc ${APP.slice(0, -1)} true`);
  assert.equal(await s.until('closed'), 'true');
  await s.when(() => s.shown().length === 1, 'the popup still showed');
});

test('the opener polls through a same-origin-allow-popups login, and reads the popup once it is home', async () => {
  const s = await scene(
    pressed(`
      const w = window.open('${PROVIDER}login');
      const timer = setInterval(() => {
        try {
          const at = w.location.href;
          if (at === 'about:blank') return;
          clearInterval(timer);
          console.log('home', at, w.document.title, w.closed);
        } catch {}
      }, 5);
    `),
    {
      [`${PROVIDER}login`]: page(`location.href = '${APP}callback';`),
      [`${APP}callback`]: `<!doctype html><title>done</title><body>done`,
    },
    { headers: coop('same-origin-allow-popups') },
  );
  await s.press();
  assert.equal(await s.until('home'), `${APP}callback done false`);
});

test('a callback with a policy of its own ends the login, since a provider with none does not match it', async () => {
  const s = await scene(
    WATCHED(`${PROVIDER}login`),
    {
      [`${PROVIDER}login`]: page(`location.href = '${APP}callback';`),
      [`${APP}callback`]: {
        body: SAYS,
        headers: coop('same-origin-allow-popups'),
      },
    },
    { headers: coop('same-origin-allow-popups') },
  );
  await s.press();
  assert.equal(await s.until('inside'), 'false ""');
  assert.equal(await openerRead(s), 'true 0');
});

for (const [title, opener, redirect, last, kept] of [
  [
    'a redirect with the policy of both ends keeps the window',
    coop('same-origin'),
    { redirect: `${APP}side`, headers: coop('same-origin') },
    coop('same-origin'),
    true,
  ],
  [
    'a redirect with no policy loses it, whatever the last response says',
    coop('same-origin'),
    { redirect: `${APP}side` },
    coop('same-origin'),
    false,
  ],
  [
    'a redirect with a policy loses it, where the last response has none',
    [],
    { redirect: `${PROVIDER}side`, headers: coop('same-origin') },
    [],
    false,
  ],
  [
    'same-origin-allow-popups lets a redirect through, and holds what it led to',
    coop('same-origin-allow-popups'),
    { redirect: `${APP}side` },
    coop('same-origin-allow-popups'),
    false,
  ],
  [
    'what a redirect took a window out of, a last response that agrees with it does not put it back in',
    [],
    { redirect: `${APP}side`, headers: coop('same-origin') },
    coop('same-origin'),
    false,
  ],
] as [string, Headers, Answer, Headers, boolean][]) {
  test(title, async () => {
    const side =
      typeof redirect === 'object' && 'redirect' in redirect
        ? redirect.redirect
        : '';
    const s = await scene(
      WATCHED(`${APP}go`),
      { [`${APP}go`]: redirect, [side]: { body: SAYS, headers: last } },
      { headers: opener },
    );
    await s.press();
    assert.equal(await s.until('inside'), `${kept} ""`);
    assert.equal(await openerRead(s), kept ? 'false 0' : 'true 0');
  });
}

test('an opener that goes to a document with COOP leaves what it opened behind, and that goes on', async () => {
  const s = await scene(
    pressed(`
      window.open('${APP}side');
      addEventListener('message', () => { location.href = '${APP}strict'; });
    `),
    {
      [`${APP}side`]: page(`
        opener.postMessage('here', '*');
        const timer = setInterval(() => {
          if (opener) return;
          clearInterval(timer);
          console.log('alone', opener);
        }, 5);
      `),
      [`${APP}strict`]: {
        body: page(`console.log('arrived', opener, JSON.stringify(name));`),
        headers: coop('same-origin'),
      },
    },
  );
  await s.press();
  assert.equal(await s.until('arrived'), 'null ""');
  assert.equal(await s.until('alone'), 'null');
  assert.equal(s.shown().length, 2);
});

test('an opener that left goes on in its new group through every document after, and reads what it opens', async () => {
  const strict = (next: string, code: string): Answer => ({
    body: page(`console.log('at', location.pathname); ${code} ${next}`),
    headers: coop('same-origin'),
  });
  const s = await scene(
    pressed(`
      window.open('${APP}side', 'side');
      addEventListener('message', () => { location.href = '${APP}two'; });
    `),
    {
      [`${APP}side`]: page(`opener.postMessage('here', '*');`),
      [`${APP}two`]: strict(`location.href = '${APP}three';`, ''),
      // the second document since it left: a tab's slot is found by its session
      [`${APP}three`]: strict(
        '',
        `const found = window.open('', 'side');
         console.log('named', found.location.href);
         const child = window.open('${APP}four', 'child');
         console.log('child', child.document.readyState, child.opener === window);`,
      ),
      [`${APP}four`]: { body: SAYS, headers: coop('same-origin') },
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('named'), 'about:blank');
  assert.equal(await s.until('child'), 'complete true');
  assert.equal(await s.until('inside'), 'true "child"');
  // what it left is out of reach of the name it left by: a window of its own
  assert.equal(s.popups.length, 3);
});

test('the about:blank a window left behind runs nothing from then on', async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${APP}strict');
      w.setInterval(() => console.log('tick'), 2);
    `),
    { [`${APP}strict`]: { body: SAYS, headers: coop('same-origin') } },
  );
  await s.press();
  await s.until('inside');
  const ticks = () => s.logs.filter((l) => l === 'log: tick').length;
  const was = ticks();
  await act(() => new Promise((r) => setTimeout(r, 60)));
  assert.equal(ticks(), was);
});

test('a window that left says who sent it there, as it would have', async () => {
  const s = await scene(WATCHED(`${APP}strict`), {
    [`${APP}strict`]: {
      body: page(`console.log('referrer', document.referrer);`),
      headers: coop('same-origin'),
    },
  });
  await s.press();
  assert.equal(await s.until('referrer'), APP);
});

test('a frame that opened a window keeps it as the frame goes on, whatever the page it is in asks of its windows', async () => {
  const s = await scene(
    page(`
      const frame = document.createElement('iframe');
      frame.src = '${APP}framed';
      document.body.append(frame);
    `),
    {
      [`${APP}framed`]: page(`
        window.name = 'kept';
        window.open('${APP}side', 'side');
        addEventListener('message', () => { location.href = '${APP}again'; });
      `),
      [`${APP}again`]: page(`console.log('again');`),
      [`${APP}side`]: {
        body: page(`
          opener.postMessage('here', '*');
          setInterval(() => console.log('side', opener !== null), 5);
        `),
        headers: coop('same-origin'),
      },
    },
    { headers: coop('same-origin'), popups: { unblocked: true } },
  );
  await s.when(
    () => s.logs.some((l) => l.endsWith('again')),
    'the frame never went on',
  );
  await act(() => new Promise((r) => setTimeout(r, 30)));
  const said = s.logs.filter((l) => l.startsWith('log: side'));
  assert.equal(said.at(-1), 'log: side true');
});

test('a window that left its group opens windows of its own, under numbers no other window has', async () => {
  const s = await scene(
    WATCHED(`${APP}strict`),
    {
      [`${APP}strict`]: {
        body: page(`
          const child = window.open('${APP}child', 'child');
          addEventListener('message', (e) => console.log('heard', e.data, e.source === child));
        `),
        headers: coop('same-origin'),
      },
      [`${APP}child`]: {
        body: page(`opener.postMessage(String(opener.closed), '*');`),
        headers: coop('same-origin'),
      },
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('heard'), 'false true');
  assert.equal(new Set(s.popups.map((p) => p.id)).size, 2);
  assert.equal(await openerRead(s), 'true 0');
});

test('its history goes back with it: a document the window goes back to has no opener either', async () => {
  const s = await scene(WATCHED(`${APP}one`), {
    [`${APP}one`]: page(`
        console.log('one', opener !== null, JSON.stringify(name));
        if (!sessionStorage.seen) {
          sessionStorage.seen = 1;
          location.href = '${APP}strict';
        }
      `),
    [`${APP}strict`]: {
      body: page(`location.href = '${APP}one';`),
      headers: coop('same-origin'),
    },
  });
  await s.press();
  assert.equal(await s.until('one'), 'true ""');
  await s.when(
    () => s.logs.filter((l) => l.startsWith('log: one')).length === 2,
    'it never came back',
  );
  assert.equal(
    s.logs.filter((l) => l.startsWith('log: one')).at(-1),
    'log: one false ""',
  );
});

test('a window that left is a window of no group: a same-origin opener gets nothing of it, whatever it replaces', async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${APP}side');
      const timer = setInterval(() => {
        if (!w.closed) return;
        clearInterval(timer);
        ${STEAL('self.w', 'console.log')}
      }, 5);
    `),
    {
      [`${APP}side`]: {
        body: page(`${VICTIM}`),
        headers: coop('same-origin'),
      },
    },
  );
  await s.press();
  assert.equal(await s.until('attacked'), 'true []');
});

test('a window that left is a window of no group: nor does it have anything of its opener', async () => {
  const s = await scene(
    pressed(`${VICTIM} self.w = window.open('${APP}side');`),
    {
      [`${APP}side`]: {
        body: page(`
          console.log('inside', opener);
          ${STEAL('window.opener', 'console.log')}
        `),
        headers: coop('same-origin'),
      },
    },
  );
  await s.press();
  assert.equal(await s.until('inside'), 'null');
  assert.match(await s.until('attacked'), / \[\]$/);
});

test('the host decides: a document whose window left reaches no window of its group by a number, and none reaches it', () => {
  const group = new WindowGroup(new DomShared());
  const told: string[] = [];
  const window = (name: string, opener: WindowSlot | null) => {
    const slot = new WindowSlot(group, opener, null);
    const runner = {
      slot,
      host: { shared: group.shared, origin: 'https://app.test' },
      seams: {},
      engine: {
        call: (entry: string) => told.push(`${name} ${entry}`),
        unlinkWindow: (id: number, gone: boolean) =>
          told.push(`${name} lost ${id === slot.id ? 'itself' : id} ${gone}`),
      },
    } as unknown as ScriptRunner;
    slot.name = name;
    slot.runner = runner;
    slot.active = { value: 'unsafe-none', origin: 'https://app.test' };
    return { slot, runner, ops: windowOps(runner, () => runner) };
  };
  const a = window('a', null);
  const b = window('b', a.slot);
  assert.equal(a.ops.find('b'), b.slot.id);
  assert.equal(b.ops.openerOf(b.slot.id), a.slot.id);
  told.length = 0;

  const next = a.slot.arrives(`${APP}strict`, coop('same-origin'), [], {});

  assert.notEqual(next, a.slot);
  assert.equal(next.opener, null);
  assert.equal(next.name, '');
  assert.notEqual(next.group, group, 'a group of its own');
  assert.notEqual(next.group.shared, group.shared, 'over a tree of its own');
  assert.equal(next.group.shared.windows, next.group, 'and the two are one');
  assert.notEqual(next.id, a.slot.id);
  assert.equal(group.slots.has(a.slot), false);
  assert.equal(a.slot.closing, true);
  assert.equal(b.slot.opener, null, 'what it opened has no opener');
  assert.deepEqual(told.sort(), [
    `a lost ${b.slot.id} true`,
    `b lost ${a.slot.id} true`,
  ]);

  // what is left of the document it showed, while the host lets it go
  told.length = 0;
  assert.equal(a.ops.find('b'), 0);
  assert.equal(a.ops.openerOf(b.slot.id), 0);
  a.ops.post(-b.slot.id, 'text', '*');
  a.ops.wire(-b.slot.id, 'text');
  // and what is left behind has lost it
  assert.equal(b.ops.find('a'), 0);
  assert.equal(b.ops.openerOf(a.slot.id), 0);
  b.ops.post(-a.slot.id, 'text', '*');
  assert.deepEqual(told, []);

  // a window on its way out is not brought back by what comes to it
  const c = window('c', null);
  c.slot.closing = true;
  assert.equal(
    c.slot.arrives(`${APP}strict`, coop('same-origin'), [], {}),
    c.slot,
  );
});

test('a document in a frame says nothing to its window, whatever its policy', async () => {
  const s = await scene(WATCHED(`${APP}side`), {
    [`${APP}side`]: {
      body: page(`
          const frame = document.createElement('iframe');
          frame.src = '${APP}framed';
          document.body.append(frame);
          console.log('inside', opener !== null, JSON.stringify(name));
        `),
      headers: coop('unsafe-none'),
    },
    [`${APP}framed`]: {
      body: page(`console.log('framed', parent !== self);`),
      headers: coop('same-origin'),
    },
  });
  await s.press();
  assert.equal(await s.until('inside'), 'true ""');
  await s.when(
    () => s.logs.some((l) => l.endsWith('framed true')),
    'the frame never ran',
  );
  assert.equal(await openerRead(s), 'false 1');
});

test('over no secure context a policy says nothing', async () => {
  const url = 'http://plain.test/side';
  const s = await scene(WATCHED(url), {
    [url]: { body: SAYS, headers: coop('same-origin') },
  });
  await s.press();
  assert.equal(await s.until('inside'), 'true ""');
  assert.equal(await openerRead(s), 'false 0');
});

test("a window of a same-origin opener's stays through its own about:blank, and has the opener's policy there", async () => {
  const s = await scene(
    WATCHED(`${APP}side`),
    {
      [`${APP}side`]: {
        body: page(`location.href = 'about:blank';`),
        headers: coop('same-origin'),
      },
      'about:blank': '',
    },
    { headers: coop('same-origin') },
  );
  await s.press();
  await s.when(
    () => s.requests.includes('GET about:blank'),
    'it never went there',
  );
  assert.equal(await openerRead(s), 'false 0');
});

for (const [policy, frame, opened] of [
  ['same-origin', PROVIDER, false],
  ['same-origin', APP, true],
  ['same-origin-allow-popups', PROVIDER, true],
  ['', PROVIDER, true],
] as [string, string, boolean][]) {
  test(`a frame of ${frame.slice(8, -1)} in a page of ${policy || 'no policy'} ${opened ? 'opens a window' : 'opens one with no opener, and is handed none'}`, async () => {
    const s = await scene(
      page(`
        const frame = document.createElement('iframe');
        frame.src = '${frame}framed';
        document.body.append(frame);
      `),
      {
        [`${frame}framed`]: page(`
          const w = window.open('${frame}side', 'asked');
          console.log('handed', w === null);
        `),
        [`${frame}side`]: SAYS,
      },
      {
        headers: policy ? coop(policy) : [],
        popups: { unblocked: true },
      },
    );
    await s.when(
      () => s.logs.some((l) => l.includes('handed ')),
      'the frame never opened it',
    );
    assert.ok(
      s.logs.some((l) => l.endsWith(`handed ${!opened}`)),
      s.logs.join('\n'),
    );
    assert.equal(s.popups.length, opened ? 1 : 0);
    assert.deepEqual(s.tabs, opened ? [] : [`${frame}side`]);
  });
}

test('a sandboxed frame in a page of same-origin keeps its flags on the window it opens, which has no opener and is no tab', async () => {
  const s = await scene(
    page(`
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-popups allow-scripts';
      frame.srcdoc = \`<script>
        console.log('handed', window.open('${APP}plain', 'asked') === null);
      <\\/script>\`;
      document.body.append(frame);
    `),
    {
      [`${APP}plain`]: page(`
        console.log('inside', opener, JSON.stringify(name), self.origin);
      `),
    },
    { headers: coop('same-origin'), popups: { unblocked: true } },
  );
  assert.equal(await s.until('inside'), 'null "" null');
  assert.ok(
    s.logs.some((l) => l.endsWith('handed true')),
    s.logs.join('\n'),
  );
  assert.equal(s.popups.length, 1);
  assert.deepEqual(s.tabs, []);
});

/** A frame with these tokens that runs `code`, in its body. */
const sandboxed = (tokens: string, code: string): string =>
  page(`
    const frame = document.createElement('iframe');
    frame.sandbox = '${tokens}';
    frame.srcdoc = \`<body><script>${code}<\\/script>\`;
    document.body.append(frame);
  `);

test('a frame of a window a page opened closes it with top.close() only where its sandbox lets it send the top elsewhere', async () => {
  // HTML 7.2.2.3; WPT's sandbox-top-close
  const s = await scene(
    page(`
      const closes = (sandbox) => new Promise((go) => {
        const popup = window.open('about:blank');
        addEventListener('message', () => go(popup.closed), { once: true });
        const frame = popup.document.createElement('iframe');
        frame.sandbox = sandbox;
        frame.srcdoc = \`<script>
          window.top.close(); parent.opener.postMessage('done', '*');
        <\\/script>\`;
        popup.document.body.append(frame);
      });
      (async () => console.log('closed', [
        await closes('allow-scripts'),
        await closes('allow-scripts allow-top-navigation'),
      ].join()))();
    `),
    {},
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('closed'), 'false,true');
});

/** A plain `<a>` and how a script follows it, which has no opener. */
const clickBlank = (to: string, rel = ''): string => `{
  const a = document.createElement('a');
  a.href = '${to}';
  a.target = '_blank';
  a.rel = '${rel}';
  document.body.append(a);
  a.click();
}`;

/** Each way a document asks for a window with no opener. */
const NO_OPENER: [string, (to: string) => string][] = [
  ['noopener', (to) => `window.open('${to}', '_blank', 'noopener');`],
  ['noreferrer', (to) => `window.open('${to}', '', 'noreferrer');`],
  ['named noopener', (to) => `window.open('${to}', 'asked', 'noopener');`],
  ['plain target=_blank', (to) => clickBlank(to)],
  ['rel=noopener', (to) => clickBlank(to, 'noopener')],
];

for (const [how, open] of NO_OPENER) {
  test(`a sandbox's ${how} window keeps its flags, and is no tab`, async () => {
    const s = await scene(
      sandboxed('allow-popups allow-scripts', open(`${APP}plain`)),
      {
        [`${APP}plain`]: page(`
          let read = 'none';
          try { read = localStorage.length; } catch (e) { read = e.name; }
          console.log('inside', self.origin, read, opener);
        `),
      },
      { popups: { unblocked: true } },
    );
    assert.equal(await s.until('inside'), 'null SecurityError null');
    assert.deepEqual(s.tabs, []);
    assert.equal(s.popups.length, 1);
  });
}

test("a sandbox's window of no origin of its own is another opaque origin than the sandbox's, out of its reach", async () => {
  // HTML 7.3.1.2, "creating a new browsing context": a sandbox with no
  // allow-same-origin makes a new opaque origin, where the window took the
  // frame's, and its document was the frame's to read (WPT's
  // sandbox-window-open-srcdoc)
  const s = await scene(
    page(`
      addEventListener('message', (e) => console.log('reached', e.data));
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-popups allow-scripts';
      frame.srcdoc = \`<script>
        const w = window.open();
        let read = 'read';
        try { w.document; } catch (e) { read = e.name; }
        parent.postMessage(read, '*');
      <\\/script>\`;
      document.body.append(frame);
    `),
    {},
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('reached'), 'SecurityError');
});

test("a sandbox's window with no allow-scripts keeps them through two documents", async () => {
  const s = await scene(
    sandboxed(
      'allow-popups allow-scripts',
      clickBlank(`${APP}plain`).replace(`'${APP}plain'`, `'${APP}first'`),
    ),
    {
      [`${APP}first`]: page(`
        console.log('first', self.origin);
        location.href = '${APP}second';
      `),
      [`${APP}second`]: page(`
        console.log('second', self.origin, opener);
        window.open('${APP}third', '_blank', 'noopener');
      `),
      [`${APP}third`]: page(`console.log('third', self.origin, opener);`),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('first'), 'null');
  assert.equal(await s.until('second'), 'null null');
  assert.equal(await s.until('third'), 'null null');
  assert.deepEqual(s.tabs, []);
  assert.equal(s.popups.length, 2);
});

test('a host that shows no windows opens nothing for a sandbox: there is nowhere to keep its flags', async () => {
  const s = await scene(
    sandboxed(
      'allow-popups allow-scripts',
      `
      window.open('${APP}a');
      window.open('${APP}b', '_blank', 'noopener');
      ${clickBlank(`${APP}c`)}
      ${clickBlank(`${APP}d`, 'opener')}
      setTimeout(() => console.log('asked'), 20);
    `,
    ),
    {},
    { popups: null },
  );
  await s.when(() => s.logs.some((l) => l.endsWith(' asked')), 'not asked');
  await act(() => new Promise((r) => setTimeout(r, 60)));
  assert.deepEqual(s.tabs, []);
  assert.deepEqual(s.popups, []);
});

test('a host that refuses a window hands a sandbox no tab in its place', async () => {
  const s = await scene(
    sandboxed(
      'allow-popups allow-scripts',
      `
      window.open('${APP}a');
      ${clickBlank(`${APP}b`, 'opener')}
      setTimeout(() => console.log('asked'), 20);
    `,
    ),
    {},
    { refuse: true, popups: { unblocked: true } },
  );
  await s.when(() => s.logs.some((l) => l.endsWith(' asked')), 'not asked');
  await act(() => new Promise((r) => setTimeout(r, 60)));
  assert.deepEqual(s.tabs, []);
});

test('a sandbox that lets its windows out has a tab, as any document does', async () => {
  const s = await scene(
    sandboxed(
      'allow-popups allow-scripts allow-popups-to-escape-sandbox',
      `window.open('${APP}a', '_blank', 'noopener');`,
    ),
    {},
    { popups: { unblocked: true } },
  );
  await s.when(() => s.tabs.length > 0, 'no tab');
  assert.deepEqual(s.tabs, [`${APP}a`]);
  assert.deepEqual(s.popups, []);
});

test('no press behind it, a window that keeps its flags is blocked as any is', async () => {
  const blocked: string[] = [];
  const s = await scene(
    sandboxed(
      'allow-popups allow-scripts',
      `
      window.open('${APP}a', '_blank', 'noopener');
      ${clickBlank(`${APP}b`)}
      setTimeout(() => console.log('asked'), 20);
    `,
    ),
    {},
    { popups: { blocked: (url) => void blocked.push(url) } },
  );
  await s.when(() => s.logs.some((l) => l.endsWith(' asked')), 'not asked');
  assert.deepEqual(s.tabs, []);
  assert.deepEqual(s.popups, []);
  assert.deepEqual(blocked, [`${APP}a`, `${APP}b`]);
});

test("a page's own replaced builtins talk the host out of none of it", async () => {
  const s = await scene(
    sandboxed(
      'allow-popups allow-scripts',
      `
      const real = String;
      // the facade's own reading of the seam: no host to show a window
      window.String = (v) => (v === 'any' || v === 'gesture' ? 'none' : real(v));
      window.open('${APP}a');
      window.String = real;
      // and of the features: no opener asked for
      const parse = JSON.parse;
      JSON.parse = (t) => {
        const read = parse(t);
        return read && typeof read === 'object' && 'popup' in read
          ? { ...read, noopener: true }
          : read;
      };
      window.open('${APP}b');
      JSON.parse = parse;
      setTimeout(() => console.log('asked'), 20);
    `,
    ),
    {},
    { popups: { unblocked: true } },
  );
  await s.when(() => s.logs.some((l) => l.endsWith(' asked')), 'not asked');
  await act(() => new Promise((r) => setTimeout(r, 60)));
  assert.deepEqual(s.tabs, []);
  // what it asked for is a window that keeps its flags, or none
  for (const popup of s.popups) {
    assert.ok((popup as unknown as { sandbox: number }).sandbox, popup.url);
  }
});

test("a document's own policy keeps a window its flags, and a window that keeps them hands them on", async () => {
  const s = await scene(
    page(`
      window.open('${APP}a', '_blank', 'noopener');
      console.log('top', self.origin);
    `),
    {
      [`${APP}a`]: page(`
        console.log('inside', self.origin, opener);
        window.open('${APP}b', '_blank', 'noopener');
      `),
      [`${APP}b`]: page(`console.log('next', self.origin, opener);`),
    },
    {
      headers: [
        ['content-security-policy', 'sandbox allow-scripts allow-popups'],
      ],
      popups: { unblocked: true },
    },
  );
  assert.equal(await s.until('top'), 'null');
  assert.equal(await s.until('inside'), 'null null');
  assert.equal(await s.until('next'), 'null null');
  assert.deepEqual(s.tabs, []);
});

test('a sandboxed frame in a page of same-origin opens no document with a policy, by a window or by a tab', async () => {
  const s = await scene(
    page(`
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-popups allow-scripts';
      frame.srcdoc = \`<body><script>
        window.open('${APP}strict');
        const a = document.createElement('a');
        a.href = '${APP}strict';
        a.target = '_blank';
        a.rel = 'opener';
        document.body.append(a);
        a.click();
        setTimeout(() => console.log('clicked'), 20);
      <\\/script>\`;
      document.body.append(frame);
    `),
    {
      [`${APP}strict`]: {
        body: page(`console.log('ran');`),
        headers: coop('same-origin'),
      },
    },
    { headers: coop('same-origin'), popups: { unblocked: true } },
  );
  await s.when(
    () => s.logs.some((l) => l.endsWith('clicked')),
    'the frame never ran',
  );
  await act(() => new Promise((r) => setTimeout(r, 40)));
  assert.ok(!s.logs.includes('log: ran'), s.logs.join('\n'));
  assert.deepEqual(s.tabs, []);
});

test('a frame of another origin finds a window by its name all the same, and a link it follows has no opener', async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${APP}side', 'named');
      const frame = document.createElement('iframe');
      frame.src = '${PROVIDER}framed';
      document.body.append(frame);
    `),
    {
      [`${APP}side`]: { body: page(``), headers: coop('same-origin') },
      [`${APP}again`]: { body: SAYS, headers: coop('same-origin') },
      [`${PROVIDER}framed`]: page(`
        console.log('found', window.open('', 'named') !== null);
        const a = document.createElement('a');
        a.href = '${PROVIDER}linked';
        a.target = 'asked';
        document.body.append(a);
        a.click();
        setTimeout(() => console.log('clicked'), 10);
      `),
    },
    {
      headers: coop('same-origin'),
      popups: { unblocked: true },
    },
  );
  await s.press();
  await s.when(
    () => s.logs.some((l) => l.endsWith('clicked')),
    'the frame never ran',
  );
  assert.ok(
    s.logs.some((l) => l.endsWith('found true')),
    s.logs.join('\n'),
  );
  assert.equal(s.popups.length, 1, 'no window of its own');
  assert.deepEqual(s.tabs, [`${PROVIDER}linked`]);
});

test('a local document goes by who sent the window there: another window, and the window itself', async () => {
  for (const [who, kept] of [
    ['opener', false],
    ['itself', true],
  ] as [string, boolean][]) {
    const s = await scene(
      pressed(`
        self.w = window.open('${PROVIDER}side');
        setInterval(() => console.log('state', w.closed, w.length), 5);
        addEventListener('message', () => { w.location = 'about:blank'; });
      `),
      {
        [`${PROVIDER}side`]: page(
          who === 'opener'
            ? `opener.postMessage('go', '*');`
            : `location.href = 'about:blank';`,
        ),
        'about:blank': '',
      },
      { headers: coop('same-origin-allow-popups') },
    );
    await s.press();
    await s.when(
      () => s.requests.includes('GET about:blank'),
      'it never went there',
    );
    await act(() => new Promise((r) => setTimeout(r, 30)));
    assert.equal(await openerRead(s), kept ? 'false 0' : 'true 0', who);
    await cleanup();
  }
});

test('a window of this origin sent to a local document by its name goes by who sent it, which its location cannot say', async () => {
  const s = await scene(
    pressed(`
      self.w = window.open('${APP}side', 'named');
      setInterval(() => console.log('state', w.closed, w.length), 5);
      addEventListener('message', () => { window.open('about:blank', 'named'); });
    `),
    {
      [`${APP}side`]: page(`opener.postMessage('go', '*');`),
      'about:blank': '',
    },
    {
      headers: coop('same-origin-allow-popups'),
      popups: { unblocked: true },
    },
  );
  await s.press();
  await s.when(
    () => s.requests.includes('GET about:blank'),
    'it never went there',
  );
  await act(() => new Promise((r) => setTimeout(r, 30)));
  assert.equal(await openerRead(s), 'true 0');
});

test('document.write ends a window being the one it opened with, so same-origin-allow-popups no longer lets it through', async () => {
  for (const [write, kept] of [
    ['', true],
    [`w.document.write('<p>written</p>'); w.document.close();`, false],
  ] as [string, boolean][]) {
    const s = await scene(
      pressed(`
        self.w = window.open();
        ${write}
        setTimeout(() => { w.location = '${PROVIDER}side'; }, 10);
        setInterval(() => console.log('state', w.closed, w.length), 5);
      `),
      { [`${PROVIDER}side`]: SAYS },
      { headers: coop('same-origin-allow-popups') },
    );
    await s.press();
    assert.equal(await s.until('inside'), `${kept} ""`);
    assert.equal(await openerRead(s), kept ? 'false 0' : 'true 0');
    await cleanup();
  }
});

test('a window with sandboxing flags turns a document with a policy down: nothing of it runs or is drawn, and the window has gone', async () => {
  const body = `<!doctype html><body style="margin:0;background:#ff0000"><script>console.log('ran');</script>`;
  const s = await scene(
    page(`
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-popups allow-scripts allow-same-origin';
      frame.srcdoc = \`<script>
        const w = window.open('${APP}strict');
        setInterval(() => console.log('state', w.closed), 5);
      <\\/script>\`;
      document.body.append(frame);
    `),
    { [`${APP}strict`]: { body, headers: coop('same-origin') } },
    { popups: { unblocked: true } },
  );
  await s.when(
    () => s.logs.some((l) => l.endsWith('state true')),
    'the window was still there',
  );
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(!s.logs.includes('log: ran'), s.logs.join('\n'));
  if (FONTS) {
    await assert.rejects(
      waitForPixel(s.ctx, 20, 300, '#ff0000', { timeout: 200 }),
      'the document was drawn',
    );
  }
});

test("a window's flags let a document with no policy through", async () => {
  const s = await scene(
    page(`
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-popups allow-scripts';
      frame.srcdoc = \`<script>window.open('${APP}plain');<\\/script>\`;
      document.body.append(frame);
    `),
    { [`${APP}plain`]: SAYS },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('inside'), 'true ""');
});

test("a document's own sandbox is no refusal: it loads, of an opaque origin, and that alone takes it from its opener", async () => {
  const s = await scene(
    WATCHED(`${APP}side`),
    {
      [`${APP}side`]: {
        body: SAYS,
        headers: [
          ...coop('same-origin'),
          ['content-security-policy', 'sandbox allow-scripts'],
        ],
      },
    },
    { headers: coop('same-origin') },
  );
  await s.press();
  assert.equal(await s.until('inside'), 'false ""');
  assert.equal(await openerRead(s), 'true 0');
});

test('a host that hands in no headers is a host of no policies', async () => {
  const s = await scene(WATCHED(`${PROVIDER}side`), {
    [`${PROVIDER}side`]: SAYS,
  });
  await s.press();
  assert.equal(await s.until('inside'), 'true ""');
});

test('the header reads as a structured item, by the rules WPT holds three browsers to', () => {
  for (const value of [
    'same-origin',
    ' same-origin',
    'same-origin ',
    '\tsame-origin',
    'same-origin\t',
    'same-origin;same-origin',
    'same-origin; foo=bar',
    'same-origin; report-to="endpoint"',
    'same-origin; a=1; b=2.5; c=?1; d=:YWJj:; e="s\\"t"',
  ]) {
    assert.equal(itemToken(value), 'same-origin', JSON.stringify(value));
  }
  for (const value of [
    'same-origin;',
    '\vsame-origin\v',
    '\fsame-origin\f',
    '\rsame-origin\r',
    'same-origin;\tfoo=bar',
    'same-origin ;foo=bar',
    'same-origin; foo=bar;',
    '"same-origin"',
    ':c2FtZS1vcmlnaW4=:',
    '?1',
    '1',
    '$same-origin',
    'same-origin same-origin',
    'same-origin,same-origin',
    'same-origin, same-origin',
    'same-origin; é=1',
    'sämé-origin',
    '',
  ]) {
    assert.equal(itemToken(value), null, JSON.stringify(value));
  }
  assert.equal(itemToken('Same-origin'), 'Same-origin');
  assert.equal(itemToken('*same-origin'), '*same-origin');
});

test('a policy is read from a response as HTML reads one', () => {
  const read = (headers: Headers, secure = true): OpenerPolicy =>
    openerPolicyOf(headers, secure);
  assert.equal(read([]), 'unsafe-none');
  assert.equal(read(coop('same-origin'), false), 'unsafe-none');
  assert.equal(read(coop('same-origin')), 'same-origin');
  assert.equal(read(coop('Same-origin')), 'unsafe-none');
  assert.equal(read(coop('same-site')), 'unsafe-none');
  assert.equal(read(coop('unsafe-none; report-to=x')), 'unsafe-none');
  assert.equal(
    read(coop('same-origin-allow-popups')),
    'same-origin-allow-popups',
  );
  assert.equal(read(coop('noopener-allow-popups')), 'noopener-allow-popups');
  // two lines of a header are a list, which is no item
  assert.equal(
    read([...coop('same-origin'), ...coop('same-origin')]),
    'unsafe-none',
  );
  for (const coep of ['require-corp', 'credentialless']) {
    assert.equal(
      read([...coop('same-origin'), ['Cross-Origin-Embedder-Policy', coep]]),
      'same-origin-plus-coep',
    );
  }
  assert.equal(
    read([...coop('same-origin'), ['cross-origin-embedder-policy', 'x']]),
    'same-origin',
  );
  assert.equal(
    read([
      ...coop('same-origin-allow-popups'),
      ['cross-origin-embedder-policy', 'require-corp'],
    ]),
    'same-origin-allow-popups',
  );
});

test('an access to a window a report-only policy would have parted from its opener is reported to its observers and its endpoint', async () => {
  // HTML 7.1.3.3: WPT's cross-origin-opener-policy/reporting/access-reporting.
  // The popup's report-only switch gives it a virtual group of its own, and
  // the opener's `blur()` of it is reported, with Chromium's names
  const s = await scene(
    pressed(`
      const w = window.open('${APP}side');
      const timer = setInterval(() => {
        if (!w.document || w.document.URL !== '${APP}side') return;
        clearInterval(timer);
        const observer = new ReportingObserver(() => {});
        observer.observe();
        w.blur();
        w.name;
        const [r] = observer.takeRecords();
        console.log('reports', r && [r.type, r.url, r.body.type, r.body.property,
          r.body.effectivePolicy, r.body.openeeURL, r.body.initialPopupURL].join(' '));
      }, 5);
    `),
    { [`${APP}side`]: page(`console.log('side')`) },
    {
      popups: { unblocked: true },
      headers: [
        [
          'cross-origin-opener-policy-report-only',
          'same-origin; report-to="r"',
        ],
        ['reporting-endpoints', 'r="/report"'],
      ],
    },
  );
  await s.press();
  assert.equal(
    await s.until('reports'),
    `coop-access-violation ${APP} access-from-coop-page-to-openee blur same-origin ${APP}side ${APP}side`,
  );
  await s.when(
    () => s.requests.includes(`POST ${APP}report`),
    'the report was sent',
  );
});

test('a group switch, and one a report-only policy would make, is reported to the endpoints both documents name', () => {
  // HTML 7.1.3.4: WPT's cross-origin-opener-policy/reporting/navigation-reporting
  const endpoints = new Map([
    ['e', '/report?e'],
    ['ro', '/report?ro'],
  ]);
  const doc = (
    url: string,
    headers: [string, string][],
    origin = new URL(url).origin,
  ): PolicyOf => ({
    value: openerPolicyOf(headers, true),
    origin,
    reporting: openerReportingOf(headers, url, true, endpoints),
  });
  const opener = doc(`${APP}page`, [
    ['cross-origin-opener-policy', 'same-origin; report-to="e"'],
  ]);
  const popup = doc('https://other.test/popup', [
    ['cross-origin-opener-policy', 'same-origin; report-to="e"'],
  ]);
  const reports = groupSwitchReports(
    true,
    opener,
    [popup],
    APP.slice(0, -1),
    '',
  );
  assert.deepEqual(
    reports.map((r) => [r.endpoint, JSON.parse(r.body)[0].body]),
    [
      [
        'https://other.test/report?e',
        {
          disposition: 'enforce',
          effectivePolicy: 'same-origin',
          previousResponseURL: '',
          referrer: '',
          type: 'navigation-to-response',
        },
      ],
      [
        `${APP}report?e`,
        {
          disposition: 'enforce',
          effectivePolicy: 'same-origin',
          nextResponseURL: 'https://other.test/popup',
          type: 'navigation-from-response',
        },
      ],
    ],
  );
  // a token is no endpoint, and a report-only policy reports as `reporting`
  assert.equal(
    openerReportingOf(
      [['cross-origin-opener-policy', 'same-origin; report-to=e']],
      `${APP}page`,
      true,
      endpoints,
    ).endpoint,
    null,
  );
  const watched = doc(`${APP}next`, [
    ['cross-origin-opener-policy-report-only', 'same-origin; report-to="ro"'],
  ]);
  const plain = doc(`${APP}page`, []);
  assert.deepEqual(
    groupSwitchReports(false, plain, [watched], APP.slice(0, -1), APP).map(
      (r) => JSON.parse(r.body)[0].body.disposition,
    ),
    ['reporting'],
  );
});

test('what requires a browsing context group switch, as HTML has it', () => {
  const at = (value: OpenerPolicy, origin = APP): PolicyOf => ({
    value,
    origin,
  });
  const other = 'https://other.test';
  // the matching rule: both none, or one value in one origin
  assert.equal(
    requiresGroupSwitch(false, at('unsafe-none'), at('unsafe-none', other)),
    false,
  );
  assert.equal(
    requiresGroupSwitch(false, at('unsafe-none'), at('same-origin')),
    true,
  );
  assert.equal(
    requiresGroupSwitch(false, at('same-origin'), at('same-origin')),
    false,
  );
  assert.equal(
    requiresGroupSwitch(false, at('same-origin'), at('same-origin', other)),
    true,
  );
  assert.equal(
    requiresGroupSwitch(false, at('same-origin'), at('same-origin-plus-coep')),
    true,
  );
  // an opaque origin is no other's
  assert.equal(
    requiresGroupSwitch(
      false,
      at('same-origin', 'null'),
      at('same-origin', 'null'),
    ),
    true,
  );
  // what only a window's first document lets through
  assert.equal(
    requiresGroupSwitch(
      true,
      at('same-origin-allow-popups'),
      at('unsafe-none', other),
    ),
    false,
  );
  assert.equal(
    requiresGroupSwitch(
      false,
      at('same-origin-allow-popups'),
      at('unsafe-none', other),
    ),
    true,
  );
  assert.equal(
    requiresGroupSwitch(
      true,
      at('noopener-allow-popups'),
      at('unsafe-none', other),
    ),
    false,
  );
  assert.equal(
    requiresGroupSwitch(true, at('same-origin'), at('unsafe-none')),
    true,
  );
  // noopener-allow-popups keeps no opener at all, and only at its first
  assert.equal(
    requiresGroupSwitch(
      true,
      at('noopener-allow-popups'),
      at('noopener-allow-popups'),
    ),
    true,
  );
  assert.equal(
    requiresGroupSwitch(
      false,
      at('noopener-allow-popups'),
      at('noopener-allow-popups'),
    ),
    false,
  );
  // a chain is each held to the one before, and none puts a switch back
  assert.equal(
    leavesGroup(true, at('same-origin-allow-popups'), [
      at('unsafe-none', other),
      at('same-origin-allow-popups'),
    ]),
    true,
  );
  assert.equal(
    leavesGroup(false, at('same-origin'), [
      at('unsafe-none'),
      at('same-origin'),
    ]),
    true,
  );
  assert.equal(
    leavesGroup(false, at('unsafe-none'), [
      at('same-origin'),
      at('same-origin'),
    ]),
    true,
  );
  assert.equal(leavesGroup(false, at('unsafe-none'), []), false);
});

test('features read as HTML reads them', () => {
  const popup = (text: string) => parseWindowFeatures(text).popup;
  assert.equal(popup(''), false);
  assert.equal(popup('popup'), true);
  assert.equal(popup('popup=0'), false);
  assert.equal(popup('popup=no'), false);
  assert.equal(popup('width=10'), true);
  assert.equal(popup('noopener'), false);
  assert.equal(popup('location,toolbar,menubar,scrollbars,status'), false);
  const read = parseWindowFeatures(
    ' noopener \f\t , width = 320 ,height=480 left=-3,TOP=9x',
  );
  assert.equal(read.noopener, true);
  assert.equal(read.width, 320);
  assert.equal(read.height, 480);
  assert.equal(read.left, 0);
  assert.equal(read.top, 9);
  assert.equal(parseWindowFeatures('width=10').width, 100);
  assert.equal(parseWindowFeatures('noreferrer').noopener, true);
  assert.equal(parseWindowFeatures('noopener=0').noopener, false);
  assert.equal(parseWindowFeatures('noopener=yes').noopener, true);
  assert.equal(parseWindowFeatures('noopener=abc').noopener, false);
});

test('a size of 0 asks for no size, as an absent one does, where a small one is held at 100', () => {
  // WPT's open-features-non-integer-width and -height, which every browser
  // passes: a size of 0 is the window an absent one opens
  assert.equal(parseWindowFeatures('width=0,height=0').width, undefined);
  assert.equal(parseWindowFeatures('width=0,height=0').height, undefined);
  assert.equal(parseWindowFeatures('width=1').width, 100);
  assert.equal(parseWindowFeatures('height=-5').height, 100);
  assert.equal(parseWindowFeatures('width=/404').width, undefined);
});

test('a window a page opens takes the focus from it, and gives it back as it closes, to what it had focused', async () => {
  // a browser focuses the window `window.open()` makes: the opener's window
  // and its focused element hear `blur`, and `hasFocus()` is false there,
  // until the window goes and both hear `focus` again (WPT's
  // focus/hasfocus-same-site)
  const s = await scene(
    pressed(`setTimeout(() => {
      const input = document.createElement('input');
      document.body.append(input);
      input.focus();
      const heard = [];
      for (const [t, name] of [[window, 'window'], [input, 'input']]) {
        t.addEventListener('focus', () => heard.push(name + ':focus'));
        t.addEventListener('blur', () => heard.push(name + ':blur'));
      }
      console.log('before', document.activeElement === input, document.hasFocus());
      const w = window.open('${APP}one');
      addEventListener('message', () => {
        // and its own focus() takes nothing from the window that has it
        window.focus();
        console.log('opened', document.hasFocus(), heard.join(), document.activeElement === input);
        w.close();
        setTimeout(() => console.log('closed', document.hasFocus(), document.activeElement === input, heard.join()), 60);
      });
    }, 30);`),
    { [`${APP}one`]: page(`opener.postMessage('here', '*');`) },
  );
  await s.press();
  assert.equal(await s.until('before'), 'true true');
  // and the input keeps the focus of its document
  assert.equal(await s.until('opened'), 'false input:blur,window:blur true');
  assert.equal(
    await s.until('closed'),
    'true true input:blur,window:blur,window:focus,input:focus',
  );
});

test('a window that goes to a javascript: URL whose script comes to a string is the document it makes, and runs its scripts', async () => {
  const jsUrl = `javascript:'<script>var made = "jsdoc";<\\/script><script>opener.postMessage(made, "*")<\\/script>'`;
  const s = await scene(
    pressed(`
      const w = window.open('${APP}one');
      addEventListener('message', (e) => {
        if (e.data === 'ready') w.postMessage('go', '*');
        else console.log('heard', e.data);
      });
    `),
    {
      [`${APP}one`]: `<!doctype html><script>addEventListener("message", () => { location.assign(${JSON.stringify(jsUrl)}); }); opener.postMessage("ready", "*");</script>`,
    },
  );
  await s.press();
  assert.equal(await s.until('heard'), 'jsdoc');
});

test('what an opener listens for on a window it opened at a javascript: URL hears the load of the document its string makes', async () => {
  const s = await scene(
    pressed(`
      const w = window.open("javascript:fetchLater('https://other.test/later');''");
      w.onload = () => console.log('handler', w.document.readyState);
      w.addEventListener('load', () => console.log('heard', w.document.readyState));
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('heard'), 'complete');
  assert.ok(s.logs.includes('log: handler complete'), s.logs.join('\n'));
  assert.deepEqual(s.requests, ['GET https://other.test/later']);
});

test('a document a javascript: URL makes in a window runs none of the timers the document it took the place of left waiting', async () => {
  // WPT's cross-origin-opener-policy/javascript-url: the dispatcher's poll,
  // a loop of fetches and timers, went on in the document before it, and
  // took the messages meant for the new one
  const jsUrl = `javascript:'<script>const at = ticks; setTimeout(() => opener.postMessage("new:" + (ticks - at), "*"), 300)<\\/script>'`;
  const s = await scene(
    pressed(`
      const w = window.open('${APP}one');
      addEventListener('message', (e) => {
        if (e.data === 'ready') w.postMessage('go', '*');
        else console.log('heard', e.data);
      });
    `),
    {
      [`${APP}one`]:
        '<!doctype html><script>var ticks = 0;' +
        'const tick = () => { ticks++; setTimeout(tick, 20); }; tick();' +
        `addEventListener("message", () => { location.assign(${JSON.stringify(jsUrl)}); });` +
        'opener.postMessage("ready", "*");</script>',
    },
  );
  await s.press();
  assert.equal(await s.until('heard'), 'new:0');
});

test('a window a page opened autofocuses what asks, whatever of the application holds the focus beside it', async () => {
  const s = await scene(
    pressed(`
      addEventListener('message', (e) => console.log('focused', e.data));
      window.open('${APP}one');
    `),
    {
      [`${APP}one`]:
        '<!doctype html><div contenteditable autofocus>edit</div>' +
        '<script>setTimeout(() => opener.postMessage(document.activeElement.tagName, "*"), 200);</script>',
    },
  );
  await s.press();
  assert.equal(await s.until('focused'), 'DIV');
});

test('a link followed in a window just opened, before anything draws it, takes the window where it says, as its location would', async () => {
  // WPT's fetch/metadata/generated/element-a: a page opens a window, puts a
  // link in its first `about:blank` and clicks it at once, before a view is
  // mounted over the window, which is what would hand the link to the host
  const s = await scene(
    pressed(`
      const linked = window.open();
      const a = linked.document.createElement('a');
      a.href = '${APP}linked';
      linked.document.body.append(a);
      a.click();
      const located = window.open();
      located.location.href = '${APP}located';
      const quiet = window.open();
      const span = quiet.document.createElement('span');
      quiet.document.body.append(span);
      span.click();
      console.log('clicked');
    `),
    {
      [`${APP}linked`]: page(''),
      [`${APP}located`]: page(''),
    },
    // three windows on one press
    { popups: { unblocked: true } },
  );
  await s.press();
  await s.until('clicked');
  await s.when(
    () => s.requests.includes(`GET ${APP}linked`),
    'the link sent its window nowhere',
  );
  await s.when(
    () => s.requests.includes(`GET ${APP}located`),
    'the location sent its window nowhere',
  );
  assert.equal(s.popups.length, 3);
  // a press on what is no link sends its window nowhere
  assert.equal(s.popups[2].url, 'about:blank');
});

/** A page under `policy` that, on a press, opens two windows and clicks a
 *  link in each before anything draws them: `run`, and `${APP}linked`. */
const undrawnLinks = (policy: string, run: string): string =>
  `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"></head>` +
  `<body style="margin:0"><div style="height:100px">page</div><script nonce="n">` +
  `addEventListener('message', (e) => console.log('heard', e.data));` +
  `addEventListener('mousedown', () => {` +
  `  const held = window.open();` +
  `  held.document.addEventListener('securitypolicyviolation', (e) => console.log('refused', e.violatedDirective));` +
  `  const a = held.document.createElement('a');` +
  `  a.href = ${JSON.stringify(run)};` +
  `  held.document.body.append(a);` +
  `  a.click();` +
  `  const linked = window.open();` +
  `  const b = linked.document.createElement('a');` +
  `  b.href = '${APP}linked';` +
  `  linked.document.body.append(b);` +
  `  b.click();` +
  `  console.log('clicked');` +
  `});` +
  `</script></body></html>`;

test('a javascript: link clicked in a window just opened, before anything draws it, runs nothing a policy without unsafe-inline refuses, beside the link that goes', async () => {
  const run = "javascript:opener.postMessage('ran', '*')";
  const s = await scene(
    undrawnLinks(`script-src 'nonce-n'`, run),
    { [`${APP}linked`]: page('') },
    { popups: { unblocked: true } },
  );
  await s.press();
  await s.until('clicked');
  await s.when(
    () => s.requests.includes(`GET ${APP}linked`),
    'the link sent its window nowhere',
  );
  assert.equal(await s.until('refused'), 'script-src-elem');
  assert.ok(!s.logs.some((l) => l.includes('heard')), 'the URL ran');
  assert.ok(
    !s.requests.some((r) => r.includes('javascript:')),
    'the host was handed the javascript: URL to load',
  );
  assert.equal(s.popups[0].url, 'about:blank');
});

test('a javascript: link clicked in a window just opened, before anything draws it, runs nothing Trusted Types refuse, beside the link that goes', async () => {
  const run = "javascript:opener.postMessage('ran', '*')";
  const s = await scene(
    undrawnLinks(
      `script-src 'unsafe-inline'; require-trusted-types-for 'script'`,
      run,
    ),
    { [`${APP}linked`]: page('') },
    { popups: { unblocked: true } },
  );
  await s.press();
  await s.until('clicked');
  await s.when(
    () => s.requests.includes(`GET ${APP}linked`),
    'the link sent its window nowhere',
  );
  assert.equal(await s.until('refused'), 'require-trusted-types-for');
  assert.ok(!s.logs.some((l) => l.includes('heard')), 'the URL ran');
  assert.ok(
    !s.requests.some((r) => r.includes('javascript:')),
    'the host was handed the javascript: URL to load',
  );
});

test('a window just opened, before anything draws it, is sent by the host to no javascript: URL, no download and no other target, whatever its realm asks', async () => {
  // the realm hands the host a link to follow only where it is a navigation
  // of the window to another document; a page that talks each window's realm
  // round, here by its `RegExp` and its `hasAttribute`, still finds the host
  // follow nothing else
  const s = await scene(
    pressed(`
      const open = (href, attributes = {}) => {
        const w = window.open();
        const a = w.document.createElement('a');
        a.href = href;
        for (const [name, value] of Object.entries(attributes)) {
          a.setAttribute(name, value);
        }
        w.document.body.append(a);
        return { w, a };
      };
      const fooled = (w, proto, name, swap) => {
        const was = proto[name];
        proto[name] = function (...args) {
          return swap(args[0]) ?? was.apply(this, args);
        };
        return () => (proto[name] = was);
      };
      // a javascript: URL the realm takes for none
      const run = open("javascript:opener.postMessage('ran', '*')");
      let undo = fooled(run.w, run.w.RegExp.prototype, 'test', (text) =>
        String(text).startsWith('javascript:') ? false : undefined,
      );
      run.a.click();
      undo();
      // a download the realm takes for a link
      const saved = open('${APP}saved', { download: 'saved.html' });
      undo = fooled(saved.w, saved.w.Element.prototype, 'hasAttribute',
        (name) => (name === 'download' ? false : undefined),
      );
      saved.a.click();
      undo();
      // another target the realm takes for the window's own
      const elsewhere = open('${APP}elsewhere', { target: 'elsewhere' });
      undo = fooled(elsewhere.w, elsewhere.w.RegExp.prototype, 'test',
        (text) => (text === 'elsewhere' ? true : undefined),
      );
      elsewhere.a.click();
      undo();
      open('${APP}linked').a.click();
      console.log('clicked');
    `),
    {
      [`${APP}linked`]: page(''),
      [`${APP}saved`]: page(''),
      [`${APP}elsewhere`]: page(''),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  await s.until('clicked');
  await s.when(
    () => s.requests.includes(`GET ${APP}linked`),
    'the link sent its window nowhere',
  );
  assert.ok(
    !s.requests.some((r) => r.includes('javascript:')),
    'the host was handed the javascript: URL to load',
  );
  assert.ok(!s.logs.some((l) => l.includes('heard')), 'the URL ran');
  assert.ok(
    !s.requests.includes(`GET ${APP}saved`),
    "the host sent the download link's window to the file",
  );
  assert.ok(
    !s.requests.includes(`GET ${APP}elsewhere`),
    'the host sent the window holding the link where it sends another',
  );
});

test("a location.replace() of a frame of another origin, by the page or by a frame beside it, replaces the frame's entry, where its next document came by a push", async () => {
  // the realm that asks plans nothing in the frame's history, so the host
  // is told it is a replace (WPT's location-replace-cross-site)
  const s = await scene(
    page(`
      for (const src of ['https://third.test/b', 'https://other.test/s']) {
        const f = document.createElement('iframe');
        f.src = src;
        document.body.append(f);
      }
      let n = 0;
      addEventListener('message', (e) => {
        n += 1;
        console.log('heard' + n, e.data, history.length);
        if (e.data === 'b push') {
          frames[0].location.replace('https://third.test/c');
        } else if (e.data === 'c replace') {
          frames[1].postMessage('go', '*');
        }
      });
    `),
    {
      ['https://third.test/b']: page(
        `parent.postMessage('b ' + navigation.activation.navigationType, '*');`,
      ),
      ['https://third.test/c']: page(
        `parent.postMessage('c ' + navigation.activation.navigationType, '*');`,
      ),
      ['https://third.test/d']: page(
        `parent.postMessage('d ' + navigation.activation.navigationType, '*');`,
      ),
      ['https://other.test/s']: page(
        `addEventListener('message', () => parent.frames[0].location.replace('https://third.test/d'));`,
      ),
    },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('heard2'), 'c replace 1');
  assert.equal(await s.until('heard3'), 'd replace 1');
});

test('a frame steps back to what its srcdoc said then, in a window a page opened, and its messages are from the frame', async () => {
  // WPT's consecutive-srcdoc and srcdoc-history-entries: a step back loaded
  // what the attribute says now, a fragment of `about:srcdoc` went nowhere,
  // and `parent.opener.postMessage()` was from the window the frame is in,
  // whose method it is
  const s = await scene(
    pressed(`(async () => {
      const w = window.open('${APP}one');
      await new Promise((go) => (w.onload = go));
      const f = w.document.createElement('iframe');
      const heard = () => new Promise((go) => {
        onmessage = (e) => go(e.data + ' ' + (e.source === f.contentWindow));
      });
      const saying = (what) =>
        '<p>' + what + '</p><script>onload = () => parent.opener.postMessage("' + what + '", "*")</scr' + 'ipt>';
      const now = () => [f.contentWindow.location.href, w.history.length, f.contentDocument.querySelector('p').textContent].join(' ');
      f.src = '${APP}two';
      const loaded = new Promise((go) => (f.onload = go));
      w.document.body.append(f);
      await loaded;
      await new Promise((go) => setTimeout(go, 20));
      let next = heard();
      f.srcdoc = saying('first');
      console.log('a', await next, now());
      f.contentWindow.location.href = 'about:srcdoc#yo';
      console.log('b', now());
      next = heard();
      f.srcdoc = saying('second');
      console.log('c', await next, now());
      next = heard();
      w.history.back();
      console.log('d', await next, now());
    })()`),
    { [`${APP}one`]: page(''), [`${APP}two`]: '<!doctype html>two' },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('a '), 'first true about:srcdoc 2 first');
  assert.equal(await s.until('b '), 'about:srcdoc#yo 3 first');
  assert.equal(await s.until('c '), 'second true about:srcdoc 4 second');
  assert.equal(await s.until('d '), 'first true about:srcdoc#yo 4 first');
});

test('a window a page opened, and a frame that runs scripts of its own, is its own globalThis', async () => {
  // WPT's self-et-al.window
  const s = await scene(
    pressed(`(async () => {
      const w = window.open('${APP}one');
      await new Promise((go) => (w.onload = go));
      const f = document.createElement('iframe');
      f.src = '${APP}one';
      document.body.append(f);
      await new Promise((go) => (f.onload = go));
      const c = f.contentWindow;
      console.log('same', w.globalThis === w, w.self === w, c.globalThis === c, c.self === c);
    })()`),
    { [`${APP}one`]: page('window.x = 1') },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('same'), 'true true true true');
});

test('an image a page moves to a window it opened tells the page’s own listeners it came', async () => {
  // WPT's image-loading-lazy-move-document: the window's view loads it, and
  // the listener is on the opener's wrapper of it
  const s = await scene(
    page(`
      const far = document.createElement('div');
      far.style.height = '6000px';
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = '/a.png';
      document.body.append(far, img);
      const heard = (e) => console.log('image', e.type, img.ownerDocument !== document);
      img.addEventListener('load', heard);
      img.addEventListener('error', heard);
      const win = window.open('/pop');
      win.addEventListener('load', () => win.document.body.append(img));
    `),
    { [`${APP}pop`]: page('') },
    { popups: { unblocked: true } },
  );
  assert.equal(await s.until('image'), 'error true');
});

test('a listener a page set on its popup resolves the location it sets there against the page', async () => {
  // the entry settings object is the callback's realm's (Web IDL 3.11, HTML
  // 7.2.4), though the popup's runs it (WPT's coop-navigated-popup)
  const s = await scene(
    pressed(`
      const w = window.open('/deep/first');
      w.onload = () => { w.onload = null; w.location = 'second'; };
    `),
    {
      [`${APP}deep/first`]: page(`console.log('first');`),
      [`${APP}second`]: page(`console.log('second', location.pathname);`),
      [`${APP}deep/second`]: page(`console.log('second', location.pathname);`),
    },
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('second'), '/second');
});

test('no window of a group opens another while a document of any of them is being unloaded', async () => {
  // HTML 7.2.2.1, "window open steps", the termination nesting level (WPT's
  // no_window_open_when_term_nesting_level_nonzero)
  const s = await scene(
    pressed(`
      const w = window.open('');
      const f = w.document.createElement('iframe');
      w.document.body.append(f);
      const got = [];
      f.contentWindow.onbeforeunload = () =>
        got.push(window.open('') === null, w.open('') === null);
      f.contentWindow.location.href = 'about:blank';
      setTimeout(() => console.log('opened', got.join(' '), window.open('') !== null));
    `),
    {},
    { popups: { unblocked: true } },
  );
  await s.press();
  assert.equal(await s.until('opened'), 'true true true');
});

test("a page reaches a frame of its own origin inside another origin's frame, one with no script too", async () => {
  // HTML 7.2.3.3 (WPT's cross-origin-video)
  const s = await scene(
    page(`
      addEventListener('message', () => {
        const inner = frames[0].frames[0];
        let read;
        try { read = inner.document.body.textContent.trim(); }
        catch (e) { read = e.name; }
        console.log('inner', read);
      });
      const f = document.createElement('iframe');
      f.src = '${PROVIDER}outer';
      document.body.append(f);
    `),
    {
      [`${PROVIDER}outer`]: `<!doctype html><iframe src="${APP}plain"></iframe>
        <script>onload = () => parent.postMessage('up', '*');</script>`,
      [`${APP}plain`]: '<!doctype html><p>plain</p>',
    },
  );
  assert.equal(await s.until('inner'), 'plain');
});

test("a frame's kept location says nothing once the frame has gone to another origin, and a PDF's frame has no document to reach", async () => {
  // HTML 7.2.4, a location whose relevant document is null (WPT's
  // location-ancestor-origins-inactive-document), and 7.5.7 (WPT's
  // plugin-document.historical)
  const s = await scene(
    page(`
      const f = document.createElement('iframe');
      document.body.append(f);
      const loc = f.contentWindow.location;
      const before = loc.ancestorOrigins.length;
      f.onload = () => {
        const kept = [loc.href, loc.ancestorOrigins.length];
        f.onload = () => {
          let read;
          try { read = String(f.contentWindow.document); }
          catch (e) { read = e.name; }
          console.log('kept', before, kept.join(' '), read, f.contentDocument);
        };
        f.src = '${APP}a.pdf';
      };
      f.src = '${PROVIDER}away';
    `),
    {
      [`${PROVIDER}away`]: '<!doctype html><p>away</p>',
      [`${APP}a.pdf`]: {
        body: '%PDF-1.4',
        headers: [['Content-Type', 'application/pdf']],
      },
    },
  );
  assert.equal(await s.until('kept'), '1 about:blank 0 SecurityError null');
});

test("a frame whose script named its window is no name its attribute gave it, and a javascript: URL's string has no lone surrogate", async () => {
  // HTML 7.2.3.3 (WPT's window-named-properties) and 7.4.2.3.2 (WPT's
  // javascript-url-return-value-handling-dynamic)
  const s = await scene(
    page(`
      const f = document.createElement('iframe');
      f.name = 'given';
      f.srcdoc = '<script>window.name = "taken"<' + '/script>';
      f.onload = () => {
        const names = ['given' in window, window.given === undefined,
          window.taken === f.contentWindow];
        const g = document.createElement('iframe');
        g.onload = () => console.log('names', names.join(' '),
          g.contentDocument.body.textContent === '\\uFFFDA');
        g.src = 'javascript:String.fromCharCode(0xDE0D, 0x41)';
        document.body.append(g);
      };
      document.body.append(f);
    `),
    {},
  );
  assert.equal(await s.until('names'), 'false true true true');
});

test("a frame's button the page clicks opens a window against the frame's own document", async () => {
  // WPT's compile-event-handler-settings-objects: the handler is the frame's,
  // whichever window's code made the click
  const s = await scene(
    page(`
      addEventListener('mousedown', () => {
        document.querySelector('iframe').contentDocument
          .querySelector('button').click();
      });
      const f = document.createElement('iframe');
      f.src = '${APP}deep/in';
      f.onload = () => console.log('ready', '');
      document.body.append(f);
    `),
    {
      [`${APP}deep/in`]:
        '<!doctype html><button onclick="window.open(\'to\')">Go</button><script></script>',
      [`${APP}deep/to`]: '<!doctype html><p>to</p>',
    },
    { frames: true },
  );
  await s.until('ready');
  await s.press();
  await s.when(() => s.popups.length > 0, 'a window');
  assert.equal(s.popups[0].url, `${APP}deep/to`);
});

test('a press on the page activates the frames of its document Picture-in-Picture window', async () => {
  // WPT's document-picture-in-picture/propagate-user-activation-from-opener
  const s = await scene(
    page(`
      let pip, own;
      addEventListener('mousedown', async () => {
        if (pip) {
          console.log('active', [pip, own.contentWindow]
            .map((w) => w.navigator.userActivation.isActive).join(' '));
          return;
        }
        pip = await documentPictureInPicture.requestWindow();
        own = pip.document.createElement('iframe');
        pip.document.body.append(own);
        console.log('made', own.contentWindow.navigator.userActivation.isActive);
      });
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('made'), 'false');
  await s.press();
  assert.equal(await s.until('active'), 'true true');
});

test('a window is laid out for its opener the moment it is opened, and a Picture-in-Picture one is held under the screen', async () => {
  const s = await scene(
    page(`
      const look = (w) => {
        const b = w.document.body.appendChild(w.document.createElement('button'));
        b.textContent = 'press';
        const r = b.getBoundingClientRect();
        const hit = w.document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
        b.remove();
        return [r.width > 0, hit].join();
      };
      const turns = [
        () => {
          const w = window.open('', '', 'width=180,height=120');
          console.log('opened', w.innerWidth, w.innerHeight, look(w));
        },
        async () => {
          self.pip = await documentPictureInPicture.requestWindow();
          self.first = pip.innerWidth;
          console.log('first', first < innerWidth, look(pip));
        },
        () => {
          pip.resizeTo(innerWidth * 2, 50);
          console.log('most', pip.innerWidth < innerWidth, pip.innerWidth > first);
          self.most = pip.innerWidth;
        },
        async () => {
          pip = await documentPictureInPicture.requestWindow();
          console.log('kept', pip.innerWidth === most);
        },
        async () => {
          pip = await documentPictureInPicture.requestWindow({ preferInitialWindowPlacement: true });
          console.log('again', pip.innerWidth === first);
        },
      ];
      addEventListener('mousedown', () => turns.shift()());
    `),
    {},
  );
  await s.press();
  assert.equal(await s.until('opened'), '180 120 true,true');
  await s.press();
  assert.equal(await s.until('first'), 'true true,true');
  await s.press();
  assert.equal(await s.until('most'), 'true true');
  await s.press();
  assert.equal(await s.until('kept'), 'true');
  await s.press();
  assert.equal(await s.until('again'), 'true');
});

test('a blob a frame takes its window to is under the policies of that frame, whichever origin it is of', async () => {
  for (const from of [APP, PROVIDER]) {
    const s = await scene(
      pressed(`w = window.open('');
        addEventListener('message', (e) => console.log('blob', e.data));
        const f = w.document.createElement('iframe');
        f.sandbox = 'allow-scripts allow-same-origin allow-top-navigation';
        f.src = '${from}taker';
        w.document.body.appendChild(f);`),
      {
        [`${from}taker`]: `<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'self' 'unsafe-inline'">
          <script>
            parent.location = URL.createObjectURL(new Blob(['<script>' +
              'var ran = "allowed"; try { eval("1"); } catch (e) { ran = "refused"; }' +
              'opener.postMessage(ran, "*");</scr' + 'ipt>'], { type: 'text/html' }));
          </script>`,
      },
    );
    await s.press();
    assert.equal(await s.until('blob'), 'refused', from);
    await cleanup();
  }
});

test('a link aimed at a named window with a javascript: URL runs it there, where the policies of the document it is in let it', async () => {
  for (const [policy, want] of [
    ["script-src 'unsafe-inline'", 'ran about:blank'],
    ["script-src 'nonce-n'", 'refused script-src-elem'],
  ]) {
    const s = await scene(
      `<!doctype html><a target=other id=a href="javascript:opener.console.log('link ran ' + location.href)">a</a>
       <script nonce=n>
         addEventListener('securitypolicyviolation', (e) =>
           console.log('link refused ' + e.violatedDirective));
         addEventListener('mousedown', () => {
           window.open('about:blank', 'other');
           setTimeout(() => document.getElementById('a').click(), 0);
         });
       </script>`,
      {},
      { headers: [['content-security-policy', policy]] },
    );
    await s.press();
    assert.equal(await s.until('link'), want);
    await cleanup();
  }
});
