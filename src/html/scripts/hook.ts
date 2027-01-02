// The props that run a document's scripts, for `<Html>` — the half of the
// engine a document with scripts off still loads, so it holds nothing heavy.
//
// The engine itself — the `node:vm` context, the DOM facade, the workers —
// is `./runtime.ts`, reached through a dynamic `import()` the first time a
// document's scripts are turned on (`loadScriptRuntime`), so an application
// that never turns them on bundles none of it (`test/treeshake.test.ts`).
// That import takes a few milliseconds, and a document is parsed in the
// render that mounts it: what `<Html>` reports before the engine is here —
// the document, the scripts it met, the end of its parse, its `load` — is
// kept, and handed to the runner in that order once it is made — the script
// the parse waits at among them, so the parse waits for the engine too.
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { Image as NtkImage } from 'react-x11/ntk';
import type { PaintAnswer, PaintAsk } from '../painted.js';
import { FrameSurface } from '../native-canvas.js';
import type { Element } from 'domhandler';
import type { ParserCustom } from '../dom.js';

import type {
  Document,
  HtmlDomEvent,
  HtmlHandle,
  ScriptRequest,
} from '../index.js';
import type { MediaEventHandler } from '../media.js';
import type { MediaAction } from '../media-controls.js';
import type { ImageOutcome } from '../parsed.js';
import type { DomHost, FramePost } from './host.js';
import type {
  PageSwap,
  RunnerSeams,
  ScriptRunner,
  ViewLink,
} from './runner.js';
import type { ScriptsOptions } from './runner.js';
import type { Popup, PopupAsk } from './popups.js';
import { arriveAt } from './session.js';
import { madeByParser, tagOf } from '../dom.js';
import { fireDomEvent } from '../dom-events.js';
import { HtmlServiceWorkers } from '../service-workers.js';
import { readyFor } from '../encoding.js';
import { decodeText } from '../network.js';
import type { ResourceKind } from '../network.js';
import type { ResourceRequest, ResourceResult } from '../resources.js';
import type { CorsMode } from '../url.js';
import type { ResourceAsked } from './sw-registry.js';

declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

/** The engine, as `./runtime.ts` exports it. */
export type ScriptRuntime = typeof import('./runtime.js');

let runtime: ScriptRuntime | null = null;
let loading: Promise<ScriptRuntime> | null = null;

/** The engine, loaded once a process. */
export function loadScriptRuntime(): Promise<ScriptRuntime> {
  loading ??= import('./runtime.js').then((loaded) => (runtime = loaded));
  return loading;
}

/** The engine, where it has been loaded. */
export function loadedScriptRuntime(): ScriptRuntime | null {
  return runtime;
}

/**
 * Load the script engine ahead of the first document that runs scripts, and
 * answer whether this runtime can run them: Bun, and Node 20, or 24 and
 * later, started with `--experimental-vm-modules` — where a page's
 * `import()` is kept in its context (`SCRIPTS_CONTAINED`). Where it answers
 * false, `<Html scripts>` draws the document as a browser with JavaScript
 * off draws it. Awaiting it before the first render also spares a document
 * its first rendering with `scripting` on in a runtime that turns out to run
 * nothing.
 */
export async function preloadHtmlScripts(): Promise<boolean> {
  return (await loadScriptRuntime()).SCRIPTS_CONTAINED;
}

/** What `<Html>` reported before the engine was here (see the top). */
interface Early {
  document: Document | null;
  scripts: ScriptRequest[];
  /** The script the parse waits at (`onParserBlocked`). */
  blocked: Element | null;
  parsed: boolean;
  loaded: boolean;
  /** Whether the document owed CSS events before the engine was here. */
  css: boolean;
  /** What the document's images came to before the engine was here, which
   *  an `onload` in their markup is still to hear. */
  images: [Element, ImageOutcome][];
}

/** What `useScripts` hands back: `<Html>`'s props, and a few that are the
 *  page's own and not props. */
export interface ScriptProps {
  /** Whether a canvas's content is laid out for a script to draw
   *  (`HtmlScripts.htmlInCanvas`), in the frames of a page as in it. */
  canvasContent?: boolean;
  scripting: boolean;
  /** A document with flags to hand on and no runner of its own opens a window
   *  that keeps them, the engine loaded for it where nothing else has. Not a
   *  prop. */
  openApart: (ask: PopupAsk, flags: number) => void;
  onDocument?: (document: Document) => void;
  onScript?: (request: ScriptRequest) => void;
  onParsed?: () => void;
  onLoaded?: () => void;
  /** The parse waits at a script that blocks it, which the runner runs
   *  (`ScriptRunner.blocked`): an internal prop of `<Html>`'s, whose
   *  presence makes the parse yield to the page's scripts. */
  _onParserBlocked?: (script: Element) => void;
  /** Host work that tells the page several things in a row, run under one
   *  watchdog (`ScriptRunner.batched`): an internal prop of `<Html>`'s. */
  _batched?: (fn: () => void) => void;
  /** Whether the document's policies let a request be answered by what a
   *  preload fetched: an internal prop of `<Html>`'s. */
  _takesPreload?: (request: ResourceRequest) => boolean;
  /** What constructs the page's custom elements as the parse meets their
   *  start tags (`ScriptRunner.parserCustom`): an internal prop of
   *  `<Html>`'s. */
  _parserCustom?: ParserCustom;
  onDomEvent?: (event: HtmlDomEvent) => boolean | void;
  /** Whether a page listens for what a pointer's moves make. */
  movesHeard?: () => boolean;
  stylesheet?: string[];
  /** A frame of the page's sent somewhere by a link or a form whose target
   *  names it, where scripts run: absent where nothing loads a frame. */
  navigateFrame?: (
    frame: Element,
    url: string,
    post: FramePost | null,
    /** The link's referrer policy, or its document's (`navigateFrame`). */
    referrerPolicy?: string,
  ) => void;
  /** The pane the page is shown in scrolled, which the page hears as
   *  `scroll`. `<Html>`'s `onViewportScroll`. */
  scrolled?: () => void;
  /** The element painted, which may have moved the sizes the page's
   *  windows answer — its own viewport's, a frame's box. `<Html>`'s
   *  `onPaint`. */
  painted?: () => void;
  /** The screen turned (`<Html screenOrientation>`), which the page hears
   *  as `screen.orientation`'s `change`. */
  screenTurned?: () => void;
  /** `<Html>`'s `onElementScroll`: a scroll container's `scroll`. */
  onElementScroll?: (element: Element) => void;
  /** The document owes CSS events, which the page takes at its next
   *  rendering update. `<Html>`'s `onCssEventsOwed`. */
  cssEventsOwed?: () => void;
  /** Whether the page listens for CSS events, or has asked for its
   *  animations. `<Html>`'s `cssEventsHeard`. */
  cssEventsHeard?: () => boolean;
  /** A snap container owes a `scrollsnapchange` no scroll tells, which the
   *  page hears at its next rendering update. `<Html>`'s `onSnapsOwed`. */
  snapsOwed?: () => void;
  /** What an `<img>` came to, which the page hears at the element.
   *  `<Html>`'s `onImage`. */
  imageSettled?: (element: Element, outcome: ImageOutcome) => void;
  /** A `rel=modulepreload` link of the document's response. Not a prop. */
  headerLink?: (link: Element, document: Document) => void;
  /** What a player with no picture said, which the page's media element
   *  hears (`HtmlViewProps.onMediaEvent`). */
  mediaEvent?: MediaEventHandler;
  /** A press in a media element's bar: true where the engine does it. */
  mediaControl?: (element: Element, action: MediaAction) => boolean;
  stepField?: (element: Element, up: boolean) => boolean;
  /** `<Html>`'s `canvasImage`: what a page's script drew on a canvas. */
  canvasImage?: (element: Element) => unknown | null;
  /** `<Html>`'s `paint()` images (`DomHost.paintImage`). */
  paintImage?: (ask: PaintAsk) => PaintAnswer;
  /** Whether that picture lets nothing behind it show. */
  canvasOpaque?: (element: Element) => boolean;
  canvasLayer?: (element: Element) => { readonly surface: unknown } | null;
  /** What an `<object>` or an `<embed>` holds a document for its box to
   *  show (`DomHost.framed`). */
  framed?: (
    element: Element,
  ) => { readonly live: boolean; readonly root: Element | null } | null;
  /** The document's runner, where its scripts run: what a frame in it is
   *  run as a frame of (`FrameLink`). Not a prop. */
  runner?: () => ScriptRunner | null;
  /** The engine, once it is loaded. Not a prop. */
  runtime?: ScriptRuntime | null;
  /** What a subresource comes to where a service worker controls the
   *  document: undefined where the network is to answer. Not a prop. */
  workerResource?: (
    url: string,
    kind: ResourceKind,
    cors: CorsMode | null,
    asked?: ResourceAsked,
  ) => Promise<ResourceResult | null | undefined>;
  /** Whether a service worker controls the document, or may once its
   *  engine is up: where its subresources are its worker's to answer.
   *  Not a prop. */
  controlled?: () => boolean;
}

/**
 * What `<Html>` asks for, where a service worker may control the document: its
 * worker's answer, or, where that leaves it to the network, the host's. What a
 * page draws is the worker's to answer in a frame as in a window.
 */
export async function throughWorker(
  scripts: ScriptProps,
  request: ResourceRequest,
  host: ((request: ResourceRequest) => unknown) | undefined,
  /** The host whose policies hold the request, where the document has no
   *  realm of its own and has another's: a frame's `about:blank` or
   *  `srcdoc`, which has the policies of the document it is in. */
  policed?: DomHost | null,
): Promise<unknown> {
  // asked by the document as its address is now, which `history.pushState`
  // and `replaceState` move: a request's referrer is its client's URL
  // (Fetch 4.1, step 3; Referrer Policy 8.3), where the host was handed the
  // one the document was loaded at. A frame's request says its own already
  const now = scripts.runner?.()?.host.url;
  if (now && request.client === undefined && /^https?:/i.test(now)) {
    request = { ...request, client: now };
  }
  // held to the document's policies before it is asked for, and by where it
  // landed after (CSP 3, 4.1.2 and 4.1.3); a `<script>`'s are the runner's
  const doc = policed ?? scripts.runner?.()?.host;
  if (doc?.saysHints) {
    request = { ...request, clientHints: (to) => doc.clientHintsFor(to) };
  }
  const apart = doc?.partitionFor(request.element);
  if (apart) request = { ...request, ...apart };
  const destination = destinationOf(request);
  // what its embedder policies keep, or would keep, is reported (HTML 7.1.4)
  if (doc && (doc.embedderReporting || doc.isolationReporting)) {
    const { url, credentialless } = request;
    request = {
      ...request,
      onOpaque: (landed, policy) =>
        void doc.corpRefuses(
          { url: landed, policy, credentialed: !credentialless },
          destination ?? '',
          url,
        ),
    };
  }
  // what a speculative parse asks for is asked for nowhere a policy holds
  // the document, which the parse's own request is held to and told of
  if (request.speculative && speculationRefused(doc, request)) return null;
  if (doc && destination) {
    doc.cspScan(request.element);
    // sent securely where the document's policies upgrade its insecure
    // requests (Upgrade Insecure Requests, 4.1)
    const sent = doc.csp.upgrade(request.url);
    const csp = {
      url: sent,
      destination,
      nonce: request.element ? doc.nonceOf(request.element) : '',
      // what a script directive asks of a script's preload, as of a script
      ...(destination === 'script' && {
        integrity: request.element?.attribs.integrity ?? '',
        parserInserted: !!request.element && madeByParser(request.element),
      }),
    };
    // what a request is refused is told at the document, which the
    // violation is of, and not at the element that asked (CSP 3, 4.1.2,
    // "create a violation object for request": it has no element). A
    // report-only policy is asked of the URL before the upgrade, which
    // reports its violations first (Fetch 4.1, main fetch, step 4; WPT's
    // upgrade-insecure-requests-reporting)
    const upgrading = sent !== request.url;
    if (upgrading)
      doc.csp.request({ ...csp, url: request.url }, null, [], {}, 'report');
    if (!doc.csp.request(csp, null, [], {}, upgrading ? 'enforce' : null)) {
      return null;
    }
    // and a sheet to its integrity policies, which one with no metadata to
    // check, or that cannot be checked, violates (SRI 2)
    if (
      destination === 'style' &&
      request.kind === 'stylesheet' &&
      (doc.integrityPolicy || doc.integrityPolicyReportOnly) &&
      doc.integrityBlocked(
        sent,
        'style',
        // a sheet's request says nothing of CORS: its link's `crossorigin`
        // is its mode (HTML 4.6.7.4)
        request.cors || request.element?.attribs.crossorigin !== undefined
          ? 'cors'
          : 'no-cors',
        request.element?.attribs.integrity ?? '',
      )
    ) {
      return null;
    }
    // and at each hop a redirect makes, before it is asked for: under a
    // policy, or the insecure requests policy a frame or a worker inherited
    const asked =
      doc.csp.policies.length || doc.csp.upgrades
        ? {
            ...request,
            url: sent,
            nextHop: (to: string) => {
              const upgraded = doc.csp.upgrade(to);
              if (upgraded === to) {
                return doc.csp.request(csp, null, [to]) ? to : null;
              }
              // the hop as it was given to report-only policies, as the
              // first request is (WPT's img-src-redirect-upgrade-reporting)
              doc.csp.request(csp, null, [to], {}, 'report');
              return doc.csp.request(csp, null, [upgraded], {}, 'enforce')
                ? upgraded
                : null;
            },
          }
        : request;
    const result = (await answer(scripts, asked, host)) as {
      url?: string;
      redirects?: string[];
    } | null;
    if (result && typeof result === 'object') {
      const final = result.url ?? sent;
      const through = result.redirects?.length
        ? [...result.redirects.slice(1), final]
        : final === sent
          ? []
          : [final];
      if (through.length && !doc.csp.request(csp, null, through)) {
        return null;
      }
    }
    return result;
  }
  return answer(scripts, request, host);
}

/**
 * Whether a speculative parse's request is not to be made for a document
 * (`speculate.ts`): one whose realm is not up, whose policies are not known
 * yet, or one under a policy. What a policy refuses is told of, at the
 * request and at each hop of it, and the element the request stood in for
 * finds the answer in the store and makes none of its own, so the parse's
 * own request is the one held to the policy.
 */
export function speculationRefused(
  doc: DomHost | null | undefined,
  request: ResourceRequest,
): boolean {
  return (
    !doc ||
    doc.csp.policies.length > 0 ||
    !!doc.csp.upgrades ||
    // nor one that is to carry client hints a `<meta>` ahead asks for
    (doc.saysHints && request.speculative === 'hinted')
  );
}

/** The destination a resource is fetched as (Fetch 2.2.5), by its kind and
 *  its element: what a policy holds it to. A `<script>`'s is none here, as
 *  its runner holds it, and a preload's is, which no runner sees: one with
 *  no nonce was fetched under a `script-src` that names one. */
function destinationOf(request: ResourceRequest): string | null {
  switch (request.kind) {
    case 'image': {
      const tag = request.element?.name;
      return tag === 'object' || tag === 'embed' ? tag : 'image';
    }
    case 'stylesheet':
      return 'style';
    case 'font':
      return 'font';
    case 'video':
    case 'audio':
      return request.kind;
    case 'script':
      return request.element && tagOf(request.element) === 'link'
        ? 'script'
        : null;
    default:
      return null;
  }
}

async function answer(
  scripts: ScriptProps,
  request: ResourceRequest,
  host: ((request: ResourceRequest) => unknown) | undefined,
): Promise<unknown> {
  const { kind } = request;
  if (kind === 'image' || kind === 'stylesheet' || kind === 'font') {
    // the mode an image asks in is the store's, and a sheet's its element's
    const raw = request.element?.attribs?.crossorigin;
    const answered = await scripts.workerResource?.(
      request.url,
      kind,
      request.cors?.mode ??
        (raw === undefined
          ? null
          : raw.toLowerCase() === 'use-credentials'
            ? 'use-credentials'
            : 'anonymous'),
      {
        // a sheet's link's, and none of what the sheet itself names
        ...(kind === 'stylesheet' &&
          !request.referrer && {
            integrity: request.element?.attribs?.integrity,
          }),
        referrer: request.referrer,
        referrerPolicy: request.referrerPolicy,
        destination: request.destination,
        quirks: request.quirks,
        ...(request.nextHop && { allowed: request.nextHop }),
      },
    );
    if (answered !== undefined) return answered;
  }
  return host?.(request) ?? null;
}

/** No sheet adopted: one array, so that a page that adopts none renders
 *  nothing again (`runner.ts` has the same one). */
const NO_SHEETS: string[] = [];

/** Said once a process: this runtime keeps no page's `import()` in. */
let warned = false;

/**
 * The props that run a document's scripts, for `<Html>`: `scripting`, and
 * the seams. Off, nothing but `scripting: false` is handed back, and
 * `<Html>` runs nothing, as it never does. `navigateFrame` and `scrolled`
 * are the page's own, not props — what a link or a form whose target names
 * a frame calls (`navigableFor`), and what the pane calls as it scrolls.
 */
export function useScripts(
  enabled: boolean,
  handle: HtmlHandle,
  url: string,
  options: ScriptsOptions,
  link: ViewLink | null = null,
): ScriptProps {
  const runner = useRef<ScriptRunner | null>(null);
  // the sheets the page adopted, applied after the document's own
  const [adopted, setAdopted] = useState<string[]>(NO_SHEETS);
  const latest = useRef(options);
  latest.current = options;
  // what keeps the page's service workers: the host's, or, where it only said
  // yes, one of this `<Html>`'s own, which a frame's shares
  const ownWorkers = useRef<HtmlServiceWorkers | null>(null);
  const keeper = useCallback((): HtmlServiceWorkers | null => {
    const given = latest.current.serviceWorkers;
    if (!given) return null;
    if (given !== true) return given;
    const popup = latest.current.popup as Popup | null | undefined;
    return (ownWorkers.current ??=
      link?.parent.serviceKeeper ??
      popup?.serviceKeeper ??
      new HtmlServiceWorkers());
  }, []);
  /** Those waiting for the document to have a client: a request a controlled
   *  document makes before its realm is up. */
  const waitingForRunner = useRef<(() => void)[]>([]);
  const address = useRef(url);
  address.current = url;
  const [engine, setEngine] = useState<ScriptRuntime | null>(runtime);
  const early = useRef<Early>({
    document: null,
    scripts: [],
    blocked: null,
    parsed: false,
    loaded: false,
    css: false,
    images: [],
  });

  // the seams the host is made with read the latest options, so a render
  // that made new callbacks reaches a document already running
  const seams = useRef<RunnerSeams>({
    handle,
    adopt: (sheets) => setAdopted(sheets.length ? sheets : NO_SHEETS),
    get userAgent() {
      return latest.current.userAgent;
    },
    get globalPrivacyControl() {
      return latest.current.globalPrivacyControl;
    },
    get htmlInCanvas() {
      return latest.current.htmlInCanvas;
    },
    get autoplay() {
      return latest.current.autoplay;
    },
    get crossOriginIsolation() {
      return latest.current.crossOriginIsolation;
    },
    get measureMemory() {
      return latest.current.measureMemory;
    },
    get language() {
      return latest.current.language;
    },
    get syncNetwork() {
      return latest.current.syncNetwork;
    },
    get charset() {
      return latest.current.charset;
    },
    canPlayType: (type) => latest.current.canPlayType?.(type) ?? '',
    viewport: () => latest.current.viewport(),
    scrollTo: (x, y) => latest.current.scrollTo(x, y),
    navigate: (to, how, post, name, source) =>
      latest.current.navigate(to, how, post, name, source),
    prefetch: (request) => latest.current.prefetch?.(request),
    reload: (source) => latest.current.reload(source),
    go: (delta) => latest.current.go(delta),
    promptToUnload: () => latest.current.promptToUnload?.() ?? true,
    log: (level, text) => latest.current.log(level, text),
    title: (title) => latest.current.title(title),
    fetch: (request, signal) => latest.current.fetch(request, signal),
    get network() {
      return latest.current.network;
    },
    load: async (src, element, cors, type, asker, encoding) => {
      // by CORS where it is asked by CORS: a module, or a script whose
      // element says so
      // a JSON, a CSS or a text module is asked for as its type's
      // destination, which its worker reads (HTML's "fetch a single module
      // script": `json`, `style`, `text`)
      const answered = await workerResource(src, 'script', cors?.mode ?? null, {
        module: type,
        integrity: element?.attribs.integrity,
        referrer: asker?.referrer,
        referrerPolicy: asker?.referrerPolicy,
        destination: asker?.destination,
      });
      if (answered === undefined) {
        return latest.current.load(src, element, cors, type, asker, encoding);
      }
      if (answered?.kind !== 'script') return null;
      if ('text' in answered) {
        return {
          text: answered.text,
          url: answered.url,
          headers: answered.headers,
          type: answered.type,
        };
      }
      // a JSON or a text module is UTF-8, whatever the response names
      const charset = answered.charset ?? encoding;
      if (!type) await readyFor(charset);
      return {
        text: type
          ? new TextDecoder().decode(answered.bytes)
          : decodeText(answered.bytes, charset ?? null),
        url: answered.url,
        headers: answered.headers,
        type: answered.type,
      };
    },
    onTimeout: () => latest.current.onTimeout(),
    reserved: (event) => latest.current.reserved?.(event) ?? false,
    get timeout() {
      return latest.current.timeout;
    },
    get headers() {
      return latest.current.headers;
    },
    get redirects() {
      return latest.current.redirects;
    },
    get prefetched() {
      return latest.current.prefetched;
    },
    get navigationTiming() {
      return latest.current.navigationTiming;
    },
    get sentBy() {
      return latest.current.sentBy;
    },
    get bounceTracking() {
      return latest.current.bounceTracking;
    },
    get clientHints() {
      return latest.current.clientHints;
    },
    get workers() {
      return latest.current.workers;
    },
    get serviceWorkers() {
      return keeper();
    },
    get popups() {
      return latest.current.popups;
    },
    get popup() {
      return latest.current.popup;
    },
    close: (alone) => latest.current.close?.(alone),
    get windowName() {
      return latest.current.windowName;
    },
    get session() {
      return latest.current.session;
    },
    get webTransport() {
      return latest.current.webTransport;
    },
    get webSocket() {
      return latest.current.webSocket;
    },
    get protocolHandlers() {
      return latest.current.protocolHandlers;
    },
    get clipboard() {
      return latest.current.clipboard;
    },
    get notifications() {
      return latest.current.notifications;
    },
    get wakeLock() {
      return latest.current.wakeLock;
    },
    get devices() {
      return latest.current.devices;
    },
    get pictureInPicture() {
      return latest.current.pictureInPicture;
    },
    get permissions() {
      return latest.current.permissions;
    },
    get visibility() {
      return latest.current.visibility;
    },
    get webRTC() {
      return latest.current.webRTC;
    },
    get mediaDevices() {
      return latest.current.mediaDevices;
    },
    get webgl() {
      return latest.current.webgl;
    },
    get webgpu() {
      return latest.current.webgpu;
    },
    get webnn() {
      return latest.current.webnn;
    },
    get preludes() {
      return latest.current.preludes;
    },
    get cookies() {
      return latest.current.cookies;
    },
    get storage() {
      return latest.current.storage;
    },
    get drawsFrames() {
      return latest.current.drawsFrames;
    },
    get framesFollowed() {
      return latest.current.framesFollowed;
    },
    get undrawn() {
      return latest.current.undrawn;
    },
  });
  const linked = useRef(link);
  linked.current = link;
  // the runner of a frame's document is the frame's, which this view is
  // bound to and hands back (`FrameSeat`); a page's is this view's own
  const bound = useRef<ViewLink['parent'] | null>(null);
  // a render once there is a runner, for what is drawn from it: the frames
  const [, ran] = useReducer((n: number) => n + 1, 0);

  // a canvas's pixels as an image `<Html>` draws, one a change of them,
  // and the document told to draw it again as they change
  const pictures = useRef(
    new WeakMap<Element, { version: number; image: unknown }>(),
  );
  const frameSurfaces = useRef(new WeakMap<Element, FrameSurface>());
  const [surfaceFinalizer] = useState(
    () => new FinalizationRegistry<FrameSurface>((held) => held.destroy()),
  );
  const canvasImage = useCallback((element: Element) => {
    const native = runner.current?.host.nativeSurface(element);
    if (native) return native;
    const pixels = runner.current?.host.canvas(element);
    if (!pixels || !pixels.width || !pixels.height) return null;
    const kept = pictures.current.get(element);
    if (kept?.version === pixels.version) return kept.image;
    if (pixels.framed) {
      // a stage's frames: one surface, brought up to date by the box that
      // changed, where each was an image of the whole canvas
      let held = frameSurfaces.current.get(element);
      if (!held) {
        held = new FrameSurface();
        frameSurfaces.current.set(element, held);
        surfaceFinalizer.register(element, held);
      }
      const surface = held.update(
        pixels.data,
        pixels.width,
        pixels.height,
        pixels.pending,
      );
      if (surface) {
        pixels.pending = undefined;
        pictures.current.set(element, {
          version: pixels.version,
          image: surface,
        });
        return surface;
      }
    }
    const image = new NtkImage({
      width: pixels.width,
      height: pixels.height,
      data: pixels.data,
    });
    // an image is uploaded to the display the first time it is drawn, and
    // that copy is freed by `destroy()` alone: a canvas that changes at every
    // frame, as a WebGL stage does, made one of its whole size at each, and
    // none was ever let go. One drawn again after this uploads again.
    const previous = kept?.image;
    if (previous instanceof NtkImage)
      (previous as { destroy(): void }).destroy();
    pictures.current.set(element, { version: pixels.version, image });
    return image;
  }, []);
  const paintImage = useCallback(
    (ask: PaintAsk): PaintAnswer =>
      runner.current?.host.paintImage(ask) ?? {
        from: ask.from,
        image: undefined,
      },
    [],
  );
  const canvasOpaque = useCallback(
    (element: Element) => runner.current?.host.canvasOpaque(element) ?? false,
    [],
  );
  const canvasLayer = useCallback(
    (element: Element) =>
      runner.current?.host.canvasLayer(element) ??
      frameSurfaces.current.get(element)?.layer ??
      null,
    [],
  );
  const framed = useCallback(
    (element: Element) => runner.current?.host.framed(element) ?? null,
    [],
  );
  const unwatch = useRef<(() => void) | null>(null);

  /** The document's runner goes: with `swap`, the document shown in its
   *  place, which it hears of as it goes (`pageswap`). */
  const release = useCallback((swap: PageSwap | null = null) => {
    unwatch.current?.();
    unwatch.current = null;
    const was = runner.current;
    runner.current = null;
    if (!was) return;
    if (bound.current) {
      bound.current.releaseFrame(was.host.document, seams.current);
    } else was.dispose(swap);
    bound.current = null;
  }, []);

  /** The modules a response's `Link` header preloads, of a document whose
   *  realm is still to be made (`headerLink`). */
  const headerLinks = useRef<[Document, Element][]>([]);

  /** The runner of a document, made with the engine that is here. */
  const start = useCallback((loaded: ScriptRuntime, document: Document) => {
    const link = linked.current;
    // the next of the host's session, where it keeps one across the
    // documents it shows here — a page's tab — which tells the document
    // shown before it where it goes as it goes, in this `<Html>` or one
    // the host mounted in its place (`arriveAt`); a frame's session is
    // taken in `bindFrame` instead, so the seat is made with the arrival;
    // one shown with no session hears only where
    const session = link ? null : (latest.current.session ?? null);
    const arrival = session
      ? arriveAt(
          session,
          address.current,
          latest.current.redirects,
          // the document that sent the window here, kept for a step back:
          // a window's opener sent only its first document
          latest.current.sentBy ??
            (session.entries.length ? undefined : latest.current.popup?.source),
        )
      : null;
    release({});
    setAdopted(NO_SHEETS);
    if (link) {
      runner.current = link.parent.bindFrame(
        document,
        address.current,
        link.frame!,
        seams.current,
      );
      bound.current = runner.current && link.parent;
    } else {
      runner.current = new loaded.ScriptRunner(
        document,
        address.current,
        seams.current,
        null,
        arrival,
      );
    }
    unwatch.current =
      runner.current?.host.onCanvas((canvas, rect) => {
        // a stage's frame on a layer is drawn into it as it arrives, since
        // nothing repaints the window for it
        const held = frameSurfaces.current.get(canvas);
        const pixels = held?.layer ? runner.current?.host.canvas(canvas) : null;
        if (held && pixels?.framed && pixels.width && pixels.height) {
          const surface = held.update(
            pixels.data,
            pixels.width,
            pixels.height,
            pixels.pending,
          );
          if (surface) {
            pixels.pending = undefined;
            pictures.current.set(canvas, {
              version: pixels.version,
              image: surface,
            });
          }
        }
        seams.current.handle.canvasChanged(
          canvas,
          runner.current?.host.canvasAlpha(canvas),
          rect,
        );
      }) ?? null;
    ran();
    for (const go of waitingForRunner.current.splice(0)) go();
    for (const [of, link] of headerLinks.current.splice(0)) {
      if (of === document) runner.current?.host.preloadHeaderLink(link);
    }
  }, []);

  /** What a subresource comes to where a service worker controls the
   *  document: undefined where the network is to answer. */
  const workerResource = useCallback(
    async (
      url: string,
      kind: ResourceKind,
      cors: CorsMode | null,
      asked?: ResourceAsked,
    ): Promise<ResourceResult | null | undefined> => {
      const workers = keeper();
      if (!workers || !/^https?:/i.test(url)) return undefined;
      if (!runner.current) {
        if (!workers.controls(address.current)) return undefined;
        await new Promise<void>((go) => waitingForRunner.current.push(go));
      }
      const client = runner.current?.host.serviceClient;
      if (!client?.controlled) return undefined;
      return client.resource(url, kind, cors, asked);
    },
    [],
  );

  const controlled = useCallback((): boolean => {
    const workers = keeper();
    if (!workers) return false;
    const client = runner.current?.host.serviceClient;
    return client ? !!client.controlled : workers.controls(address.current);
  }, []);

  const onDocument = useCallback((document: Document) => {
    if (runner.current?.host.document === document) return;
    if (runtime?.SCRIPTS_CONTAINED) {
      start(runtime, document);
      return;
    }
    // kept until the engine is here, and a new document's parse starts
    // over what was kept of the last one's
    if (early.current.document !== document) {
      early.current = {
        document,
        scripts: [],
        blocked: null,
        parsed: false,
        loaded: false,
        css: false,
        images: [],
      };
    }
  }, []);
  const onScript = useCallback((request: ScriptRequest) => {
    if (runner.current) runner.current.add(request);
    else if (early.current.document) early.current.scripts.push(request);
  }, []);
  const onParserBlocked = useCallback((script: Element) => {
    if (runner.current) void runner.current.blocked(script);
    else if (early.current.document) early.current.blocked = script;
  }, []);
  const onParsed = useCallback(() => {
    if (runner.current) void runner.current.parsed();
    else early.current.parsed = true;
  }, []);
  const onLoaded = useCallback(() => {
    if (runner.current) runner.current.loaded();
    else early.current.loaded = true;
  }, []);
  const batched = useCallback((fn: () => void) => {
    if (runner.current) runner.current.batched(fn);
    else fn();
  }, []);
  const parserCustom = useMemo<ParserCustom>(
    () => ({
      defined: (name, is) =>
        runner.current?.parserCustom.defined(name, is) ?? false,
      construct: (name, attribs, parent) =>
        runner.current?.parserCustom.construct(name, attribs, parent) ?? null,
      inserted: (el) => runner.current?.parserCustom.inserted(el),
      take: (nodes) => runner.current?.parserCustom.take(nodes),
      leaving: (node) => runner.current?.parserCustom.leaving(node),
      left: (parent) => runner.current?.parserCustom.left(parent),
      fed: (script) => runner.current?.parserCustom.fed(script),
    }),
    [],
  );
  const onDomEvent = useCallback((event: HtmlDomEvent) => {
    const go = runner.current?.dispatch(event) ?? true;
    return go ? undefined : false;
  }, []);
  const movesHeard = useCallback(
    () => runner.current?.host.movesHeard ?? false,
    [],
  );
  const navigateFrame = useCallback(
    (
      frame: Element,
      to: string,
      post: FramePost | null,
      referrerPolicy?: string,
    ) =>
      runner.current?.host.navigateFrameFrom(frame, to, post, referrerPolicy),
    [],
  );
  const scrolled = useCallback(() => runner.current?.scrolled(), []);
  const painted = useCallback(() => runner.current?.painted(), []);
  const screenTurned = useCallback(
    () => runner.current?.host.screenTurned(),
    [],
  );
  const onElementScroll = useCallback(
    (element: Element) => runner.current?.elementScrolled(element),
    [],
  );
  const snapsOwed = useCallback(() => runner.current?.snapsOwed(), []);
  const cssEventsOwed = useCallback(() => {
    if (runner.current) runner.current.cssEventsOwed(null);
    else if (early.current.document) early.current.css = true;
  }, []);
  const cssEventsHeard = useCallback(
    () => runner.current?.host.cssEventsHeard ?? false,
    [],
  );
  const imageSettled = useCallback(
    (element: Element, outcome: ImageOutcome) => {
      // a page not running yet waits on no `decode()`
      if (outcome === 'none') runner.current?.host.imageNone(element);
      else if (runner.current) {
        void fireDomEvent(onDomEvent, outcome, element);
        runner.current.host.cameElsewhere(element, outcome);
      } else if (early.current.document) {
        early.current.images.push([element, outcome]);
      }
    },
    [],
  );
  // asked for as the document's source is read, before its realm is there
  const headerLink = useCallback((link: Element, document: Document) => {
    const host = runner.current?.host;
    if (host?.document === document) host.preloadHeaderLink(link);
    else headerLinks.current.push([document, link]);
  }, []);
  // what a sound's player says before the engine is here is nothing the
  // page could hear: it has played nothing yet
  const mediaEvent = useCallback<MediaEventHandler>(
    (element, src, kind, value) =>
      runner.current?.mediaEvent(element, src, kind, value),
    [],
  );
  const mediaControl = useCallback(
    (element: Element, action: MediaAction) =>
      runner.current?.mediaControl(element, action) ?? false,
    [],
  );
  const stepField = useCallback(
    (element: Element, up: boolean) =>
      runner.current?.stepField(element, up) ?? false,
    [],
  );
  const getRunner = useCallback(() => runner.current, []);

  // the engine, fetched the first time scripts are on; what the document
  // reported meanwhile handed to the runner in the order it came
  useEffect(() => {
    if (!enabled || engine) return undefined;
    let live = true;
    void loadScriptRuntime().then(
      (loaded) => {
        if (!live) return;
        setEngine(loaded);
        const kept = early.current;
        early.current = {
          document: null,
          scripts: [],
          blocked: null,
          parsed: false,
          loaded: false,
          css: false,
          images: [],
        };
        if (!loaded.SCRIPTS_CONTAINED || !kept.document) return;
        start(loaded, kept.document);
        for (const request of kept.scripts) runner.current?.add(request);
        if (kept.css) runner.current?.cssEventsOwed(null);
        const tellImages = (): void => {
          for (const [element, outcome] of kept.images) {
            imageSettled(element, outcome);
          }
        };
        // a parse waiting at a script runs it first: what its images came
        // to is a task after it, which a handler the script sets hears
        if (kept.blocked) {
          void Promise.resolve(runner.current?.blocked(kept.blocked)).then(
            tellImages,
          );
        } else tellImages();
        if (kept.parsed) void runner.current?.parsed();
        if (kept.loaded) runner.current?.loaded();
      },
      (error: unknown) => {
        latest.current.log(
          'error',
          `The script engine did not load: ${String((error as Error)?.message ?? error)}`,
        );
      },
    );
    return () => {
      live = false;
    };
  }, [enabled, engine]);

  // the view is in: what a script asked of the document before there was one
  // is asked of it now, whether or not a host ever paints it
  useEffect(() => runner.current?.host.imagesDrawn());

  // the document's scripts stop when the page goes, and a frame's view
  // hands its document's back
  useEffect(() => () => release(), []);

  // where a page's `import()` would reach the host, nothing of the page's
  // runs, and the page is one with scripts off (`SCRIPTS_CONTAINED`)
  const refused = enabled && !!engine && !engine.SCRIPTS_CONTAINED;
  useEffect(() => {
    if (!refused || warned) return;
    warned = true;
    const message =
      "<Html scripts>: this page's scripts are not run, since this runtime would let a page's import() reach the application. Node 20, or 24 or later, runs them with --experimental-vm-modules, and Bun runs them as it is.";
    latest.current.log('warn', message);
    (globalThis as { console?: { warn(text: string): void } }).console?.warn(
      message,
    );
  }, [refused]);

  const takesPreload = useCallback((request: ResourceRequest) => {
    const host = runner.current?.host;
    const destination = destinationOf(request);
    if (!host || !destination) return true;
    host.cspScan(request.element);
    const { url, element } = request;
    const nonce = element ? host.nonceOf(element) : '';
    return !host.csp.refuses({ url, destination, nonce });
  }, []);

  const openApart = useCallback((ask: PopupAsk, flags: number) => {
    void loadScriptRuntime().then((loaded) =>
      loaded.openWindowApart(ask, address.current, flags, seams.current),
    );
  }, []);

  if (!enabled || refused) return { scripting: false, openApart };
  return {
    scripting: true,
    openApart,
    onDocument,
    onScript,
    onParsed,
    onLoaded,
    _onParserBlocked: onParserBlocked,
    _batched: batched,
    _takesPreload: takesPreload,
    _parserCustom: parserCustom,
    onDomEvent,
    movesHeard,
    navigateFrame,
    scrolled,
    painted,
    screenTurned,
    onElementScroll,
    cssEventsOwed,
    cssEventsHeard,
    snapsOwed,
    imageSettled,
    headerLink,
    mediaEvent,
    mediaControl,
    stepField,
    canvasContent: latest.current.htmlInCanvas === true,
    canvasImage,
    paintImage,
    canvasOpaque,
    canvasLayer,
    framed,
    runner: getRunner,
    runtime: engine,
    workerResource,
    controlled,
    ...(adopted.length ? { stylesheet: adopted } : {}),
  };
}
