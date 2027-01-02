// A page's scripts, run: what `page.tsx` hands `<Html>` when the browser's
// switch is on — `scripting`, and the `onScript`, `onParsed`, `onLoaded` and
// `onDomEvent` that queue the document's scripts, run them, and dispatch
// what happens to the document to the page's listeners.
//
// One engine a document (`ScriptEngine`), over one host (`DomHost`), made
// when `<Html>` hands over a document it has not seen and dropped with it.
// A script that blocks the parser — a classic one, inline or with a `src`
// that is neither `async` nor `defer` — runs where the parser met it: the
// parse waits after its end tag (`blocked`, `onParserBlocked`), so that it
// sees the document as far as it goes and nothing after, and what it
// writes with `document.write` goes into the input stream after it. An
// `async` one runs as soon as its source is here (`_soon`), and the rest —
// deferred ones and modules — once the parse has ended, in document order,
// then `DOMContentLoaded`, then `load` once `<Html>` says everything the
// document asked for is in. A document parsed whole before its scripts
// ran, a frame's XML one, runs all of them in that pass, as if every one were
// `defer` (phase 1's order, docs/prd-html-scripts.md), `async` ones after
// one that blocks the parser among them. Each waits first for the style
// sheets a browser would have held it for (`scriptsUnblocked`): those
// before it, so that one after a head's `<link>` reads the document as the
// sheet styles it.
// A script a page puts in later runs when its source is here, as a browser
// runs one a script inserts; one `innerHTML` put in never runs, as in a
// browser. A module script runs in the same order, its imports fetched and
// linked first, and a `nomodule` script does not run. Every runtime the
// engine is made on has modules: the flag that makes Node keep a page's
// `import()` in its context is the one that makes `vm.SourceTextModule`
// (`SCRIPTS_CONTAINED`), and where it is not given, nothing runs.
import type {
  ConsoleProperty,
  ConsoleResult,
  ConsoleValue,
  DocumentFetches,
  RemoteAsk,
} from './scripted.js';
import type { Element } from 'domhandler';

import type {
  Document,
  HtmlDomEvent,
  HtmlHandle,
  ScriptRequest,
} from '../index.js';
import { LongFrames, type LongFrame } from './long-frames.js';
import { parseIntegrityPolicy } from './integrity-policy.js';
import {
  acceptSignature,
  integrityKeys,
  signedKeys,
} from '../sri-signatures.js';
import { makeHtmlHandle } from '../index.js';
import {
  blocksParser,
  isClassicScriptType,
  parserDocumentOf,
  scriptForOther,
  scriptTypeOf,
  scriptUrlOf,
  sourcePositionOf,
  unendedScript,
} from '../dom.js';
import type { ParserCustom } from '../dom.js';
import { holdAnimationClock, releaseAnimationClock } from '../node.js';
import { deviceMemoryOf } from '../devices.js';
import type { BounceTracking } from '../bounce-tracking.js';
import { encodingOf } from '../encoding.js';
import type { MediaEventKind } from '../media.js';
import type { MediaAction } from '../media-controls.js';
import type { ResourceAsker, ResourceCors } from '../resources.js';
import { ScriptEngine } from './engine.js';
import {
  DomHost,
  frameNumberOf,
  registerEntries,
  trustworthy,
  wholeBytes,
} from './host.js';
import {
  blobModuleAllowed,
  corsSetting,
  judgeScript,
  moduleTypeAllows,
} from './script-origin.js';
import type { LoadedScript, ModuleType, ValueModule } from './script-origin.js';
import type { CspRequest } from '../csp.js';
import { reportEndpointsOf } from './csp-host.js';
import type { PageCsp } from './csp-host.js';
import { SB_ORIGIN, sandboxOfPolicy } from './sandbox.js';
import {
  determineReferrer,
  referrerPolicyOf,
  referrerPolicyOfHeaders,
  type ReferrerPolicy,
} from '../referrer.js';
import { serverTimingOf } from '../resource-timing.js';
import type { ResourceClock } from '../resource-timing.js';
import {
  integrityMatches,
  unencodedDigestHolds,
  unencodedDigests,
} from './integrity.js';
import { readDataUrl } from '../network.js';
import { PageWorkers } from './workers.js';
import { registryOf } from './sw-registry.js';
import type { ServiceClient } from './sw-registry.js';
import type { HtmlServiceWorkers } from '../service-workers.js';
import type {
  FetchRequest,
  FetchResponse,
  FramePost,
  HostSeams,
  ModuleOptions,
  WorkerInit,
} from './host.js';
import type { Popup, PopupAsk } from './popups.js';
import {
  arriveAt,
  carriesActivation,
  entryAddress,
  forgetKept,
  fragmentAgain,
  frameSessionOf,
  liveSession,
  noteSrcdoc,
  seedSession,
} from './session.js';
import { openApart, slotFor, windowOps } from './popups.js';
import type { WindowSlot } from './popups.js';
import type { HtmlNavigationSource } from '../popups.js';
import {
  documentPolicyAsks,
  documentPolicyProfiles,
} from '../document-policy.js';
import {
  embedderPolicyOf,
  embedderReportingOf,
  openerPolicyOf,
  openerReportingOf,
  type DocumentHop,
  type EmbedderPolicy,
  type OpenerPolicy,
  type OpenerReporting,
} from './coop.js';
import {
  agentClusterOf,
  markIsolated,
  requestsOriginKeying,
} from './agent-cluster.js';
import type {
  HtmlSessionHistory,
  NotRestored,
  SessionArrival,
  SessionRecord,
} from './session.js';
import type {
  AbortSignalLike,
  ClearTimeout,
  SetTimeout,
  UrlClass,
} from './platform.js';

declare const setTimeout: SetTimeout;
declare const clearTimeout: ClearTimeout;
declare const queueMicrotask: (fn: () => void) => void;
declare const performance: { now(): number };
declare const URL: UrlClass;
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

/** A frame of the page's clock, which `scroll` is told at most once in. */
const FRAME_MS = 16;
/** What a long task is no shorter than (Long Tasks 1). */
const LONG_TASK_MS = 50;

/** How long a script's own code may run in a task — a script, a listener,
 *  a timer — before it is stopped: long enough for any page that is
 *  working, short enough that one that is not leaves the tab answering. The
 *  host's time in what it asks of the document is not counted, and the task
 *  is stopped outright at five times it (`ScriptEngine._bridge`). */
export const SCRIPT_TIMEOUT_MS = 2000;
/** How long the content has to hold still before what is under a pointer
 *  that did not move is asked, as `<Html>` holds a hover (`HOVER_REST_MS`). */
const UNDER_REST_MS = 100;

/** What the page around a document gives its scripts. */
declare const Buffer: { from(text: string, encoding: 'base64'): Uint8Array };

export interface ScriptsOptions extends Omit<
  HostSeams,
  'handle' | 'adopt' | 'serviceWorkers'
> {
  /** What keeps the page's service workers; `true` for one of its own. */
  serviceWorkers?: boolean | HtmlServiceWorkers | null;
  /** A script's source, by its URL — through the host's network — or null
   *  where there is none: a `<script src>`'s, with its element, or a
   *  module's an import names, with none, and `type` where it is imported
   *  as a JSON or a text module (`HtmlScripts.load`). */
  load(
    url: string,
    element: Element | null,
    cors?: ResourceCors,
    type?: ValueModule,
    asker?: ResourceAsker,
    /** The encoding of the document `element` is in, which a classic
     *  script its response names none for is decoded in
     *  (`HtmlScripts.load`). */
    encoding?: string,
    /** What the document it is in fetches with, where that is not the
     *  page's: a frame's (`DocumentFetches`). */
    by?: DocumentFetches,
  ): Promise<LoadedScript | null>;
  /** The headers of the response the document came in
   *  (`HtmlScripts.headers`). */
  headers?: [string, string][];
  /** The responses that redirected it here (`HtmlScripts.redirects`). */
  redirects?: DocumentHop[];
  /** It came from a prefetch (`HtmlScripts.prefetched`). */
  prefetched?: boolean;
  /** What its fetch was timed at (`HtmlScripts.navigationTiming`). */
  navigationTiming?: ResourceClock;
  /** The document that sent the window to it (`HtmlScripts.sentBy`). */
  sentBy?: HtmlNavigationSource;
  /** What watches where the window goes (`HtmlScripts.bounceTracking`). */
  bounceTracking?: BounceTracking;
  /** A script ran past the timeout and was stopped. */
  onTimeout(): void;
  /** How long a script's own code may run in a task before it is
   *  stopped. Default `SCRIPT_TIMEOUT_MS`. */
  timeout?: number;
  /** Whether the page may start dedicated workers, each a thread of its
   *  own. Default true. */
  workers?: boolean;
  /** Whether a key the page is told of is the host's own chord, which the
   *  page cannot keep from the host. */
  reserved?(event: HtmlDomEvent): boolean;
  /** A frame's view that draws nothing of it: the holder for a frame the
   *  page lays out no box for, whose seams its document is run with only
   *  where no view draws it (`FrameSeat`). */
  undrawn?: boolean;
  /** The host's session history across the documents it shows here
   *  (`HtmlScripts`' `session`): a page's tab, or a frame's own across
   *  the documents that frame shows. */
  session?: HtmlSessionHistory | null;
  /** Scripts run in the document's realm as it is made, before any of its
   *  own (`HtmlScripts.preludes`). */
  preludes?: readonly string[];
}

/** The document shown in a document's place, as it hears it go
 *  (`pageswap`): where it is and, where the host keeps a session, the
 *  entry it is at and how it got there. */
export interface PageSwap {
  url?: string;
  type?: string;
  key?: string;
  id?: string;
  navState?: string | null;
  /** The document shown in place of a frame's, which has no session: what
   *  the page around it says the frame shows now (`_dropFrames`). */
  frame?: boolean;
}

/** What a runner is made with: the options, the handle, and where the
 *  sheets the page adopts go. */
export type RunnerSeams = Omit<ScriptsOptions, 'serviceWorkers'> &
  Pick<HostSeams, 'handle' | 'adopt' | 'serviceWorkers'>;

interface Queued {
  request: ScriptRequest;
  source: Promise<string | null>;
  module: boolean;
  /** Whether what it throws is no business of the page's
   *  (`judgeScript`), known once its source is here. */
  muted: boolean;
  /** The document it was prepared in (HTML's "preparation-time
   *  document"), which it runs in only while it is still there. */
  prepared: Document;
  /** Its base URL, the document's as it was prepared (HTML 8.1.3.3):
   *  what an inline one's imports resolve against when it runs. */
  base: string;
  /** What its response's `Referrer-Policy` says, where it came by one: a
   *  module's imports are fetched under it. */
  policy?: string;
  /** Whether it was prepared as one that runs once the parse has ended (a
   *  module, or a script with a source and `defer`, neither `async`): what
   *  its attributes say as it is prepared, whatever they come to say. */
  deferred?: boolean;
  /** What preparing a script does, in its place among the parse's
   *  scripts, where that waits for those before it (`_preparedLater`): an
   *  import map's or a speculation rule set's, which run nothing, or an
   *  inline module's, whose graph is fetched. */
  prepare?: () => void;
  /** An inline script whose policies are asked as its turn comes, the
   *  scripts before it having run (`_preparesLater`). */
  checkInline?: boolean;
}

/** A script in the in-order list, and its source once it is here. */
interface InOrder {
  queued: Queued;
  code: string | null;
  ready: boolean;
}

/**
 * Where a frame's document runs, for the runner of a frame of a page's: the
 * runner of the document the frame is in, and the frame's element there.
 */
export interface FrameLink {
  parent: ScriptRunner;
  frame: Element;
}

/** What a view of a document it did not make binds to: a frame's page, or
 *  the window whose first document it draws (`Popup`). */
export interface ViewLink {
  parent: Pick<ScriptRunner, 'bindFrame' | 'releaseFrame' | 'serviceKeeper'>;
  frame: Element | null;
}

/**
 * A frame's document's runner, and the views that draw it. A frame keeps its
 * document running whether anything draws it or not — its view goes where
 * the page stops laying the frame out, a `display: none` for a while — so
 * the runner is the frame's, kept by the runner of the document the frame is
 * in, and a view only lends it what it draws with: the seams of the latest
 * view that draws the frame, else of any, else of the last, whose handle
 * answers nothing once its `<Html>` is gone, as a frame with no box has no
 * layout. It goes when the frame shows another document or leaves its own.
 */
interface FrameSeat {
  runner: ScriptRunner;
  views: RunnerSeams[];
  last: RunnerSeams;
  /** The sheets the document adopted, which a view that comes later is
   *  handed as it binds. */
  sheets: string[];
}

/** One document's scripts: its engine, its host, and where it has got to. */
/** The engine whose code is running, for the host (`registerEntries`): of
 *  the module and of no runner, whose constructor's scope an arrow there
 *  shares, and kept the last runner made, and its realm, for good. */
const incumbentEngine = (): object | null => ScriptEngine.incumbent;

/** `openApart` with what makes a runner, for a document that may have none:
 *  a top-level document's sandbox with no `allow-scripts` has no chunk of this
 *  to reach but through `loadScriptRuntime`. */
export function openWindowApart(
  ask: PopupAsk,
  url: string,
  flags: number,
  seams: RunnerSeams,
  runner: ScriptRunner | null = null,
): void {
  openApart(
    ask,
    { url, flags, seams, runner },
    (blank, address, windowSeams) =>
      new ScriptRunner(blank, address, windowSeams),
  );
}

/**
 * What a frame's document's seams take of the page's and what is the
 * frame's own: where its `location` goes and its history steps (in the
 * frame, through the page's host), what it fetches (as the frame's), its
 * session and its log. One function, for a view of the frame
 * (`FrameDocument`) and for the runner of a written document made before
 * any view (`takeWrittenFrame`): forwarded to the page's, a written
 * frame's `location` navigated the page.
 */
export function frameSeams(
  host: DomHost,
  frame: Element,
  url: string,
  outer: ScriptsOptions,
  session: HtmlSessionHistory,
  runner: () => ScriptRunner | null,
): Pick<
  ScriptsOptions,
  | 'navigate'
  | 'reload'
  | 'go'
  | 'popup'
  | 'close'
  | 'windowName'
  | 'fetch'
  | 'session'
  | 'title'
  | 'log'
  | 'drawsFrames'
  | 'framesFollowed'
> {
  return {
    // a frame's `location` goes on in the frame, and its `open` in a tab
    navigate: (to, how, post, name, source) => {
      if (how === 'tab') {
        outer.navigate(to, 'tab', post, name, source);
        return;
      }
      // a fragment the document went to in place, which its realm tells as
      // a page's tells its address bar, is at its address already, and loads
      // nothing: sent on, the frame loaded its document again, and a script
      // that set the hash as it loaded did so for good
      if (!post && to.includes('#') && runner()?.host.url === to) {
        return;
      }
      // the document it leaves loads no further, and tells no `load` (HTML
      // 7.4.2.2, "navigate"); it is referred from the document that sent it
      // on, the frame's own but where another's code set its `location`, as
      // that stands, under its policy
      runner()?.abortLoad();
      const own = runner()?.host.navigatedBy;
      host.navigateFrame(
        frame,
        to,
        post ?? null,
        // a followed link's own policy, over its document's
        source?.referrerPolicy ?? '',
        '',
        // whose policies a local document takes is the running code's to
        // say, which may be another window's that set this one's `location`
        own
          ? {
              url: own.referrerSourceUrl(),
              origin: own.origin,
              policy: own.documentReferrerPolicy(),
              host: own,
            }
          : null,
      );
    },
    reload: () => {
      session.reload();
      const { current } = session;
      host.navigateFrame(
        frame,
        current ? entryAddress(session, current) : url,
        null,
        '',
        'reload',
      );
    },
    // a step past this document's own entries loads the entry's document
    // into the frame; one among them the engine traverses itself
    go: (delta) => {
      const to = session.go(delta);
      // a step to another document's entry, which keeps what that entry was
      // made with: a blank's origin is not the stepping document's
      if (to) {
        const at = entryAddress(session, to);
        host.navigateFrame(frame, at, null, '', 'traverse');
      }
    },
    // nothing of the window it is in is a frame's
    popup: null,
    close: undefined,
    windowName: undefined,
    // what the frame asks for is the frame's, its `Origin` and `Referer`:
    // made as the page's, a CORS answer to the page's origin was held to
    // the frame's, and refused
    fetch: (request, signal) =>
      outer.fetch({ ...request, client: request.client ?? url }, signal),
    session,
    title: () => {},
    log: (level, text) => outer.log(level, `[frame ${url}] ${text}`),
    drawsFrames: true,
    // what this view mounts over its frames is `FramePage`, whatever the
    // page's host mounts over the page's
    framesFollowed: true,
  };
}

export class ScriptRunner {
  readonly host: DomHost;
  readonly engine: ScriptEngine;
  /** The number of this document's frame, which every realm of the page's
   *  with no nearer name for it calls it by (`frameNumberOf`); 0 for a
   *  top-level document. */
  get frameNumber(): number {
    return this._link ? frameNumberOf(this._link.frame) : 0;
  }
  private readonly _workers: PageWorkers | null;
  private _queue: Queued[] = [];
  private _parsed = false;
  private _loaded = false;
  private _ready: 'loading' | 'interactive' | 'complete' = 'loading';
  private _disposed = false;
  /** Told as this document goes, where something watches its window
   *  (`HtmlScripts.bounceTracking`). */
  private _leftWindow: (() => void) | null = null;
  /** A `scroll` owed the page, told once a frame however often the pane
   *  moved in it, as a browser runs the scroll steps once a frame. */
  private _scrollOwed: ReturnType<typeof setTimeout> | null = null;
  /** The realm is told that scrolls wait for its scroll steps
   *  (`elementScrolled`), a turn later, however many came in the turn. */
  private _scrollsWake: ReturnType<typeof setTimeout> | null = null;
  /** And that CSS events wait for its next rendering update
   *  (`cssEventsOwed`). */
  private _cssWake: ReturnType<typeof setTimeout> | null = null;
  /** The runners of the frames' documents in this one (`FrameSeat`). */
  private _seats = new Map<Document, FrameSeat>();
  /** The window this document is shown in, where it has one of a group
   *  (`./popups.ts`). */
  slot: WindowSlot | null = null;
  /** What this document asks of the windows around it (`./coop.ts`): a
   *  top-level document's, and nothing in a frame. */
  openerPolicy: OpenerPolicy = 'unsafe-none';
  /** What its opener policy reports of a group switch, and where: a
   *  top-level document's, which a popup it opens reports as (`./coop.ts`). */
  openerReporting: OpenerReporting | null = null;
  private _seatsWatched: (() => void) | null = null;
  private _viewListeners = new Set<() => void>();
  private _viewsTold = false;
  /** Stops the host's traversals among the document's own entries
   *  reaching it (`liveSession`). */
  private _unlive: (() => void) | null = null;
  /** Stop hearing whether the page's window is hidden. */
  private _unwatchVisibility: (() => void) | null = null;

  /**
   * A frame's document runs in a realm of its own, over the nodes the page's
   * realm shares with it (`DomShared`), and the two realms are linked: the
   * frame's window in the page is this realm's global, and this realm's
   * `parent` the page's (`ScriptEngine.link`).
   */
  constructor(
    document: Document,
    url: string,
    private readonly _options: RunnerSeams,
    private readonly _link: FrameLink | null = null,
    /** Where the document is in the host's session, where it keeps one:
     *  what its realm reads as it starts (`./session.ts`). */
    arrival: SessionArrival | null = null,
  ) {
    // the window a document of a group comes into, which is its tab's or
    // its popup's: a host's `session` is what a tab's documents share, and
    // a frame's its element (`windowKey`)
    const popup = _options.popup as Popup | null | undefined;
    const headers = _options.headers ?? [];
    const found = popup?.slot ?? slotFor(this.windowKey);
    // it may take the window out of its group, and this is where that is
    // decided, on the host: a frame's document never does (HTML, "obtain a
    // browsing context to use for a navigation response")
    const slot =
      found && !_link
        ? found.arrives(url, headers, _options.redirects ?? [], this.windowKey)
        : found;
    if (slot !== found && _options.session) forgetKept(_options.session);
    if (!_link) {
      this.openerPolicy =
        slot?.active?.value ?? openerPolicyOf(headers, trustworthy(url));
      this.openerReporting = /^https?:/i.test(url)
        ? openerReportingOf(
            headers,
            url,
            trustworthy(url),
            reportEndpointsOf(headers),
          )
        : (slot?.active?.reporting ?? null);
    }
    const coopReports = found?.takeReports() ?? [];
    this.host = new DomHost(
      document,
      _options,
      url,
      _link?.parent.host.shared ?? slot?.group.shared,
      _link?.parent.host.top,
    );
    this.host.arrival = arrival;
    this.host.ownFrame = _link?.frame ?? null;
    // what may scroll it to a text directive in its URL as it loads (URL
    // Fragment Text Directives, 3.5.4): what the document that planned the
    // navigation here handed it, or the one that sent its window here — a
    // window's opener, or the document a tab was opened from — or nothing,
    // the host's own navigation
    const sentBy = popup?.source ?? _options.sentBy;
    const tracking = _link ? undefined : _options.bounceTracking;
    if (tracking) {
      const window = slot ?? this.windowKey;
      this._leftWindow = tracking.navigated(
        window,
        url,
        (_options.redirects ?? []).map((hop) => hop.url),
        !!sentBy && arrival?.type !== 'traverse' && arrival?.type !== 'reload',
      );
      this.host.onActivated = () => tracking.activated(window);
    }
    // a document is referred by what sent the window here, under that
    // document's policy (HTML 7.4.2.2; Referrer Policy 3, 8.3): a tab a page
    // opened, or a page's own window sent on; one a step or a reload makes
    // again by what first did. A window's first document is its opener's
    // (`WindowSlot.adopt`), and a frame's its own
    const referring =
      arrival?.type === 'traverse' || arrival?.type === 'reload'
        ? arrival.sentBy
        : _options.sentBy;
    if (!_link && (!popup || popup.referred) && referring?.referrer) {
      this.host.referrer =
        determineReferrer(
          referring.referrer,
          url,
          referring.referrerPolicy ?? '',
        ) ?? '';
    }
    const sent =
      arrival?.textDirective ??
      (sentBy ? { user: sentBy.user, initiator: sentBy.origin } : null);
    this.host.textDirective = {
      user: sent?.user ?? true,
      initiator: sent?.initiator ?? null,
      alone: !slot?.opener,
      atTop: documentPolicyAsks(headers, 'force-load-at-top'),
    };
    const modified = headers.find(([k]) => k.toLowerCase() === 'last-modified');
    if (modified) this.host.lastModified = Date.parse(modified[1]);
    const refresh = headers.find(([k]) => k.toLowerCase() === 'refresh');
    if (refresh) this.host.refresh = refresh[1];
    this.host.serverTiming = serverTimingOf(headers);
    this.host.documentHeaders = headers;
    this.host.profiles = documentPolicyProfiles(headers);
    // the compression dictionaries its response names (HTML 4.6.4)
    this.host.headerDictionaries(headers, url);
    this.host.prefetched = _options.prefetched === true;
    this.host.navigationTiming = _options.navigationTiming ?? null;
    // the document's time origin, its navigation's start where its fetch
    // was timed: read by the realm as it is made
    const started = _options.navigationTiming?.start ?? 0;
    const now = performance.now();
    this.host.clockFrom = started > 0 && started <= now ? started : now;
    // what the session reads of the document as it is left: its entries'
    // URLs are none of the next document's where this says no path
    if (arrival) {
      arrival.referrerPolicy = () => this.host.documentReferrerPolicy();
    }
    this.host.onScrollsTold = this._scrollsTold;
    // once the document has loaded: before then the pane's own move tells
    // it, as it did, and a scroll there and back as the parse runs is told
    // a frame after the page's first rendering updates, inside what the
    // page does next (WPT's scrollend-event-fired-for-scrollIntoView)
    this.host.onViewportScrolled = () => {
      if (this._loaded) this.scrolled(true);
    };
    // a planned navigation holds `load` as a script on its way does
    // a classic script of a frame's document a script opened, asked for as
    // this document's (`DomHost._frameFetch`)
    this.host.frameScriptSource = (url, element) =>
      // a blob URL is read from the realm that made it, as a script of this
      // document is: no network has one
      url.startsWith('blob:')
        ? Promise.resolve(
            this._blobScriptAllowed(url, element)
              ? this._blobSource(url)
              : null,
          )
        : this._scriptFrom(url, element, false).then((judged) =>
            judged ? judged.text : null,
          );
    // and a script of this document a script reopened, as one of its own
    this.host.runOwnScript = (code, url, element) =>
      void this.engine.exec(code, url, this.host.idOf(element));
    // and its end, which a view tells of a document it parses: in a task,
    // as HTML's "the end" queues what it tells, since a `close` reaches it
    // from inside the page's op, and a frame's `onload` set after it heard
    // nothing
    this.host.reopenOwn = () => {
      this._parsed = false;
      this._loaded = false;
      this._ready = 'loading';
      this._aborted = false;
      this._queue = [];
    };
    this.host.ownWritten = () => {
      this.engine.call('__writing', [false]);
      setTimeout(() => {
        if (this._disposed) return;
        void this.parsed();
        this.loaded();
      }, 0);
    };
    this.host.unloadRealm = (doc) => this._seats.get(doc)?.runner.unloadNow();
    // a frame's document a script of this one writes a script into, given
    // a realm as the writing starts (`takeWrittenFrame`)
    this.host.takeWrittenFrame = (doc, frame) =>
      this.takeWrittenFrame(doc, frame)?.host ?? null;
    this.host.onLoadDelayed = (on, left) => {
      if (left) this.abortLoad();
      if (on) this._delaying += 1;
      else this._delayed();
    };
    // a window a page opened, whose focus is its own (`_autofocusFlush`)
    this.host.auxiliary = !!slot?.auxiliary;
    // before its realm is made, which asks what context it is as it starts
    const initiated = !ABOUT_BLANK.test(url)
      ? null
      : _link
        ? _link.parent.host.blankInitiatorOf(document)
        : arrival?.initiator;
    if (initiated) {
      // a window's `about:blank` a navigation made is of the document that
      // asked for it, which need not be what opened the window (HTML
      // 7.4.2.2, "navigate": the initiator origin snapshot), and so is one
      // a step back or a reload comes to again (its entry's document state);
      // and so is a frame's, which need not be of the document around it
      this.host.creator = initiated.creator;
      this.host.creatorBase = initiated.creatorBase;
      this.host.creatorOrigin = initiated.creatorOrigin;
      this.host.creatorDocument = initiated.creatorDocument as Document | null;
    } else if (popup && slot?.auxiliary && ABOUT_BLANK.test(url)) {
      this.host.creator = popup.creator;
      this.host.creatorBase = popup.creatorBase;
      this.host.creatorOrigin = popup.creatorOrigin;
      this.host.creatorDocument = popup.creatorDocument;
    } else if (_link?.frame && ABOUT_BLANK.test(url)) {
      // a frame's `about:blank` is of the document its frame is in (HTML
      // 7.1.1): written into, it takes a realm of its own, whose origin is
      // still that document's, and not the `null` its address says
      const parent = _link.parent.host;
      this.host.creator = parent.creator ?? parent.url;
      this.host.creatorOrigin = parent.opaqueOrigin;
    }
    // a window's flags are every document's it shows, and a host says what a
    // document's own response said of itself
    const sandbox = (slot?.sandbox ?? 0) | sandboxOfPolicy(headers);
    if (sandbox) this.host.shared.sandboxes.set(document, sandbox);
    // and its agent cluster, as it is made: what it is placed in is what the
    // next document of its origin in the group is placed in, whatever that
    // one asks (HTML 7.1.2.2)
    if (!_link && this.openerPolicy === 'same-origin-plus-coep') {
      markIsolated(this.host.shared);
    }
    this.host.agentCluster = agentClusterOf(
      this.host.shared,
      this.host.origin,
      this.host.opaqueOrigin,
      requestsOriginKeying(headers, trustworthy(url)),
    );
    // and the policy its requests' referrers are made under, which a
    // document with no response of its own has from the one around it
    // (HTML 7.4.2.3, a local scheme's policy container is its creator's)
    // a frame's document is told local by where its frame is, since a
    // `srcdoc` one is handed its parent's address, its base
    // (`DomHost.frames`), which says nothing of it
    const address =
      (_link?.frame && _link.parent.host.frameAddressOf(_link.frame)) || url;
    this.host.referrerPolicy =
      initiated && _link
        ? (initiated.referrerPolicy as ReferrerPolicy)
        : /^about:(blank|srcdoc)\b/.test(address) && _link
          ? _link.parent.host.documentReferrerPolicy()
          : referrerPolicyOfHeaders(headers);
    if (_link?.frame) {
      this.host.frameParent = _link.parent.host;
      this.host.holdViolations(true);
    }
    // the rule sets a top-level document's response names
    if (!_link) this.host.speculationRulesHeader(headers);
    // its Content Security Policies: its response's, or, for a document of
    // no response of its own, those of the one that made it (CSP 3, 4.2.1;
    // HTML's policy container)
    const local = /^(about:(blank|srcdoc)\b|blob:|data:)/i.test(address);
    // a frame's, sent there by another document or showing its blob, those of
    // that one (HTML 7.4.2.3, "determine navigation params policy container"),
    // as they stood when it was
    const container =
      local && _link
        ? (this.host.shared.policyContainers.get(document) ?? null)
        : null;
    if (container) {
      this.host.csp.inherit(container);
    } else if (initiated) {
      this.host.csp.inherit(initiated.csp as PageCsp<unknown>);
    } else if (local && _link) {
      this.host.csp.inherit(_link.parent.host.csp);
    } else if (/^blob:/i.test(url) && arrival?.initiator) {
      this.host.csp.inherit(arrival.initiator.csp as PageCsp<unknown>);
    } else if (local && popup?.creatorCsp && slot?.auxiliary) {
      this.host.csp.inherit(popup.creatorCsp);
    } else this.host.csp.addHeaders(headers);
    // and its embedder policy, the same way (HTML 7.1.4)
    if (container) {
      this.host.embedderPolicy = container.embedder;
    } else if (initiated && _link) {
      this.host.embedderPolicy = initiated.embedderPolicy as EmbedderPolicy;
    } else if (local && _link) {
      this.host.embedderPolicy = _link.parent.host.embedderPolicy;
    } else if (local && popup && slot?.auxiliary) {
      this.host.embedderPolicy = popup.creatorEmbedder;
    } else {
      this.host.embedderPolicy = embedderPolicyOf(headers, trustworthy(url));
      this.host.embedderReporting = embedderReportingOf(
        headers,
        trustworthy(url),
      );
    }
    // and a frame's document upgrades insecure requests where the one it is
    // in does (Upgrade Insecure Requests, 3.3)
    if (_link?.frame && _link.parent.host.csp.upgrades) {
      this.host.csp.upgradeInherited = true;
    }
    this.host.reportEndpoints = reportEndpointsOf(headers);
    // and what it holds to integrity metadata (SRI 2, "Integrity Policy"):
    // a header given more than once is one list of its members
    const joined = (name: string): string | null => {
      const values = headers
        .filter(([k]) => k.toLowerCase() === name)
        .map(([, v]) => v);
      return values.length ? values.join(', ') : null;
    };
    this.host.integrityPolicy = parseIntegrityPolicy(
      joined('integrity-policy'),
    );
    this.host.integrityPolicyReportOnly = parseIntegrityPolicy(
      joined('integrity-policy-report-only'),
    );
    // and what its coming reported of a group switch (`WindowSlot.arrives`)
    for (const report of coopReports) {
      this.host.sendReport(
        report.endpoint,
        report.body,
        'application/reports+json',
      );
    }
    // a document laid out before its realm came has its sheets scanned
    // again, now that its policies say what of them may style it
    const styled = [
      'style-src',
      'style-src-elem',
      'style-src-attr',
      'default-src',
      'base-uri',
    ];
    if (
      this.host.csp.policies.some((p) =>
        styled.some((d) => p.directives.has(d)),
      )
    ) {
      _options.handle.refresh?.();
    }
    // the host's to know, and never the facade's: it decides what a realm is
    // handed, and what is refused it
    // and of another origin-domain where one of the two set
    // `document.domain` and the other did not (`sameOriginDomainWith`)
    const foreign =
      !!_link &&
      (initiated
        ? !this.host.sameOriginDomainWith(_link.parent.host)
        : (this.host.origin === 'null'
            ? !ABOUT_BLANK.test(url) || !!(this.host.sandbox & SB_ORIGIN)
            : !ABOUT_BLANK.test(url) &&
              (originOf(url) === 'null' ||
                originOf(url) !== _link.parent.host.origin)) ||
          this.host.domain !== _link.parent.host.domain);
    this.host.foreignParent = foreign;
    this.engine = new ScriptEngine(this.host.bridge, {
      timeout: _options.timeout ?? SCRIPT_TIMEOUT_MS,
      onTimeout: _options.onTimeout,
      sharedMemory: () => this.host.memoryCluster(),
      log: _options.log,
      settled: () => this.host.settled(),
      rejected: (count) => this.host.rejected(count),
      evaluating: (on) => {
        this.host.ignoreWrites += on ? 1 : -1;
      },
      // what a module imports is another origin's only by its leave
      // an `import()` a classic script makes as it runs is made under its
      // element's referrer policy (HTML 8.1.5.1, its fetch options)
      // and one a module imports under its fetch options, the module as its
      // referrer (HTML's "fetch a single module script")
      load: (url, type, _dynamic, from) => {
        const held = from?.options as ModuleOptions | null | undefined;
        const element = held ? held.element : this._executing;
        return this._scriptFrom(url, null, true, type, element, null, {
          referrer: from?.url,
          policy: held?.policy ?? '',
          integrity: held?.integrity,
        }).then(
          (s) =>
            s && {
              text: s.text,
              url: s.url,
              options: {
                element,
                policy: s.policy || held?.policy || '',
              } satisfies ModuleOptions,
            },
        );
      },
      base: () => this.host.documentBaseUrl(),
      entered: holdAnimationClock,
      left: (from, took) => {
        releaseAnimationClock();
        this.host.taskEnded();
        if (took >= LONG_TASK_MS) this._longTask(from, took);
        if (this.host.longFrames) this.host.longFrames.task(from, took);
        else if (took >= LONG_TASK_MS) this._unwatchedFrame(from, took);
      },
      notesRuns: () => this.host.longFrames !== null,
      ran: (module, url, start, execution) =>
        this.host.longFrames?.note({
          type: module ? 'module-script' : 'classic-script',
          invoker: url,
          start,
          end: performance.now(),
          execution,
          url,
          fn: '',
        }),
      // kept frozen with too much waiting
      overflow: () => this._letGo(),
    });
    this.host.entries = this.engine;
    this.host.watchFrames = () => this.noteFrames(true);
    registerEntries(this.engine, this.host, incumbentEngine);
    this.host.letGo = (reason) => this._letGo(reason);
    // a kept document's timers wait what they had left once it is shown
    this.engine.onThaw = () => this.host.resumeTimers();
    this.host.scriptConnected = (request) => this.add(request);
    // whether its window is hidden, as it starts and as that changes: told
    // once the page's code is done, where it is running
    const visibility = _options.visibility;
    if (visibility) {
      const tell = (): void => {
        if (this._disposed) return;
        this.engine.call('__visibility', [visibility.hidden()]);
      };
      if (visibility.hidden()) tell();
      this._unwatchVisibility = visibility.watch(() => {
        if (this.engine.running) queueMicrotask(tell);
        else tell();
      });
    }
    if (arrival) {
      // told once the page's code is done, where it is running: the host
      // may ask from one of the seams the page's code reached
      this._unlive = liveSession(arrival, {
        traverse: (key) => {
          const go = () => {
            if (!this._disposed) this.engine.call('__traverseKey', [key]);
          };
          if (this.engine.running) queueMicrotask(go);
          else go();
        },
        // the next document of the session is shown, here or in another
        // `<Html>`: this one hears where it goes, and goes — or, where the
        // session keeps it to show again and it may be kept, is frozen
        swap: (swap, keep) => {
          if (keep && this.freeze(swap)) return true;
          this.dispose(swap);
          return false;
        },
        // a step of the host's own to another document: what the page's
        // controls hold goes with its entries. A step the page's code asked
        // for kept it as it asked (`keepFormState`)
        leaving: () => {
          if (!this._disposed && !this.engine.running) {
            this.engine.call('__keepFormState', []);
          }
        },
        activation: () => (this.host.activated ? this.host.origin : null),
        carry: (sent) => {
          if (carriesActivation({ ...sent, next: this.host.origin })) {
            this.host.carryActivation();
          }
        },
        reactivate: (view) => this.reactivate(view),
        notRestored: () => this._notRestored(),
        destroy: () => this.dispose(),
      });
    }
    // the page's workers, each in a thread of its own, their network the
    // page's — where the page may have them at all
    this._workers =
      _options.workers === false
        ? null
        : new PageWorkers({
            fetch: (request, signal, id) =>
              this._workerFetch(request, signal, id),
            caches: (origin, ask) =>
              Promise.resolve(this.host.askCaches(origin, ask)),
            databases: () => this.host.databases(),
            started: (id, init) => {
              if (init.sameSiteCookies) this._crossSiteWorkers.add(id);
              const by = this.host.initiatorUrl();
              if (by) this._workersBy.set(id, by);
              this._workerClient(id, init);
            },
            exited: (id) => {
              this._crossSiteWorkers.delete(id);
              this._workersBy.delete(id);
              const { workerBlobs } = this.host.shared;
              const of = this._workerNumber(id);
              for (const [url, made] of workerBlobs) {
                if (made.of === of) workerBlobs.delete(url);
              }
              this._workerNumbers.delete(id);
              this._workerClients.get(id)?.detach();
              this._workerClients.delete(id);
            },
            get webTransport() {
              return _options.webTransport;
            },
            get webSocket() {
              return _options.webSocket;
            },
            get webgl() {
              return _options.webgl;
            },
            get webnn() {
              return _options.webnn;
            },
            canvasText: () => _options.handle.canvasText?.() ?? null,
            // a blob URL this document made, which its workers read as their
            // own (`blobAt`); asked for their own origin alone
            blob: (id, url) =>
              this.host.blobHeldFrom(url, id) ? null : this._blobOf(url),
            // and one a worker made or revoked, which is this document's
            // storage key's (File API 8.3)
            blobMade: (id, url, type, base64) => {
              const { workerBlobs } = this.host.shared;
              if (workerBlobs.has(url)) return;
              const key = this.host.storageKey();
              const of = this._workerNumber(id);
              workerBlobs.set(url, { key, of, type, base64 });
            },
            blobRevoked: (url) => this.host.revokeBlob(url),
            // one thread for each of the page's shared workers, whichever of
            // its realms connects
            sharedWorkers: () => this.host.shared.sharedWorkers,
            get notifications() {
              return _options.notifications;
            },
            // a worker's pressure observers read the page's source
            get pressure() {
              return _options.devices?.pressure;
            },
            get deviceMemory() {
              return deviceMemoryOf(_options.devices);
            },
            get devices() {
              return _options.devices;
            },
            permissions: () => this.host.permissionStates(),
            log: (level, text) => this._options.log(level, text),
            get userAgent() {
              return _options.userAgent;
            },
            get globalPrivacyControl() {
              return _options.globalPrivacyControl;
            },
            get language() {
              return _options.language;
            },
            letGo: () => this._letGo(),
            message: (id, data) =>
              this.engine.call('__workerMessage', [id, data]),
            rtc: (id, message) => this.host.rtcFromWorker(id, message),
            usb: (tell) => this.host.usbPort(tell),
            error: (id, message, filename, line, column, failed) =>
              this.engine.call('__workerError', [
                id,
                message,
                filename,
                line,
                column,
                !!failed,
              ]),
          });
    this.host.workers = this._workers;
    this._windows = windowOps(
      this,
      (blank, address, seams) => new ScriptRunner(blank, address, seams),
    );
    this.host.windows = this._windows;
    // a worklet's modules, fetched as this document's (`worklet-host.ts`),
    // and one of a blob URL this realm made read from the realm as it is
    // asked for, since no network has the URL, and only where the blob's
    // type is a script's, as a module's response has to be
    this.host.workletFetch = (url, destination, credentials, from) => {
      if (url.startsWith('blob:')) {
        const text = this._blobSource(url);
        const type = this.engine.call('__blobType', [url]);
        return Promise.resolve(
          text !== null && blobModuleAllowed(String(type ?? ''), 'javascript')
            ? { text, url, policy: '' }
            : null,
        );
      }
      return this._scriptFrom(
        url,
        null,
        true,
        'javascript',
        null,
        { destination, credentials },
        from ?? null,
      );
    };
    slot?.adopt(this);
    // a window goes by the name it was opened under, and a frame's by its
    // element's, whichever document it shows
    const name = _link
      ? _link.parent.host.frameName(_link.frame)
      : !slot && _options.windowName;
    if (name) {
      this.engine.call('__windowNamed', [name]);
      this._windows.named(name);
    }
    this._attachService();
    if (_link) {
      _link.parent.engine.link(
        this.engine,
        this._frameId(),
        foreign,
        false,
        this.nestedFrame,
      );
      this.linkTop();
    }
    // the sticky activation of the document it is shown in place of, which
    // its first script reads (HTML 7.4.6.2)
    const used = _link ? null : arrival?.activation;
    if (used && carriesActivation({ ...used, next: this.host.origin })) {
      this.host.carryActivation();
    }
    if (this.host.activated) this.engine.call('__carriedActivation', [0]);
    // what the host runs in every document before its own scripts
    // (`HtmlScripts.preludes`): a top-level document's, not a frame's
    if (!_link) {
      for (const [i, code] of (_options.preludes ?? []).entries()) {
        this.engine.exec(code, `prelude:${i + 1}`, 0);
      }
    }
  }

  private readonly _windows: ReturnType<typeof windowOps>;

  /** What the documents of this one's window share, which its slot is found
   *  again by: a frame's element, the host's session, or what `<Html>` lent
   *  it, the same for every document one `<Html>` shows. */
  get windowKey(): object {
    return this._link?.frame ?? this._options.session ?? this._options;
  }

  /** What this document was made with. */
  get seams(): RunnerSeams {
    return this._options;
  }

  /** The document at the top of this one's frames, which is itself for a
   *  top-level document. */
  get topmost(): ScriptRunner {
    let top: ScriptRunner = this;
    while (top._link) top = top._link.parent;
    return top;
  }

  /**
   * Tell this document's realm what its `top` is, where its parent is of
   * another origin and is not the top: a window of another origin's says
   * nothing of what is above it (HTML 7.2.3), so the facade's parent cannot,
   * and the top is the host's to say. Of this realm's origin-domain, its
   * global; of another's, a window that posts to it (`TOP_REALM`).
   */
  linkTop(): void {
    const link = this._link;
    if (!link || !this.host.foreignParent) return;
    const top = this.topmost;
    if (top === link.parent) return;
    this.engine.linkTop(
      top.engine,
      this.host.sameOriginDomainWith(top.host),
      this.frameNumber,
      link.parent.parentRealm?.runner === top,
    );
  }

  /** Whether this document's frame is in a frame's document of its parent
   *  realm, one with no realm of its own, rather than in that realm's own
   *  document: that document's window is this one's parent. */
  get nestedFrame(): boolean {
    const link = this._link;
    return !!link && link.parent.host.inFrameDocument(link.frame);
  }

  /** The frame's element, where this document is a frame's. */
  get frame(): Element | null {
    return this._link?.frame ?? null;
  }

  /** The realm this document's frame is in, and its frame's id there. */
  get parentRealm(): { runner: ScriptRunner; from: number } | null {
    return this._link
      ? { runner: this._link.parent, from: this._frameId() }
      : null;
  }

  /** The realms of this document's frames that run in realms of their own. */
  frameRealms(): ScriptRunner[] {
    const out: ScriptRunner[] = [];
    for (const seat of this._seats.values()) {
      if (seat.runner) out.push(seat.runner);
    }
    return out;
  }

  /** The realm that runs a frame's document, whichever view of it is up. */
  realmOf(document: Document): ScriptRunner | null {
    return this._seats.get(document)?.runner ?? null;
  }

  /** The realm of a frame of this document, by its id here. */
  frameRealm(id: number): ScriptRunner | null {
    const document = this.host.frameDocumentAt(id);
    return (document && this._seats.get(document)?.runner) ?? null;
  }

  /**
   * A link or a form asks for a target no frame has: a window of the group
   * that goes by it, or a new one with this one its opener. False where it is
   * none of the group's: a tab, the host's to open.
   */
  followTarget(
    url: string,
    target: string,
    noopener: boolean,
    noreferrer: boolean,
    post: FramePost | null,
  ): boolean {
    if (this._disposed) return false;
    return this._windows.follow(url, target, noopener, noreferrer, post);
  }

  /** A document with flags to hand on and no runner of its own opens a window
   *  that keeps them (`openApart`): a frame of this one, which `flags` and
   *  `url` are of, a sandbox with no `allow-scripts`. */
  openFor(url: string, flags: number, ask: PopupAsk): void {
    openWindowApart(ask, url, flags, this._options, this);
  }

  /** A page closed the window it is in, which is the host's: one created by
   *  a script, or with nothing to go back to, may be (HTML 7.2.2.3). Answers
   *  whether it is closing. */
  closeTab(): boolean {
    if (this._link) return false;
    const alone = (this._options.session?.entries.length ?? 1) <= 1;
    return this._options.close?.(alone) === true;
  }

  /** What keeps this page's service workers, where it has any. */
  get serviceKeeper(): HtmlServiceWorkers | null {
    return this._options.serviceWorkers ?? null;
  }

  /** What a service worker tells this document, told a task later and in
   *  order: it may be told from inside one of the page's ops. */
  private _told: string[] = [];

  /**
   * This document as a service worker's client (Service Workers 1, 2.2): a
   * secure context's alone, and a local document's where its parent is one.
   */
  private _attachService(): void {
    const keeper = this.serviceKeeper;
    if (!keeper || !this.host.secure || this.host.sandbox & SB_ORIGIN) return;
    const popup = this._options.popup as Popup | null | undefined;
    // a window's `about:blank` is its opener's client, as a frame's is its
    // parent's: the document of no address that the opener made
    const parent =
      this._link?.parent.host.serviceClient ?? popup?.creatorClient ?? null;
    if (!/^https?:/i.test(this.host.url) && !parent) return;
    const options = this._options;
    // its creation URL, which a fragment, `pushState` and `replaceState` move
    // the document's address from and leave it at (Service Workers 1, 4.2.2)
    const created = this.host.url;
    this.host.serviceClient = registryOf(keeper).attach(
      {
        url: () => created,
        origin: () => this.host.origin,
        storageKey: () => this.host.storageKey(),
        type: 'window',
        frameType: () =>
          this._link
            ? 'nested'
            : this.slot?.auxiliary
              ? 'auxiliary'
              : 'top-level',
        // a window has the focus here, and a frame where the page gave it
        focused: () =>
          this._link
            ? this._link.parent.host.focusedFrame === this._link.frame
            : !this.engine.frozen && !this._disposed,
        visibility: () => (this.engine.frozen ? 'hidden' : 'visible'),
        frozen: () => this.engine.frozen,
        evict: () => this._letGo(),
        tell: (text) => {
          this._told.push(text);
          if (this._told.length === 1) this._tellNext();
        },
        fetch: (request, signal) => options.fetch(request, signal),
        navigate: (url, how) => options.navigate(url, how),
        workerSeams: () => ({
          webTransport: options.webTransport,
          webSocket: options.webSocket,
          webgl: options.webgl,
          webnn: options.webnn,
          canvasText: () => options.handle.canvasText?.() ?? null,
          notifications: options.notifications,
          deviceMemory: deviceMemoryOf(options.devices),
          permissions: () => this.host.permissionStates(),
          log: (level, text) => options.log(level, text),
          userAgent: options.userAgent,
          language: options.language,
          globalPrivacyControl: options.globalPrivacyControl,
          keySecrets: this.host.keySecretsOf(),
          mayIsolate: options.crossOriginIsolation === 'concrete',
        }),
        caches: (origin, ask) => this.host.askCaches(origin, ask),
        databases: () => this.host.keptDatabases(),
        blob: (url) => this._blobOf(url),
        workerAllowed: (url) => {
          this.host.cspScan();
          return this.host.csp.request({ url, destination: 'serviceworker' });
        },
        mayConnect: (url) => this.host.mayConnect(url),
        corpRefuses: (corp, destination, asked) =>
          this.host.corpRefuses(corp, destination, asked),
      },
      parent,
    );
  }

  /** A blob URL this document's realm made, its type and its bytes, for a
   *  worker of its origin that reads it (`ownerBlob`); null for none, one
   *  revoked, or while the document is in the back-forward cache. */
  private _blobOf(url: string): { type: string; base64: string } | null {
    if (this._disposed || this.engine.frozen) return null;
    const base64 = this.engine.call('__blobBytes', [url]);
    if (typeof base64 !== 'string') {
      // data alone: it goes to the worker's thread
      const other = this.host.blobOfAnother(url);
      return other && { type: other.type, base64: other.base64 };
    }
    const type = this.engine.call('__blobType', [url]);
    return { type: typeof type === 'string' ? type : '', base64 };
  }

  /** A worker of this document's, told from every other document's. */
  private _workerNumber(id: number): object {
    let of = this._workerNumbers.get(id);
    if (!of) this._workerNumbers.set(id, (of = {}));
    return of;
  }
  private _workerNumbers = new Map<number, object>();

  /** The classic script running now, whose `import()`s are its own. */
  private _executing: Element | null = null;

  /** This document's workers, as a service worker's clients. */
  private _workerClients = new Map<number, ServiceClient>();

  /** A worker of this document is a client of a service worker too: one its
   *  `clients` lists, whose requests it hears. It has no `navigator` to tell
   *  anything of it, and hears nothing. */
  private _workerClient(id: number, init: WorkerInit): void {
    const page = this.host.serviceClient;
    if (!page || init.service) return;
    const seams = page.seams;
    this._workerClients.set(
      id,
      registryOf(this.serviceKeeper!).attach(
        {
          ...seams,
          url: () => init.url,
          type: init.shared ? 'sharedworker' : 'worker',
          frameType: () => 'none',
          tell() {},
        },
        page,
      ),
    );
  }

  /** A task for each thing told, as a browser queues them: a page's
   *  reaction to one runs before the next, and sets up what hears it. */
  private _tellNext(): void {
    setTimeout(() => {
      const said = this._told[0];
      if (said !== undefined && !this._disposed) {
        this.engine.call('__sw', [said]);
      }
      this._told.shift();
      if (this._told.length) this._tellNext();
    }, 0);
  }

  /** The shared workers whose requests have `SameSite=None` cookies alone
   *  (`WorkerInit.sameSiteCookies`), by number. */
  private readonly _crossSiteWorkers = new Set<number>();
  /** The script that made each worker, by its URL (`initiatorUrl`). */
  private readonly _workersBy = new Map<number, string>();

  /** What a worker of this document asks for: its controller's first, as the
   *  document's own requests are. */
  private async _workerFetch(
    request: FetchRequest,
    signal: AbortSignalLike,
    id: number | undefined,
  ): Promise<FetchResponse> {
    // a worker's script and the modules its graph imports are fetched under
    // the document that started it (HTML 8.1.5.1, "fetch a module worker
    // script graph": its outside settings), so its policies hold them to
    // `worker-src`, and tell what they refuse here
    const { importer, ...rest } = request;
    request = rest;
    const destination = request.destination ?? '';
    const asked = request.url;
    if (destination === 'worker' || destination === 'sharedworker') {
      this.host.cspScan();
      // sent securely where the document's policies upgrade its insecure
      // requests (Upgrade Insecure Requests, 4.1)
      request = { ...request, url: this.host.csp.upgrade(request.url) };
      if (!this.host.csp.request({ url: request.url, destination })) {
        throw new TypeError('Failed to fetch');
      }
    }
    // no network has a `data:` URL, which a worker's module may import
    if (/^data:/i.test(request.url)) {
      const read = readDataUrl(request.url);
      if (!read) throw new TypeError('Failed to fetch');
      return {
        url: request.url,
        status: 200,
        statusText: 'OK',
        redirected: false,
        headers: [['content-type', read.type]],
        body: new TextDecoder().decode(read.bytes),
      };
    }
    if (id !== undefined && this._crossSiteWorkers.has(id)) {
      request = { ...request, sameSiteCookies: 'none' };
    }
    const its = id === undefined ? undefined : this._workerClients.get(id);
    const client = its ?? this.host.serviceClient;
    if (client?.controlled && /^https?:/i.test(request.url)) {
      // what the request is to Fetch goes with it: a worker's own script
      // is a `worker`'s or a `sharedworker`'s, and same-origin, and an
      // `importScripts` a `script`'s (HTML 10.2.5.1)
      const own =
        (destination === 'worker' || destination === 'sharedworker') &&
        (request.mode === 'same-origin' || asked === its?.url);
      const held = request;
      const went = await client.follow(
        {
          ...request,
          mode:
            request.mode === undefined || request.mode === 'websocket'
              ? 'cors'
              : request.mode,
          destination: request.destination ?? '',
          referrer: request.referrer ?? '',
        },
        signal,
        own,
        // each address a redirect names, held to what the first was
        (url) => {
          if (!own) return url;
          const upgraded = this.host.csp.upgrade(url);
          return this.host.csp.request({ url: held.url, destination }, null, [
            upgraded,
          ])
            ? upgraded
            : null;
        },
      );
      const answered = went.response;
      // the network has the request where a worker's redirect left it
      if (!answered && went.urls.length) {
        const { nextHop } = request;
        request = { ...went.request, ...(nextHop && { nextHop }) };
      }
      // another origin's response is no script a worker may run as its own:
      // the request is same-origin (Fetch 4.3, "HTTP fetch", step 5.5)
      if (
        answered &&
        own &&
        (answered.type === 'cors' ||
          answered.type === 'opaque' ||
          answered.type === 'opaqueredirect')
      ) {
        void answered.chunks?.[Symbol.asyncIterator]().return?.();
        throw new TypeError('Failed to fetch');
      }
      if (answered) {
        // whole, with its text: what a worker's script is read from
        const bytes = await wholeBytes(answered);
        return {
          ...answered,
          url: answered.url || went.request.url,
          chunks: undefined,
          bytes,
          body: new TextDecoder().decode(bytes),
        };
      }
    }
    const worker = destination === 'worker' || destination === 'sharedworker';
    const start = performance.now();
    const response = await this._options.fetch(
      worker && this.host.csp.policies.length
        ? {
            ...request,
            // each request a redirect makes, before it is sent, and to what
            // the request itself is held to
            nextHop: (url) => {
              const upgraded = this.host.csp.upgrade(url);
              return this.host.csp.request(
                { url: request.url, destination },
                null,
                [upgraded],
              )
                ? request.nextHop
                  ? request.nextHop(upgraded)
                  : upgraded
                : null;
            },
          }
        : request,
      signal,
    );
    // and where it landed (CSP 3, 4.1.3), where the network could not ask
    if (
      worker &&
      response.url &&
      response.url !== request.url &&
      !this.host.csp.request({ url: request.url, destination }, null, [
        response.url,
      ])
    ) {
      void response.chunks?.[Symbol.asyncIterator]().return?.();
      throw new TypeError('Failed to fetch');
    }
    // a dedicated worker's own script is an entry of the document that
    // made it, a classic one's of the `other` initiator and a module's of
    // `script` (Resource Timing 2, 4.3), told as its response comes; a
    // shared worker's is no one document's, and makes none
    if (destination === 'worker' && /^https?:/i.test(request.url)) {
      const answered = performance.now();
      this.host.resourceTimed(
        {
          start,
          hops: [
            {
              url: response.url || request.url,
              sent: start,
              answered,
              status: response.status,
              headers: response.headers,
            },
          ],
          end: answered,
        },
        {
          name: request.url,
          initiatorUrl:
            importer ??
            (id === undefined ? null : this._workersBy.get(id)) ??
            null,
          initiatorType:
            request.module || request.mode === 'cors' ? 'script' : 'other',
          mode: request.mode === 'cors' ? 'cors' : 'same-origin',
        },
      );
    }
    return response;
  }

  /**
   * The runner of a frame's document in this one, for a view that draws it:
   * the one the frame's document has, where a view drew it before, or one
   * made for it (`FrameSeat`). The view hands it back with `releaseFrame`.
   */
  bindFrame(
    document: Document,
    url: string,
    frame: Element,
    view: RunnerSeams,
  ): ScriptRunner | null {
    if (this._disposed) return null;
    const seat = this._seatFor(document, url, frame, view);
    seat.views.push(view);
    seat.last = view;
    if (seat.sheets.length) view.adopt?.(seat.sheets);
    this._tellViews();
    return seat.runner;
  }

  /**
   * The runner of a frame's document a script is writing a script into,
   * made as the first such write is (HTML 8.4.3): so what it writes runs
   * in a realm of its own before `write` returns, as a browser runs it,
   * where made as a view mounts it ran a turn later or more, after the
   * page had read what it wrote. It runs with the page's seams until a
   * view of it lends its own (`bindFrame`), as a window's first document
   * does (`Popup.seams`). Null where this runner is gone.
   */
  takeWrittenFrame(document: Document, frame: Element): ScriptRunner | null {
    if (this._disposed) return null;
    const known = this._seats.get(document);
    if (known) return known.runner;
    const url =
      this.host.frames().find((f) => f.document === document)?.url ??
      'about:blank';
    const idle = makeHtmlHandle({ current: null }, () => {});
    const page = this._options;
    let made: ScriptRunner | null = null;
    // what a view of the frame would say of it, where that is not the
    // page's (`FrameDocument`); a viewport of no size until one is drawn
    const own: Record<PropertyKey, unknown> = {
      ...frameSeams(
        this.host,
        frame,
        url,
        page,
        frameSessionOf(frame),
        () => made,
      ),
      handle: idle,
      headers: this.host.responseHeadersOf(document),
      navigationTiming: this.host.frameClockOf(document),
      prefetched: false,
      viewport: () => {
        const { zoom, dpr } = page.viewport();
        return {
          width: 0,
          height: 0,
          scrollX: 0,
          scrollY: 0,
          zoom,
          dpr,
          left: 0,
          top: 0,
        };
      },
      scrollTo: () => {},
      undrawn: true,
    };
    const standIn = new Proxy({} as RunnerSeams, {
      get: (_, key) =>
        Object.prototype.hasOwnProperty.call(own, key)
          ? own[key]
          : Reflect.get(page, key),
    });
    made = this._seatFor(document, url, frame, standIn).runner;
    // its scripts run as they are written, before what comes after them
    made.host.holdViolations(false);
    return made;
  }

  /** A frame's document's seat, made where it has none, its first seams
   *  `first` (`bindFrame`, `takeWrittenFrame`). */
  private _seatFor(
    document: Document,
    url: string,
    frame: Element,
    view: RunnerSeams,
  ): FrameSeat {
    let seat = this._seats.get(document);
    if (!seat) {
      const made: Omit<FrameSeat, 'runner'> = {
        views: [],
        last: view,
        sheets: NO_SHEETS,
      };
      const current = (): RunnerSeams => {
        for (let i = made.views.length - 1; i >= 0; i--) {
          if (!made.views[i].undrawn) return made.views[i];
        }
        return made.views.at(-1) ?? made.last;
      };
      const handle = new Proxy({} as HtmlHandle, {
        get: (_, key) => Reflect.get(current().handle, key),
      });
      const adopt = (sheets: string[]): void => {
        made.sheets = sheets;
        for (const v of made.views) v.adopt?.(sheets);
      };
      const seams = new Proxy({} as RunnerSeams, {
        get: (_, key) =>
          key === 'handle'
            ? handle
            : key === 'adopt'
              ? adopt
              : Reflect.get(current(), key),
      });
      // a frame's session across the documents it shows, where the view
      // keeps one: each document is the next of that history, as a tab's
      // documents are of the host's (`HtmlSessionHistory`)
      const session = view.session ?? null;
      // and where the frame showed documents this realm ran before, their
      // entries are its history's from before this one (`__frameEntries`)
      if (session && !session.entries.length) {
        const kept = this.engine.call('__frameEntries', [
          this.host.idOf(frame),
        ]);
        if (typeof kept === 'string' && kept) {
          const given = JSON.parse(kept) as {
            entries: Omit<SessionRecord, 'scroll'>[];
            index: number;
            replace: boolean;
          };
          seedSession(session, given.entries, given.index, given.replace);
        }
      }
      // where a `location.replace()` sent the frame here, this document
      // takes the place of its last entry (`takeFrameReplace`)
      if (session && this.host.takeFrameReplace(frame)) session.replace();
      // a step back to a fragment of a `srcdoc` document is at that fragment
      if (session && this.host.frameAddressOf(frame) === 'about:srcdoc') {
        url = url.replace(/#.*$/, '') + fragmentAgain(session);
      }
      const arrival = session ? arriveAt(session, url, seams.redirects) : null;
      if (
        session &&
        arrival &&
        this.host.frameAddressOf(frame) === 'about:srcdoc'
      ) {
        noteSrcdoc(session, arrival.doc, this.host.srcdocOf(document));
      }
      seat = Object.assign(made, {
        runner: new ScriptRunner(
          document,
          url,
          seams,
          { parent: this, frame },
          arrival,
        ),
      });
      this._seats.set(document, seat);
      if (this.host.longFrames && this._sameOriginAs(seat.runner)) {
        seat.runner.noteFrames();
      }
      this._seatsWatched ??= this._watchSeats();
    }
    return seat;
  }

  /** Be told as a frame's document comes or goes, to drop the seats of
   *  those gone (`_dropFrames`). Made here and not in `bindFrame`, whose
   *  scope the listener would share: it held the first frame's seat, and
   *  its runner and realm with it, for as long as this runner lived. */
  private _watchSeats(): () => void {
    return this.host.onFrames(() => this._dropFrames());
  }

  /** A view of a frame's document is gone (`bindFrame`). */
  releaseFrame(document: Document, view: RunnerSeams): void {
    const seat = this._seats.get(document);
    if (!seat) return;
    const at = seat.views.indexOf(view);
    if (at >= 0) seat.views.splice(at, 1);
    this._dropFrames();
    this._tellViews();
  }

  /** Whether a view draws a frame's document: what the browser's holder of
   *  the frames the page lays out no box for asks. */
  frameDrawn(document: Document): boolean {
    return !!this._seats.get(document)?.views.some((v) => !v.undrawn);
  }

  /** Be told when a frame's document gains or loses a view; answers the
   *  way to stop. */
  onFrameViews(listener: () => void): () => void {
    this._viewListeners.add(listener);
    return () => this._viewListeners.delete(listener);
  }

  /** Told after the view that bound or let go is in: a view binds as its
   *  `<Html>` reads its props, where no listener's state may be set. */
  private _tellViews(): void {
    if (this._viewsTold) return;
    this._viewsTold = true;
    queueMicrotask(() => {
      this._viewsTold = false;
      if (this._disposed) return;
      for (const listener of [...this._viewListeners]) listener();
    });
  }

  private _sameOriginAs(other: ScriptRunner): boolean {
    const { origin } = this.host;
    return origin !== 'null' && origin === other.host.origin;
  }

  /** Whether this document's own page observes long animation frames, or
   *  only one around it of its origin does. */
  private _framesObserved = false;

  /** Long animation frames noted from here on, in this document and in
   *  each of its origin below it: `observed` by its own page. */
  noteFrames(observed = false): void {
    if (observed) this._framesObserved = true;
    if (this.host.longFrames || this._disposed) return;
    this.host.longFrames = new LongFrames((frame) => this._longFrame(frame));
    this.host.timeWork();
    this.engine.call('__noteScripts', null);
    for (const { runner } of this._seats.values()) {
      if (this._sameOriginAs(runner)) runner.noteFrames();
    }
  }

  /** A long task of a document that notes no frames yet, for the page that
   *  reads its timeline or observes them `buffered` later: a frame of its
   *  own, saying when it was and how long and nothing of what ran in it,
   *  which nobody noted. */
  private _unwatchedFrame(from: number, took: number): void {
    queueMicrotask(() => {
      if (this._disposed || this.engine.frozen) return;
      this.engine.call('__longFrame', {
        start: this.host.local(from),
        duration: took,
        renderStart: 0,
        styleStart: 0,
        style: 0,
        layout: 0,
        blocking: took - LONG_TASK_MS,
        uiEvent: 0,
        scripts: [],
        whose: 'self',
        frame: 0,
      });
    });
  }

  /** A long frame of this document's: told to its page, and, where it drew,
   *  to each page of its origin around it, by whose the scripts were to it.
   *  A microtask later, since this is the end of one of its tasks. */
  private _longFrame(frame: LongFrame): void {
    queueMicrotask(() => {
      let to: ScriptRunner = this;
      let below: ScriptRunner | null = null;
      for (;;) {
        if (
          to._framesObserved &&
          !to._disposed &&
          !to.engine.frozen &&
          (to === this || (frame.renderStart && this._sameOriginAs(to)))
        ) {
          const held = below?._link?.frame;
          const at = (t: number): number => to.host.local(t);
          to.engine.call('__longFrame', {
            ...frame,
            start: at(frame.start),
            renderStart: at(frame.renderStart),
            styleStart: at(frame.styleStart),
            uiEvent: at(frame.uiEvent),
            scripts: frame.scripts.map((s) => ({
              ...s,
              start: at(s.start),
              end: at(s.end),
              execution: at(s.execution),
            })),
            whose: below ? 'descendant' : 'self',
            // the window of a frame of its own; one further down has none
            // it could name
            frame: held && below === this ? to.host.idOf(held) : 0,
          });
        }
        if (!to._link) return;
        below = to;
        to = to._link.parent;
      }
    });
  }

  /**
   * A task of this document's took `took` ms from `from` (Long Tasks 1,
   * 4.1): every document of its page is told, a microtask later, whose it
   * was to it, and which frame it was in where that is a frame below it —
   * the frame itself where the two are of one origin, and else the frame
   * of its own that holds it. A window another opened is another page.
   */
  private _longTask(startTime: number, took: number): void {
    const up = (of: ScriptRunner): ScriptRunner[] => {
      const line = [of];
      while (line[0]._link) line.unshift(line[0]._link.parent);
      return line;
    };
    const line = up(this);
    const duration = Math.floor(took);
    queueMicrotask(() => {
      const tell = (to: ScriptRunner): void => {
        if (to._disposed || to.engine.frozen) return;
        const { origin: ours } = this.host;
        const same =
          to === this || (ours !== 'null' && ours === to.host.origin);
        const at = line.indexOf(to);
        const below = to !== this && at >= 0;
        const above = up(to).includes(this);
        const held = below ? (same ? this : line[at + 1])._link!.frame : null;
        const attr = (name: string): string => held?.attribs[name] ?? '';
        const origin = same ? 'same-origin' : 'cross-origin';
        to.engine.call('__longTask', {
          name:
            to === this
              ? 'self'
              : below
                ? `${origin}-descendant`
                : above
                  ? `${origin}-ancestor`
                  : same
                    ? 'same-origin'
                    : 'cross-origin-unreachable',
          startTime: to.host.local(startTime),
          duration,
          containerType: held ? held.name : 'window',
          containerSrc: attr(held?.name === 'object' ? 'data' : 'src'),
          containerId: attr('id'),
          containerName: attr('name'),
        });
        for (const seat of to._seats.values()) tell(seat.runner);
      };
      tell(line[0]);
    });
  }

  /** The runners of the documents no frame in this one shows any more,
   *  each of which unloads as it goes: once this one's code is done, where
   *  it is running, so that what a frame's `unload` reaches of this one is
   *  never in the middle of one of its ops. */
  private _dropFrames(): void {
    if (!this._seats.size) return;
    const frames = this.host.frames();
    const shown = new Set(frames.map((f) => f.document));
    for (const [document, seat] of this._seats) {
      if (shown.has(document)) continue;
      this._seats.delete(document);
      // where the frame shows another document in its place, its `pageswap`
      // is told of that one, which a cross-document view transition in the
      // frame starts from (CSS View Transitions 2)
      const frame = seat.runner._link?.frame;
      const next = frame && frames.find((f) => f.frame === frame);
      const swap: PageSwap | null = next
        ? { url: next.url, type: 'push', frame: true }
        : null;
      // one whose frame went with the document it is in was navigated away
      // from with it, and is asked (HTML 7.4.2.4, "checking if unloading is
      // canceled", of a document and its descendants)
      const gone = !next && !(frame && this.host.frameInPlace(frame));
      const go = (): void => seat.runner.dispose(swap, false, gone);
      if (this.engine.running) queueMicrotask(go);
      else go();
    }
  }

  /** This document unloads, its frames' first, ahead of its realm's going
   *  (`dispose`), which tells it nothing again: its frame is taken out by a
   *  `document.open()`, which returns once it has. */
  unloadNow(): void {
    if (this._disposed || this.engine.frozen) return;
    for (const seat of this._seats.values()) seat.runner.unloadNow();
    this.engine.call('__unload', [null, true]);
  }

  /** This document's frame's id in the realm it is in. */
  private _frameId(): number {
    return this._link!.parent.host.idOf(this._link!.frame);
  }

  /** `<Html>` met a `<script>`, or the host met one a page's script put in
   *  (`DomHost.scriptConnected`). Queued, never run here: this is called
   *  while the element reads its props, and from inside an op. */
  add(request: ScriptRequest): void {
    // one met while the page hears of what the parser made waits until its
    // observers have heard of all of it, this one among it: their first
    // change has `<Html>` look for scripts again
    if (this._telling && parserDocumentOf(request.element)) {
      this._metMeanwhile.push(request);
      return;
    }
    const outer = this._adding;
    this._adding = true;
    try {
      this._add(request);
    } finally {
      this._adding = outer;
    }
    this._addMet();
  }
  /** Whether the page is hearing of what the parser made
   *  (`_parserInserted`), and whether a script is being queued (`add`). */
  private _telling = false;
  private _adding = false;
  /** The parser's scripts met while it was. */
  private _metMeanwhile: ScriptRequest[] = [];
  private _addMet(): void {
    while (this._metMeanwhile.length && !this._telling && !this._adding) {
      this.add(this._metMeanwhile.shift()!);
    }
  }

  private _add(request: ScriptRequest): void {
    if (this._disposed || this.host.inert.has(request.element)) return;
    // one an insert under way has yet to reach is that insert's to start
    if (this.host.scriptsPending.has(request.element)) return;
    // a classic one the parser of a written document made is that
    // parser's to run, in its order (`_frameDrive`): a view of the document
    // reports it too, and taken here it was marked started and fetched
    // again, and the parser went on past it to an inline script that
    // needed what it defines. A module and an import map are this runner's
    if (
      this.host.madeByWriting(request.element) &&
      isClassicScriptType(scriptTypeOf(request.element))
    ) {
      return;
    }
    // one the parser left with no end tag of its own is already started
    // (`unendedScript`)
    if (unendedScript(request.element)) {
      this.host.inert.add(request.element);
      return;
    }
    // the parser prepares a script after a microtask checkpoint (HTML
    // 13.2.6.4.8, "an end tag whose tag name is script"), so the page's
    // mutation observers hear of it first, and what they set is what it
    // is prepared with
    if (parserDocumentOf(request.element) && !this.engine.running) {
      this.host.parserTelling = true;
      try {
        this._parserInserted();
      } finally {
        this.host.parserTelling = false;
      }
      if (this._disposed || this.host.inert.has(request.element)) return;
      // one an observer took out, or the document it was in with it, is not
      // prepared (HTML 4.12.1.1, step 7: not connected)
      if (!this.host.holds(request.element)) return;
      request = {
        ...request,
        type: scriptTypeOf(request.element),
      };
    }
    // one with no source to run returns before it is started, and is no
    // longer the parser's (HTML 4.12.1.1, "prepare the script element",
    // steps 3 and 6): text put in it later prepares it again
    // (`DomHost._connected`). One the default policy emptied as it was
    // prepared is one of those, whatever text the document's later look at
    // its scripts finds in it
    if (
      request.src === null &&
      scriptUrlOf(request.element) === null &&
      (!request.text || this.host.emptiedByPolicy(request.element))
    ) {
      this.host.unstarted(request.element);
      return;
    }
    // `module` and `importmap` as they are written, in any case, and with
    // nothing around them (HTML 4.12.1.1, step 8)
    const type = request.type.toLowerCase();
    const module = type === 'module';
    // nor one of a type it runs none of (step 8): given a type it runs
    // later, and moved, it runs then
    const rules = type === 'speculationrules';
    if (
      type !== 'importmap' &&
      !rules &&
      !module &&
      !isClassicScriptType(type)
    ) {
      this.host.unstarted(request.element);
      return;
    }
    // a script runs once (HTML's "already started"): a second view of a
    // frame's document meets the scripts the first one did
    this.host.inert.add(request.element);
    // one in another document than this realm's by now runs in neither
    // (step 11): a frame's document is parsed into a tree of its own before
    // its realm takes it, so the document a parser made it in says nothing
    const prepared = this.host.nodeDocument(request.element);
    if (prepared !== this.host.document) return;
    // the specifiers the page's modules import by name, from here on: as
    // the parser meets it, and inline only, as HTML has it — and the same of
    // a speculation rule set, whose rules the host runs (`addSpeculationRules`)
    if (type === 'importmap' || rules) {
      // an external one is no import map and is its element's `error`, a
      // task later (HTML 4.12.1.1, step 26.2)
      if (scriptUrlOf(request.element) !== null) {
        const element = this.host.idOf(request.element);
        this._delaying += 1;
        setTimeout(() => {
          if (!this._disposed) this.engine.call('__fire', [element, 'error']);
          this._delayed();
        }, 0);
        return;
      }
      const register = (): void => {
        // held to the document's policies as any inline script is (step 19)
        this.host.cspScan(request.element);
        if (
          !this.host.csp.inline(
            'script',
            request.text,
            this.host.nonceOf(request.element),
            request.element,
            { sourceFile: this.host.url },
          )
        ) {
          return;
        }
        if (rules) {
          const error = this.host.addSpeculationRules(
            request.element,
            request.text,
          );
          if (error !== null) {
            this._options.log('warn', `speculation rules: ${error}`);
          }
          return;
        }
        this.engine.importMap(request.text, this.host.documentBaseUrl());
      };
      // the parser prepares it once the scripts before it that block the
      // parser have run, which in a document parsed whole before its
      // scripts run — a frame's — is in the pass after the parse, in its
      // place: a `<base>` a script before it put in is its map's base
      if (!this._preparedLater(request, register)) register();
      return;
    }
    // a browser with modules runs no `nomodule` script (HTML 4.12.1), nor
    // one for an event other than the window's `load`
    if (!module && request.element.attribs.nomodule !== undefined) return;
    if (!module && scriptForOther(request.element)) return;
    // a `src` that names nothing is the element's `error`, a task later
    // (step 31.2), and so is one that is no URL, which the host hands on
    // as written where it does not parse: no fetch fails for it, and what
    // its `error` handler writes has no insertion point
    if (
      scriptUrlOf(request.element) !== null &&
      (!request.src || unparseable(request.src))
    ) {
      const element = this.host.idOf(request.element);
      this._delaying += 1;
      setTimeout(() => {
        // the parse has gone on past it, so what its handler writes has no
        // insertion point and opens the document again
        this.host.parserTelling = true;
        try {
          if (!this._disposed) this.engine.call('__fire', [element, 'error']);
        } finally {
          this.host.parserTelling = false;
        }
        this._delayed();
      }, 0);
      return;
    }
    // inline, it runs only where the document's policies let it (step 19:
    // "Should element's inline behavior be blocked?"): asked as it is
    // prepared, which in a document parsed whole before its scripts run — an
    // XML frame's — is once the scripts before it have run (`_preparedLater`),
    // or a violation it causes is told before a script before it listens
    const inline =
      request.src === null && scriptUrlOf(request.element) === null;
    const checkLater = inline && !module && this._preparesLater(request);
    if (inline && !checkLater && !this._inlineAllowed(request)) return;
    const queued: Queued = {
      request,
      source: Promise.resolve(request.text),
      module,
      muted: false,
      prepared,
      base: this.host.documentBaseUrl(),
      deferred:
        request.element.attribs.async === undefined &&
        (module ||
          (request.src !== null &&
            request.element.attribs.defer !== undefined)),
      ...(checkLater && { checkInline: true }),
    };
    // an inline module's graph is fetched as it is prepared (HTML 4.12.1.1,
    // step 33.2), so what it imports is resolved before an import map that
    // comes after it, which then cannot change it — and prepared, as an
    // import map is, once the scripts before it that block the parser have
    // run, with the base they leave it
    if (module && request.src === null) {
      const prepare = (): void => {
        queued.base = this.host.documentBaseUrl();
        this.engine.prepareInline(
          request.text,
          queued.base,
          inlineAt(request.element),
        );
      };
      if (!this._preparedLater(request, prepare)) prepare();
    }
    if (request.src) {
      // a module the realm's map has, an `import()`'s or a preload's, is this
      // script's with no request of its own, and the engine takes it from
      // there, where the document's policies let this script have it
      const mapped = module ? this.engine.mappedModule(request.src) : null;
      queued.base = request.src;
      queued.source = request.src.startsWith('blob:')
        ? Promise.resolve(
            this._blobScriptAllowed(request.src, request.element)
              ? this._blobSource(request.src)
              : null,
          )
        : this._scriptFrom(
            request.src,
            request.element,
            module,
            undefined,
            undefined,
            null,
            null,
            mapped,
          ).then((judged) => {
            queued.muted = judged?.muted ?? false;
            queued.policy = judged?.policy;
            // a script's base URL is where its response landed
            if (judged) queued.base = judged.url;
            return judged && judged.text;
          });
    }
    const { source } = queued;
    // one a page's script put in and set `async` false on runs in the order
    // it went in, each once all before it have (`DomHost.inOrder`), and
    // waits for no parse
    if (
      (request.src !== null || module) &&
      this.host.inOrder(request.element)
    ) {
      const step: InOrder = { queued, code: null, ready: false };
      this._inOrder.push(step);
      this._delaying += 1;
      void source.then((code) => {
        step.code = code;
        step.ready = true;
        void this._runInOrder();
      });
      return;
    }
    if (!this._parsed && !this._soon(queued)) this._queue.push(queued);
    else {
      this._delaying += 1;
      void source
        .then((code) => this._run(queued, code))
        .finally(() => this._delayed());
    }
  }

  /** Whether the scripts before it that block the parser are still to run
   *  as a script is prepared (`_preparedLater`). */
  private _preparesLater(request: ScriptRequest): boolean {
    if (this._parsed || !parserDocumentOf(request.element)) return false;
    return this._queue.some((q) => !q.deferred);
  }

  /** Whether the document's policies let an inline script run (HTML
   *  4.12.1.1, step 19), its violation told where they do not. */
  private _inlineAllowed(request: ScriptRequest): boolean {
    this.host.cspScan(request.element);
    return this.host.csp.inline(
      'script',
      request.text,
      this.host.nonceOf(request.element),
      request.element,
      { sourceFile: this.host.url },
    );
  }

  /**
   * Whether a script's preparation waits for the scripts before it that
   * block the parser (HTML 13.2.6.4.8): in a document parsed whole before
   * its scripts run — a frame's — the parser met it before they had run,
   * so what preparing it does goes in the parse's list in its place, run
   * in the pass after the parse. In a parse that yields, they have run,
   * and one a page's script put in waits for none of them.
   */
  private _preparedLater(request: ScriptRequest, prepare: () => void): boolean {
    if (!this._preparesLater(request)) return false;
    this._queue.push({
      request,
      source: Promise.resolve(null),
      module: false,
      muted: false,
      prepared: this.host.document,
      base: '',
      prepare,
    });
    return true;
  }

  /** The scripts fetched or waiting to run outside the parse's own list,
   *  which delay the document's `load` until they have run (HTML 4.12.1.1,
   *  "delaying the load event"): an `async` one, and one a page's script
   *  put in. */
  private _delaying = 0;

  /** One of them ran: the `load` it held, where it was the last. */
  private _delayed(): void {
    this._delaying -= 1;
    if (this._delaying === 0 && this._loaded && this._ready === 'interactive') {
      this._complete();
    }
  }

  /** The scripts that run in the order they went in (HTML 4.12.1.1, "the
   *  list of scripts that will execute in order as soon as possible"),
   *  each with its source once it is here. */
  private _inOrder: InOrder[] = [];
  private _ordering = false;

  /** Run the scripts at the head of the in-order list whose sources are
   *  here, one after another: one that came before those ahead of it
   *  waits for them. */
  private async _runInOrder(): Promise<void> {
    if (this._ordering) return;
    this._ordering = true;
    try {
      while (!this._disposed && this._inOrder[0]?.ready) {
        const { queued, code } = this._inOrder.shift()!;
        const { element } = queued.request;
        try {
          // a stream's that was aborted runs nothing
          if (!this.host.streamCut.has(element)) await this._run(queued, code);
        } finally {
          this.host.orderedScriptRan(element);
          this._delayed();
        }
      }
    } finally {
      this._ordering = false;
    }
  }

  /**
   * Whether an `async` script met before the parse has ended runs as soon
   * as its source is here, as HTML runs one (4.12.1.1, "the set of scripts
   * that will execute as soon as possible"), rather than in the pass after
   * the parse: where no script queued before it blocks the parser. In a
   * parse that yields, those have run by the time the parser meets it; in
   * a document parsed whole before its scripts ran — a frame's — they run
   * in that pass, and it runs after them, in order, as it always did.
   */
  private _soon({ request, module }: Queued): boolean {
    // `async`, or a page's script's, whose `async` is forced on
    if (
      request.element.attribs.async === undefined &&
      !this.host.forcedAsync(request.element)
    ) {
      return false;
    }
    if (!module && request.src === null) return false;
    return !this._queue.some((q) => blocksParser(q.request.element, true));
  }

  /**
   * The parse waits at a script it met that blocks it (`onParserBlocked`):
   * run as HTML runs a parser-blocking script — once its source is here
   * and the sheets before it are in, with what it writes going in after it
   * — and then the parse goes on (`parserResume`). What the parser made
   * since a script last ran is told to the page first, and what it makes
   * going on after it, as the DOM tells an insertion (`parserInserted`).
   * One the runner does not run — one a view met before, of a type it
   * runs none of — lets the parse go on all the same, which would
   * otherwise wait for it for good.
   */
  async blocked(element: Element): Promise<void> {
    // the view of a frame shown again tells of the script the one before it
    // was told of
    if (this._disposed || this._blocking === element) return;
    this._blocking = element;
    this._parserInserted();
    const at = this._queue.findIndex((q) => q.request.element === element);
    if (at >= 0) {
      const [queued] = this._queue.splice(at, 1);
      const code = await queued.source;
      if (this._disposed) return;
      await this._unblocked(queued);
      if (this._disposed) return;
      await this._run(queued, code, true);
      if (this._disposed) return;
    }
    this._blocking = null;
    this._options.handle.parserResume?.(element);
    this._parserInserted();
  }
  /** The script the parse waits at while it is fetched and run (`blocked`). */
  private _blocking: Element | null = null;

  /**
   * What constructs the page's custom elements as the parser meets their
   * start tags (HTML 13.2.6.1, "create an element for the token", "will
   * execute script"): what the parser made before the tag is told to the
   * page first, whose microtasks run as its entry ends (the checkpoint
   * step 3 asks for), then the page's definition constructs the element and
   * gives it the token's attributes (`__construct`), and once the parser
   * has put it in the tree it is told as what the parser made, which runs
   * its `connectedCallback` before anything is put in it.
   */
  readonly parserCustom: ParserCustom = {
    defined: (name, is) => this.host.customDefined(name, is),
    construct: (name, attribs, parent) => {
      this._parserInserted(true);
      // the constructor run, and once the microtasks it queued have run as
      // its entry ended, what it made checked and given its attributes
      const constructed = this.engine.call('__construct', [
        name,
        Object.entries(attribs),
        this.host.idOf(parent),
      ]);
      if (constructed !== 1) return null;
      const id = this.engine.call('__constructed', null);
      return typeof id === 'number' && id ? this.host.elementById(id) : null;
    },
    inserted: () => this._parserInserted(true),
    take: (nodes) => {
      const made = this.host.takeParsed(nodes);
      if (made) {
        this.engine.call('__parserInserted', [made.body, made.media, false]);
      }
    },
    fed: (script) => {
      this._parserInserted(true);
      // one the view met as it read the tree, to run once the parse ends, is
      // prepared now, not then
      const at = this._queue.findIndex(
        (q) => q.request.element === script && q.request.src === null,
      );
      if (at >= 0) {
        this._queue.splice(at, 1);
        this.host.inert.delete(script);
      }
      this.host.scriptFed(script);
    },
  };

  /** What the parser put in the document since it was last asked, told to
   *  the page: its mutation observers and its custom elements. */
  private _parserInserted(now = false): void {
    const outer = this._telling;
    this._telling = true;
    try {
      const made = this.host.parserInserted();
      if (made) {
        this.engine.call(now ? '__parserInserted' : '__mutated', [
          made.body,
          made.media,
          made.observed,
        ]);
      }
    } finally {
      this._telling = outer;
    }
    this._addMet();
  }

  /** The parse ended: the scripts it met, in order, each once the sheets
   *  that hold it back are in, then `DOMContentLoaded`. */
  async parsed(): Promise<void> {
    if (this._parsed || this._disposed) return;
    // a document its own parser is writing has ended when that parser says
    // (`ownWritten`), whatever a view of it says first
    if (this.host.writingOwn) return;
    this._parsed = true;
    this._parserInserted();
    // what the parse waited at, where it did not yield to it, then the
    // document `interactive`, then the scripts that run once the parse has
    // ended, then `DOMContentLoaded` (HTML 13.2.7, "the end", steps 3 to 6)
    const waited = this._queue.filter((q) => !q.deferred);
    const deferred = this._queue.filter((q) => q.deferred);
    for (const group of [waited, deferred]) {
      if (group === deferred) {
        this.engine.call('__ready', ['interactive', false, 'readiness']);
        if (this._disposed) return;
      }
      for (const queued of group) {
        if (queued.prepare) {
          queued.prepare();
          continue;
        }
        const code = await queued.source;
        if (this._disposed) return;
        await this._unblocked(queued);
        if (this._disposed) return;
        await this._run(queued, code, true);
      }
      this.host.holdViolations(false);
    }
    this._queue = [];
    // the frames the markup has load once the scripts the parser met have
    // run, so a script after a frame hears its `load`, as it does where the
    // frame's document comes over a network slower than the parser
    if (this._options.drawsFrames) this.host.loadFrames();
    this._advance('interactive');
    // and the CSS events the document owed meanwhile, which a page's
    // listeners hear at the next rendering update after its scripts ran
    this.host.cssHeld = false;
    if (this.host.cssOwing) this._wakeCss();
    // what its `DOMContentLoaded` asked for holds the `load` the document
    // was told of before it, until `<Html>` tells it again
    if (this._loaded && this._options.handle.loadHeldAgain?.()) {
      this._loaded = false;
    }
    if (this._loaded) this._complete();
    // a frame's `load` is what a page listens to it from, and comes with the
    // end of its parse where nothing it asked for is on its way: a browser
    // reads the last of it and loads it in one task, ahead of the messages
    // its scripts posted as they ran. Told a window's frame late, a page
    // that listens from `load` had missed them (WPT's
    // client-url-creation-url, clients-get-client-types)
    else if (this._link) this._options.handle.loadSoon?.();
  }

  /**
   * A document this realm runs owes CSS events: its own (null), or a
   * frame's with no realm of its own. The realm takes them at its next
   * rendering update, after its media queries and before its animation
   * frame callbacks (`DomHost`'s `cssEvents` op), which every rendering
   * update asks; this wakes one where none is coming. Told from inside the
   * pass that owes them, and so from inside an op. Held until the scripts
   * its parser met have run (`DomHost.cssHeld`).
   */
  cssEventsOwed(document: Document | null): void {
    if (this._disposed) return;
    this.host.cssOwed(document ?? this.host.document);
    if (this._ready !== 'loading') this._wakeCss();
  }
  private _wakeCss(): void {
    this._cssWake ??= setTimeout(() => {
      this._cssWake = null;
      if (!this._disposed) this.engine.call('__cssOwed', null);
    }, 0);
  }

  /** A press in a media element's bar (`HtmlViewProps.onMediaControl`). */
  mediaControl(element: Element, action: MediaAction): boolean {
    if (this._disposed) return false;
    return this.host.mediaControl(element, action);
  }

  /** A press on a number field's spin buttons (`FormsOptions.onStep`). */
  stepField(element: Element, up: boolean): boolean {
    if (this._disposed) return false;
    return this.host.stepField(element, up);
  }

  /** What a player with no picture said (`HtmlViewProps.onMediaEvent`),
   *  for the page's media element, whose clock follows it. */
  mediaEvent(
    element: Element,
    src: string,
    kind: MediaEventKind,
    value: string,
  ): void {
    if (this._disposed) return;
    this.host.mediaEvent(element, src, kind, value);
  }

  /** Everything the document asked for is in: `load`, once the scripts the
   *  parse met have all run. */
  loaded(): void {
    if (this.host.writingOwn) return;
    // what the scripts asked for since `<Html>` found nothing on its way,
    // a microtask before this, holds it until `<Html>` tells it again
    if (this._ready === 'interactive' && this._options.handle.loadHeldAgain?.())
      return;
    this._loaded = true;
    if (this._ready === 'interactive') this._complete();
  }

  /**
   * The `about:blank` a window opened with is what the page sent the window
   * to before its host loaded anything else: the document of that navigation
   * keeps the window it had, as HTML has it of an initial `about:blank` left
   * for a document of its origin (7.4.2.3.3, "create and initialize a
   * Document object"), so what the opener set on the window hears its
   * `load`, a task later, unless it is on its way elsewhere by then
   * (`still`). Its base URL is that of the document that sent it there.
   */
  blankLoaded(still: () => boolean, base: string | null = null): void {
    setTimeout(() => {
      if (this._disposed || !still()) return;
      this.engine.call('__blankLeft', null);
      if (base) this.host.creatorBase = base;
      this.engine.call('__blankLoaded', null);
    }, 0);
  }

  /** `load`, once the frames the document is loading are in, which hold it
   *  (HTML 7.4.5, "delay the load event"): a test that waits for the
   *  page's `load` finds its iframe's document there. */
  private _complete(): void {
    if (this._ready === 'complete' || this._disposed) return;
    if (this._delaying > 0) return;
    if (this.host.framesLoading) {
      this.host.onFramesLoaded = () => {
        this.host.onFramesLoaded = null;
        this._complete();
      };
      return;
    }
    // the task that completes a document is queued as its parse ends, after
    // those of what its scripts rejected (HTML 13.2.7, "the end")
    if (this.engine.afterRejections(() => this._complete())) return;
    this.host.completed = true;
    this._advance('complete');
  }

  /** Host work that tells the page several things in a row, under one
   *  watchdog (`ScriptEngine.batched`). */
  batched(fn: () => void): void {
    if (this._disposed) fn();
    else this.engine.batched(fn);
  }

  /** What `<Html>` told of, dispatched in the page: whether its default
   *  goes on. */
  dispatch(event: HtmlDomEvent): boolean {
    if (this._disposed) return true;
    const go = this.host.dispatch(event);
    // the browser's own chords are the browser's, whatever the page says
    if (!go && this._options.reserved?.(event)) return true;
    return go;
  }

  /** The pane the document is shown in scrolled. */
  scrolled(byPage = false): void {
    // the pane says a page's scroll once more as its next pass takes it,
    // which may be after the page was told: once, and where it was told the
    // viewport is, no scroll of its own
    if (byPage) this._byPage = true;
    else {
      const told = this._toldAt;
      this._byPage = false;
      this._toldAt = null;
      if (!this._scrollOwed && told === this._viewportAt()) return;
    }
    this._scrolledAt = Date.now();
    // a scroll again puts off the end of it
    if (this._scrollEndOwed) {
      clearTimeout(this._scrollEndOwed);
      this._scrollEndOwed = null;
    }
    if (this._disposed || this._scrollOwed) return;
    // the first scroll after a still frame is told at once, and the rest at
    // most one a frame: a page that draws for the scroll in a worker (a glass
    // panel over the text) was told a frame late, and its panel with it
    const wait = Math.max(0, this._scrollToldAt + FRAME_MS - Date.now());
    this._scrollOwed = setTimeout(() => {
      this._scrollOwed = null;
      if (this._disposed) return;
      this._scrollToldAt = Date.now();
      this._toldAt = this._byPage ? this._viewportAt() : null;
      this._byPage = false;
      this.host.snapEvent(null, 'changing');
      this.engine.call('__scrolled', null);
      // and `scrollend` a frame on, where no scroll came since and the
      // user's scroll has snapped (CSSOM View 13.1, "scrollend")
      const end = () => {
        this._scrollEndOwed = null;
        if (this._disposed) return;
        if (this.host.scrollGestureOwed(null)) {
          this._scrollEndOwed = setTimeout(end, FRAME_MS);
          return;
        }
        this.host.snapEvent(null, 'change');
        this.engine.call('__scrollended', null);
      };
      this._scrollEndOwed = setTimeout(end, FRAME_MS);
    }, wait);
  }
  private _scrollToldAt = -1e9;
  /** Whether the `scroll` owed is a page's own scroll's that the pane has
   *  not said yet, and where the viewport was as one such was told. */
  private _byPage = false;
  private _toldAt: string | null = null;
  private _viewportAt(): string {
    const { scrollX, scrollY } = this.seams.viewport();
    return `${scrollX},${scrollY}`;
  }
  private _scrollEndOwed: ReturnType<typeof setTimeout> | null = null;

  /** `<Html>` painted: what the page's windows measure may have moved, which
   *  the host looks at once the paint is over (`DomHost.renderingMoved`). */
  painted(): void {
    if (this._disposed || this._paintSeen) return;
    this._paintSeen = setTimeout(() => {
      this._paintSeen = null;
      if (this._disposed) return;
      this.host.imagesDrawn();
      this.host.embedsPainted();
      this.host.shiftPainted();
      this.host.lazyFramesPainted();
      this.host.renderingMoved();
      this.host.othersPainted();
      // and the other windows of its group, whose observers may watch what
      // it draws (WPT's target-in-different-window)
      for (const slot of this.slot?.group.slots ?? []) {
        if (slot.runner && slot.runner !== this) {
          slot.runner.host.intersectionsMoved();
        }
      }
      this.host.askSelection();
      this._askUnder();
    }, 0);
  }
  private _paintSeen: ReturnType<typeof setTimeout> | null = null;
  /** What is under a still pointer is asked once the content has been still
   *  for `UNDER_REST_MS`: every frame of a scroll moves it, and a page whose
   *  `mouseover` does anything would be held by each. It is asked whether or
   *  not a page listens, since what `:hover` matches follows it too. */
  private _askUnder(): void {
    if (this._underSoon) return;
    const left = this._scrolledAt + UNDER_REST_MS - Date.now();
    if (left <= 0) {
      this.host.askUnder();
      return;
    }
    this._underSoon = setTimeout(() => {
      this._underSoon = null;
      if (!this._disposed) this._askUnder();
    }, left);
  }
  private _underSoon: ReturnType<typeof setTimeout> | null = null;
  private _scrolledAt = 0;
  /** Each scroll container's `scrollend`, owed a frame after its last
   *  `scroll` was told (`scrollsTold`), and a frame's document's. */
  private _elementScrollEnds = new Map<
    Element | Document,
    ReturnType<typeof setTimeout>
  >();

  /**
   * A scroll container in a document this realm runs scrolled
   * (`onElementScroll`): one of the targets its next scroll steps tell
   * (CSSOM View, "run the scroll steps"), in the order they scrolled, which
   * the realm takes from the host there (`DomHost`'s `scrolls` op). A scroll
   * made while they are told is told at the rendering update after it.
   */
  elementScrolled(element: Element): void {
    this._scrollPending(element);
  }

  /** The pane a frame's document with no realm of its own is shown in
   *  scrolled: its document's `scroll`, which bubbles to its window, among
   *  the same targets. */
  frameScrolled(document: Document): void {
    this._scrollPending(document);
  }

  /** A snap container of the page's view a layout snapped where it did
   *  not scroll (`onSnapsOwed`): a rendering update, whose scroll steps
   *  tell its `scrollsnapchange`, where the page asks for none. */
  snapsOwed(): void {
    if (this._disposed) return;
    this._scrollsWake ??= setTimeout(() => {
      this._scrollsWake = null;
      if (!this._disposed) this.engine.call('__scrollsOwed', null);
    }, 0);
  }

  private _scrollPending(target: Element | Document): void {
    if (this._disposed) return;
    this._scrolledAt = Date.now();
    const owed = this._elementScrollEnds.get(target);
    if (owed) clearTimeout(owed);
    this._elementScrollEnds.delete(target);
    this.host.scrollPending(target);
    // a turn later, since a script's scroll is told from inside its op
    this._scrollsWake ??= setTimeout(() => {
      this._scrollsWake = null;
      if (!this._disposed) this.engine.call('__scrollsOwed', null);
    }, 0);
  }

  /** The realm told these targets' `scroll`: each one's `scrollend` a frame
   *  on, where it does not scroll again (CSSOM View 13.1). */
  private readonly _scrollsTold = (told: (Element | Document)[]): void => {
    for (const target of told) {
      const owed = this._elementScrollEnds.get(target);
      if (owed) clearTimeout(owed);
      // and not before the user's scroll of it has snapped
      const end = () => {
        if (this._disposed) return;
        if (this.host.scrollGestureOwed(target)) {
          this._elementScrollEnds.set(target, setTimeout(end, FRAME_MS));
          return;
        }
        this._elementScrollEnds.delete(target);
        this.host.elementsScrolledEnd([target]);
      };
      this._elementScrollEnds.set(target, setTimeout(end, FRAME_MS));
    }
  };

  /**
   * Whether the document may be left, asked before the host goes to
   * another (HTML 7.4.2.4, "checking if unloading is canceled"): its
   * `beforeunload`, then its frames' in realms of their own, each of which
   * stays only where it asks to be confirmed, the page has been used, and
   * `promptToUnload` says to stay. True to leave it.
   */
  /**
   * Run what a host's console typed in the document's realm, as the page's
   * own code at its global scope (`__console`): what it came to, or threw,
   * as `console.log` writes it, so nothing of the page's crosses but the
   * string. Null where the document runs nothing any more.
   */
  evaluate(code: string): ConsoleResult | null {
    if (this._disposed) return null;
    const out = this.engine.call('__console', code);
    if (typeof out !== 'string' || !out) return null;
    if (out[0] === '!') return { text: out.slice(1), threw: true };
    const value = consoleValue(out.slice(1));
    return value
      ? { text: value.text, threw: false, value }
      : { text: out.slice(1), threw: false };
  }

  /** WebDriver's Generate Test Report for the document
   *  (`HtmlHandle.generateTestReport`). */
  testReport(message: string): boolean {
    return !this._disposed && this.host.testReport(message);
  }

  /**
   * Run a remote debugging client's script, or call its function, in the
   * document's realm (`HtmlHandle.evaluateScript`): what came of it as JSON
   * in the Chrome DevTools Protocol's shape — `{ result }` or
   * `{ exceptionDetails }` — or null where the document runs nothing.
   */
  evaluateScript(ask: RemoteAsk): Promise<string | null> {
    if (this._disposed) return Promise.resolve(null);
    const id = ++this._remoteNext;
    const settled = new Promise<string | null>((resolve) => {
      this._remotePending.set(id, resolve);
    });
    if (!this.host.remoteSettled) {
      this.host.remoteSettled = (at, json) => {
        const resolve = this._remotePending.get(at);
        this._remotePending.delete(at);
        resolve?.(json);
      };
    }
    const out =
      ask.kind === 'eval'
        ? this.engine.call('__remoteEval', [
            id,
            ask.expression,
            !!ask.awaitPromise,
            !!ask.returnByValue,
          ])
        : ask.kind === 'call'
          ? this.engine.call('__remoteCall', [
              id,
              ask.functionDeclaration,
              ask.objectId ?? null,
              ask.arguments ?? [],
              !!ask.awaitPromise,
              !!ask.returnByValue,
            ])
          : ask.kind === 'properties'
            ? this.engine.call('__remoteProps', ask.objectId)
            : this.engine.call('__remoteRelease', ask.objectId ?? null);
    if (out === '…') return settled;
    this._remotePending.delete(id);
    if (ask.kind === 'release') return Promise.resolve('{}');
    return Promise.resolve(typeof out === 'string' && out ? out : null);
  }

  private _remoteNext = 0;
  private readonly _remotePending = new Map<
    number,
    (json: string | null) => void
  >();

  /** A level of an object the console kept (`ConsoleValue.id`): its own
   *  properties, described as its result was. Null where it is no longer
   *  kept, or the document runs nothing. */
  inspectValue(id: number): ConsoleProperty[] | null {
    if (this._disposed) return null;
    const out = this.engine.call('__consoleProps', id);
    if (typeof out !== 'string' || !out) return null;
    try {
      const props = JSON.parse(out) as { k: string; v: unknown; e: boolean }[];
      return props.map((p) => ({
        name: String(p.k),
        value: valueOf(p.v),
        enumerable: !!p.e,
      }));
    } catch {
      return null;
    }
  }

  /** Let go of every object the console kept. */
  releaseValues(): void {
    if (!this._disposed) this.engine.call('__consoleRelease', null);
  }

  beforeUnload(): boolean {
    if (this._disposed) return true;
    if (this.engine.call('__beforeUnload', null) === 'stay') return false;
    for (const seat of this._seats.values()) {
      if (!seat.runner.beforeUnload()) return false;
    }
    return true;
  }

  /**
   * Whether the document, and every frame's in a realm of its own, may go
   * into the host's back-forward cache rather than unload (HTML 7.4.2.4,
   * a document's "salvageable" state): it has loaded, and it has no
   * connection open that a peer would see held — a WebSocket or a peer
   * connection, its own or a worker's — as browsers keep such a page out of
   * theirs. A WebTransport session is no such connection: it ends as the
   * document is frozen (`_freezeAll`).
   */
  salvageable(
    /** As its `pagehide` is yet to be told, which may close the WebSockets
     *  it has open: they are asked about after it. */
    hiding = false,
  ): boolean {
    if (this._disposed || this._ready !== 'complete') return false;
    // a parse a script stopped leaves no document to go back to, and an
    // error page is asked for again (HTML 7.4.1, "not restored reasons")
    if (this.host.parserAborted || this._refusedStatus()) return false;
    if (hiding ? this.host.heldBeside : this.host.connected) return false;
    // a window another reaches stays where it can be reached, as Chrome
    // keeps such a page out of its cache
    if ((this.slot?.group.slots.size ?? 0) > 1) return false;
    for (const seat of this._seats.values()) {
      if (!seat.runner.salvageable(hiding)) return false;
    }
    return true;
  }

  /** Whether the response the document came in was no `ok` one. */
  private _refusedStatus(): boolean {
    const status = this.host.navigationTiming?.hops.at(-1)?.status;
    return status !== undefined && (status < 200 || status > 299);
  }

  /**
   * What would keep the document as it stands out of the back-forward cache,
   * and its frames' documents (HTML 7.4.1, "not restored reasons"), which
   * the one a step back makes again reads in its navigation entry. A frame's
   * of another origin says nothing but how its element is written, and that
   * it is what kept the page out is `masked` at the top.
   */
  private _notRestored(): NotRestored {
    const top = this.host;
    let masked = false;
    const named = (frame: Element) => ({
      src: frame.attribs.src ?? null,
      id: frame.attribs.id ?? null,
      name: frame.attribs.name ?? null,
    });
    const reasonsOf = (runner: ScriptRunner): string[] => {
      const { host } = runner;
      const why: string[] = [];
      if (host.parserAborted) why.push('parser-aborted');
      if (runner._refusedStatus()) why.push('response-status-not-ok');
      if (host.socketsOpen) why.push('websocket');
      why.push(...host.heldReasons);
      return why;
    };
    const childrenOf = (runner: ScriptRunner, doc: Document): NotRestored[] =>
      runner.host.framesIn(doc).map((shown) => {
        const seat = runner._seats.get(shown.document)?.runner;
        const own = seat
          ? seat.host.origin === top.origin && top.origin !== 'null'
          : runner.host.origin === top.origin && shown.own;
        const children = seat
          ? childrenOf(seat, seat.host.document)
          : childrenOf(runner, shown.document);
        const reasons = seat ? reasonsOf(seat) : [];
        if (own) {
          // a `srcdoc` document's realm is at its container's address
          const local = !seat || shown.url.startsWith('about:');
          const url = local ? shown.url : seat.host.url;
          return { url, ...named(shown.frame), reasons, children };
        }
        if (reasons.length) masked = true;
        const hidden = { url: null, reasons: null, children: null };
        return { ...hidden, ...named(shown.frame) };
      });
    const children = childrenOf(this, top.document);
    const reasons = reasonsOf(this);
    const said = (of: NotRestored): boolean =>
      !!of.reasons?.length || !!of.children?.some(said);
    // and what has no name of its own in HTML: a window another reaches, a
    // document not loaded yet, one the cache let go of since
    if (masked || (!reasons.length && !children.some(said))) {
      reasons.push('masked');
    }
    return (this._notRestoredSaid = {
      url: top.url,
      src: null,
      id: null,
      name: null,
      reasons,
      children,
    });
  }
  /** What the session was last told of why, which it keeps. */
  private _notRestoredSaid: NotRestored | null = null;

  /** Whether this document or a frame's in a realm of its own has a
   *  WebSocket open. */
  private _socketsOpen(): boolean {
    if (this.host.socketsOpen) return true;
    for (const seat of this._seats.values()) {
      if (seat.runner._socketsOpen()) return true;
    }
    return false;
  }

  /**
   * The document goes into the host's back-forward cache in place of
   * unloading, where it may (`salvageable`): told where it goes and hidden
   * (`pagehide`, `persisted` true), its frames' documents with it, and then
   * nothing of its runs — no task, timer or message — until it is shown
   * again (`reactivate`) or let go (`dispose`, which tells it nothing
   * more). Whether it went in. One that leaves a WebSocket open past its
   * `pagehide` does not: HTML's unloading document cleanup steps run after
   * it, and a socket they close takes the document with it, which hears no
   * `unload` (7.4.2.4, "unload a document").
   */
  freeze(swap: PageSwap | null = null): boolean {
    if (this._disposed || this.engine.frozen) return false;
    if (!this.salvageable(true)) return false;
    for (const seat of this._seats.values()) seat.runner._hideAll();
    this.engine.call('__freeze', swap ? [swap] : null);
    const held = this._socketsOpen();
    this._freezeAll();
    if (held) {
      this.dispose();
      return false;
    }
    return true;
  }

  /** A frame's document in a realm of its own hidden as the page it is in
   *  goes into the cache, as one of the page's realm is (`hideTree`): its
   *  `pagehide` with `persisted` true, its own frames' first. */
  private _hideAll(): void {
    if (this._disposed || this.engine.frozen) return;
    for (const seat of this._seats.values()) seat.runner._hideAll();
    this.engine.call('__freeze', null);
  }

  /** This document's engine and its frames' frozen, the frames' first, and
   *  their workers with them. Its WebTransport sessions end here, after
   *  `pagehide`, where what they tell the page waits for it to be shown. */
  private _freezeAll(): void {
    for (const seat of this._seats.values()) seat.runner._freezeAll();
    this.engine.freeze();
    this.host.pauseTimers();
    this.host.contextCleanup();
    this._workers?.freeze();
  }

  /** The documents the window's session keeps to show again go, and are
   *  loaded again where they are gone back to (`./session.ts`). */
  forgetKept(): void {
    const { session } = this.topmost._options;
    if (session) forgetKept(session);
  }

  /** Something a frozen document cannot go on with came to it: it goes, as
   *  one the cache drops, with the page it is in, which a frame's document
   *  is kept as a part of. It is told nothing (`dispose`). */
  private _letGo(reason?: string): void {
    const top = this.topmost;
    // what its entry says once it is loaded again, if that has a name
    if (reason && top._notRestoredSaid) top._notRestoredSaid.reasons = [reason];
    queueMicrotask(() => top.dispose());
  }

  /**
   * The document is shown again from the back-forward cache: `view` is the
   * session as it is now, which its realm takes (`sessionView`), then
   * `pageshow` with `persisted` true; and then what its timers, its network
   * and its workers asked of it while it was frozen, in order.
   */
  reactivate(view: string | null): void {
    if (this._disposed || !this.engine.frozen) return;
    this._workers?.thaw();
    this.engine.thaw(() => {
      let seed: unknown = null;
      try {
        seed = view ? JSON.parse(view) : null;
      } catch {}
      if (this.host.activated) this.engine.call('__carriedActivation', [0]);
      this.engine.call('__reactivate', [seed]);
    });
    for (const seat of this._seats.values()) seat.runner._thawAll();
  }

  /** A frame's engine thawed after the document around it, told `pageshow`
   *  with `persisted` true as one of the page's realm is (`showTree`): the
   *  document before its frames. */
  private _thawAll(): void {
    this._workers?.thaw();
    if (this.engine.frozen) {
      this.engine.thaw(() => this.engine.call('__reactivate', [null]));
    }
    for (const seat of this._seats.values()) seat.runner._thawAll();
  }

  /**
   * The document is left, and its scripts stop: the frames' documents in
   * realms of their own unload first, then this one (HTML 7.4.2.4, "unload
   * a document and its descendants") — its `beforeunload` where nothing
   * asked it as its navigation started, `pagehide`, `visibilitychange` to
   * hidden and `unload` — each under the timeout every entry has, and
   * nothing they change is drawn. `swap` is the document shown in its
   * place, where there is one, which its `pageswap` is told of before it
   * unloads. One in the back-forward cache (`freeze`) has been told it is
   * hidden already, and is told nothing more: it goes as it is (HTML,
   * "destroy a document").
   */
  dispose(
    swap: PageSwap | null = null,
    quiet = false,
    /** Whether its frame was taken out, which no `beforeunload` asks. */
    gone = false,
  ): void {
    if (this._disposed) return;
    // what a remote client awaits of a realm that goes comes to nothing
    for (const resolve of this._remotePending.values()) resolve(null);
    this._remotePending.clear();
    this.slot?.left(this);
    this._unlive?.();
    this._unwatchVisibility?.();
    if (this._scrollsWake) clearTimeout(this._scrollsWake);
    if (this._cssWake) clearTimeout(this._cssWake);
    if (this._scrollEndOwed) clearTimeout(this._scrollEndOwed);
    if (this._paintSeen) clearTimeout(this._paintSeen);
    for (const owed of this._elementScrollEnds.values()) clearTimeout(owed);
    for (const seat of this._seats.values()) {
      seat.runner.dispose(null, false, gone);
    }
    this._seats.clear();
    this._seatsWatched?.();
    this.host.leaving();
    if (!this.engine.frozen && !quiet) {
      this.engine.call('__unload', swap || gone ? [swap, gone] : null);
    }
    this._workers?.dispose();
    this._disposed = true;
    this._leftWindow?.();
    if (this._link) this._link.parent.engine.unlink(this._frameId());
    if (this._scrollOwed) clearTimeout(this._scrollOwed);
    // the session reads what it was left with as the next document comes,
    // and outlives this runner: what it reads is a value, not this
    const arrival = this.host.arrival;
    if (arrival?.referrerPolicy) {
      const policy = arrival.referrerPolicy();
      arrival.referrerPolicy = () => policy;
    }
    this.host.dispose();
    this.engine.dispose();
  }

  /**
   * Settled once the style sheets that hold back a script the parser met
   * are in (HTML, "has a style sheet that is blocking scripts"), so what it
   * reads of the document's style and layout is theirs: the sheets before
   * it, for a classic script, which a browser runs as the parser meets it;
   * all of them for a deferred one or a module, which a browser runs once
   * the parse has ended; none for an `async` one.
   */
  private _unblocked({ request, module }: Queued): Promise<void> {
    const { attribs } = request.element;
    // `async` is a module's, and a classic script's only where it has a
    // `src`, as `defer` is
    const sourced = request.src !== null;
    if ((module || sourced) && attribs.async !== undefined) {
      return Promise.resolve();
    }
    const deferred = module || (sourced && attribs.defer !== undefined);
    return this._options.handle.scriptsUnblocked(
      deferred ? null : request.element,
    );
  }

  /** Whether the document's policies let a script element run the script a
   *  blob URL names, as one with any other URL is asked (CSP 3, 4.1.2):
   *  read from the realm, it went past them, and a blob URL matches no
   *  `'self'` and no `*` (WPT's blob-urls-do-not-match-self and
   *  script-src-wildcards-disallowed). */
  private _blobScriptAllowed(url: string, element: Element): boolean {
    this.host.cspScan(element);
    if (!this.host.csp.policies.length) return true;
    return this.host.csp.request(
      {
        url,
        destination: 'script',
        nonce: this.host.nonceOf(element),
        integrity: element.attribs.integrity ?? '',
        parserInserted: !!parserDocumentOf(element),
      },
      element,
    );
  }

  /** The script a blob URL names, read from the realm that made it
   *  (`__blobText`) as the element is connected, since no network has the
   *  URL and a page may revoke it as soon as it has set it: ZoomInfo's tag
   *  fetches its next script, and runs it from a blob. Null for a URL the
   *  realm did not make, or let go. */
  /** The bytes of a blob URL this realm made, or null for one it did not,
   *  or revoked. */
  blobBytes(named: string): Uint8Array | null {
    // a fragment says what to show of it, and is no part of its name
    const url = named.split('#')[0];
    const own = this.engine.call('__blobBytes', [url]);
    const text =
      typeof own === 'string' ? own : this.host.blobOfAnother(url)?.base64;
    return typeof text === 'string' ? Buffer.from(text, 'base64') : null;
  }

  private _blobSource(url: string): string | null {
    const text = this.engine.call('__blobText', [url]);
    return typeof text === 'string' ? text : null;
  }

  /** A script run: `parser` where the parse met it, which is a script
   *  whose `document.write` goes in after it. */
  private async _run(
    queued: Queued,
    code: string | null,
    parser = false,
  ): Promise<void> {
    if (this._disposed) return;
    const { request } = queued;
    // moved to another document since it was prepared, it runs nowhere and
    // says nothing (HTML's "execute the script element", step 2)
    if (this.host.nodeDocument(request.element) !== queued.prepared) return;
    // prepared once the scripts before it ran (`checkInline`)
    if (queued.checkInline && !this._inlineAllowed(request)) return;
    const element = this.host.idOf(request.element);
    // where what it writes goes: after it, as the parser would have read it
    // there, for a script the parser met and that is not `async` or `defer`
    const { attribs } = request.element;
    const writes =
      parser &&
      !(
        request.src &&
        (attribs.async !== undefined || attribs.defer !== undefined)
      );
    // its `load`, and the `error` of a fetch that failed, are fired as it
    // is executed, while the parser's insertion point is where the script
    // is (HTML's "execute the script element"): what a handler writes goes
    // there
    const fire = (type: 'load' | 'error'): void => {
      const was = this.host.writing;
      if (writes) this.host.writing = request.element;
      try {
        this.engine.call('__fire', [element, type]);
      } finally {
        this.host.writing = was;
      }
    };
    if (code === null) {
      this._options.log('error', `Failed to load the script ${request.src}.`);
      fire('error');
      return;
    }
    if (queued.module) {
      // linked before it runs, its imports fetched; an inline one is at the
      // document's base URL as it was prepared (HTML 8.1.3.3, "script's
      // base URL"), which `import.meta.url` and its imports read
      await this.engine.module(
        code,
        request.src ?? queued.base,
        !!request.src,
        false,
        request.src ? null : inlineAt(request.element),
        // as soon as it is known, before an `async` script's turn comes
        // between what this one threw and its element's `load`
        (ran) => {
          if (this._disposed) return;
          // a graph that did not all come is its element's `error`, inline
          // or not; one that ran, or whose error was reported, an external
          // one's `load`
          if (ran === 'unfetched') {
            this.engine.call('__fire', [element, 'error']);
          } else if (request.src) this.engine.call('__fire', [element, 'load']);
          // an inline one, which hears neither, holds the document's
          // rendering until its graph has run (HTML 3.1.6)
          else this.host.renderUnblock(request.element);
        },
        {
          element: request.element,
          policy: queued.policy ?? '',
        } satisfies ModuleOptions,
        queued.base,
      );
      return;
    }
    // an inline script's file is its document, as a browser names it in a
    // stack and an error event's `filename`
    const url = request.src ?? this.host.url;
    // a script whose errors are the page's to read no more than the script
    // is may not run where a name it looks up is the page's to read either
    if (queued.muted && this.engine.namesWatched()) {
      this._options.log('error', `Failed to load the script ${request.src}.`);
      this.engine.call('__fire', [element, 'error']);
      return;
    }
    this.host.writing = writes ? request.element : null;
    const outer = this._executing;
    this._executing = request.element;
    // one from a file writes nothing that would replace the document
    // (HTML's ignore-destructive-writes counter)
    if (request.src) this.host.ignoreWrites++;
    this.engine.nextInteraction =
      this.host.soft?.sourceOf(request.element) ?? 0;
    try {
      // an inline one the parser met at its place in the document, as a
      // browser numbers its lines and columns
      this.engine.exec(
        code,
        url,
        element,
        queued.muted,
        request.src ? null : inlineAt(request.element),
        undefined,
        {
          url: queued.base,
          options: {
            element: request.element,
            policy: queued.policy ?? '',
          } satisfies ModuleOptions,
        },
      );
    } finally {
      if (request.src) this.host.ignoreWrites--;
      this.host.writing = null;
      this._executing = outer;
    }
    // a loader waits for a script it put in on its `load`
    if (request.src) fire('load');
  }

  /** A script's source from the host, and what this document may have of
   *  it: by CORS where it is a module's, or its element says so, and as what
   *  a module was imported as. */
  /** The `integrity` a module's body was last found to match, by the URL it
   *  was asked for at: a script of the same one takes it from the map. */
  private readonly _verified = new Map<string, string>();

  private async _scriptFrom(
    url: string,
    element: Element | null,
    module: boolean,
    type: ModuleType = 'javascript',
    /** The element whose `referrerpolicy` it is asked for under, where that
     *  is not its own: the script that imports it. */
    referring: Element | null = element,
    /** A worklet's module's: its destination, and what its credentials mode
     *  makes of its CORS request (HTML, "fetch a worklet script graph"). */
    worklet: { destination: string; credentials: string } | null = null,
    /** A module another imports: the importer's URL, its referrer, and the
     *  referrer policy the importer's response set, if any, which its own
     *  `referrerpolicy` gives way to; or one a link preloads, with the
     *  `integrity` its body is held to. */
    imported: {
      referrer?: string;
      policy: string;
      integrity?: string;
    } | null = null,
    /** Whether the module at this URL came, where the realm's map has it: a
     *  script held to the document's policies takes it from there, with no
     *  request, and an empty text, which nothing runs. */
    mapped: Promise<boolean> | null = null,
  ): Promise<{
    text: string;
    muted: boolean;
    policy: string;
    url: string;
  } | null> {
    const origin = this.host.origin;
    const metadata = element?.attribs.integrity ?? imported?.integrity ?? '';
    // a module imported is fetched with its graph's root's CORS setting
    // (HTML's "descendant script fetch options")
    const set = corsSetting((element ?? referring)?.attribs.crossorigin);
    const mode = worklet
      ? worklet.credentials === 'include'
        ? 'use-credentials'
        : 'anonymous'
      : module
        ? (set ?? 'anonymous')
        : set;
    const cors = mode ? { origin, mode } : undefined;
    // asked for as this document's, which a sandbox's is of no origin, and
    // a frame's is the frame's and not the page's
    const asker = {
      client: this.host.url,
      ...(/^about:/i.test(this.host.url) && { clientOrigin: origin }),
      ...(this.host.sandbox & SB_ORIGIN && { opaqueOrigin: true }),
      // a worklet's module is no `script` to the server (`Sec-Fetch-Dest`)
      ...(worklet && { destination: worklet.destination }),
      ...(worklet?.credentials === 'omit' && { omitCredentials: true }),
      // under what its importer's response said, its element's referrer
      // policy, or its document's
      referrerPolicy:
        imported?.policy ||
        referrerPolicyOf(referring?.attribs.referrerpolicy) ||
        this.host.documentReferrerPolicy(),
      ...(imported?.referrer && { referrer: imported.referrer }),
      ...(this._options.clientHints && {
        clientHints: (to: string) => this.host.clientHintsFor(to),
      }),
    };
    // sent securely where the document's policies upgrade its insecure
    // requests (Upgrade Insecure Requests, 4.1)
    this.host.cspScan(element);
    const sent = this.host.csp.upgrade(url);
    // held to the document's policies before it is asked for, and where it
    // landed after (CSP 3, 4.1.2 and 4.1.3): a module's imports by the nonce
    // of the script they are imported from, and as no parser's
    const csp: CspRequest = {
      url: sent,
      destination:
        worklet?.destination ??
        (type === 'javascript' ? 'script' : type === 'css' ? 'style' : type),
      nonce:
        element || referring ? this.host.nonceOf((element ?? referring)!) : '',
      integrity: metadata,
      parserInserted: !!element && !!parserDocumentOf(element),
    };
    if (!this.host.csp.request(csp, element)) return null;
    // and to its integrity policies, which a script with no metadata to
    // check, or that cannot be checked, violates (SRI 2)
    if (
      csp.destination === 'script' &&
      (this.host.integrityPolicy || this.host.integrityPolicyReportOnly) &&
      this.host.integrityBlocked(
        sent,
        'script',
        cors ? 'cors' : 'no-cors',
        csp.integrity ?? '',
      )
    ) {
      return null;
    }
    // one the map has is taken from there, but where this script names other
    // integrity than its body was held to: a policy may have let the script
    // through by it, so the body is asked for and held to it (WPT's
    // script-src-strict_dynamic_modulepreload_integrity_mismatch)
    if (mapped && (!metadata || this._verified.get(url) === metadata)) {
      return (await mapped)
        ? { text: '', muted: false, policy: '', url }
        : null;
    }
    // and at each hop a redirect makes, before it is asked for
    const nextHop = this.host.csp.policies.length
      ? (to: string) => {
          const upgraded = this.host.csp.upgrade(to);
          return this.host.csp.request(csp, element, [upgraded])
            ? upgraded
            : null;
        }
      : undefined;
    const accepts = acceptSignature(metadata);
    const loaded = await this._options
      .load(
        sent,
        element,
        cors,
        type === 'javascript' ? undefined : type,
        {
          ...asker,
          ...(nextHop && { nextHop }),
          ...(accepts && { acceptSignature: accepts }),
        },
        // named as it is prepared (HTML 4.12.1.1, step 21): a `charset` set
        // after that is no part of its fetch
        element
          ? (encodingOf(element.attribs.charset ?? '') ??
              this.host.documentEncodingOf(element))
          : undefined,
      )
      .catch(() => null);
    const through = laterHops(sent, loaded);
    if (through.length && !this.host.csp.request(csp, element, through)) {
      return null;
    }
    const judged = judgeScript(loaded, sent, origin, mode, module, type);
    if (!judged) return null;
    // a `data:` URL says what it is itself, with no response to
    if (
      (type === 'css' || type === 'json') &&
      /^data:/i.test(sent) &&
      !moduleTypeAllows(readDataUrl(sent)?.type ?? '', type)
    ) {
      return null;
    }
    // a body that is not what its element's `integrity` says is a network
    // error (SRI 3.3.5), as is one that cannot be checked, another origin's
    // with no CORS; a script's that is is reported by hash where a policy
    // asks (CSP 3, "potentially report hash")
    if (metadata && !integrityMatches(metadata, judged.text, !judged.muted)) {
      return null;
    }
    // or that no key its `integrity` names signed
    const keys = integrityKeys(metadata);
    if (keys.length) {
      const signed =
        judged.muted || !loaded || typeof loaded === 'string'
          ? null
          : await signedKeys({
              headers: loaded.headers ?? [],
              status: 200,
              method: 'GET',
              url: loaded.url ?? sent,
            });
      if (!keys.some((key) => signed?.includes(key))) return null;
    }
    // nor is one that is not what its own response says it is
    // (`Unencoded-Digest`), where the page may know what it holds
    const digests =
      judged.muted || !loaded || typeof loaded === 'string'
        ? null
        : unencodedDigests(loaded.headers);
    const body =
      (loaded && typeof loaded !== 'string' && loaded.bytes) || judged.text;
    if (digests && !unencodedDigestHolds(digests, body)) return null;
    if (metadata && module) this._verified.set(url, metadata);
    if (csp.destination === 'script' && this.host.csp.policies.length) {
      this.host.csp.reportHash(sent, judged.text, judged.muted);
    }
    // a module's response may set what its own imports are fetched under
    // (HTML's "create a JavaScript module script")
    const headers =
      loaded && typeof loaded !== 'string' ? loaded.headers : undefined;
    const policy = module && headers ? referrerPolicyOfHeaders(headers) : '';
    // and its base URL, where its response landed
    const landed = (loaded && typeof loaded !== 'string' && loaded.url) || sent;
    return { ...judged, policy, url: landed };
  }

  /** Whether the document was aborted before it completely loaded, by a
   *  navigation of its frame to another document (HTML 7.4.2.2, "navigate":
   *  "abort a document and its descendants"): it tells no `load`, in its
   *  window or at its frame. */
  private _aborted = false;
  /** A navigation of this document's frame to another document began: one
   *  not completely loaded yet is aborted, and loads no further. */
  abortLoad(): void {
    if (this._ready !== 'complete') this._aborted = true;
  }

  private _advance(state: 'interactive' | 'complete'): void {
    if (this._disposed || (state === 'complete' && this._aborted)) return;
    this._ready = state;
    const framed = state === 'complete' && !!this._link;
    this.engine.call('__ready', [state, framed]);
    // a frame's document loaded: the frame's `load`, in the page, and then
    // the document's `pageshow`, as every browser tells the two, both before
    // the page's own `load` the frame held (`frameLoaded`); the frame is
    // completely loaded only after its `pageshow` (HTML 8.4.1)
    if (framed && this._link) {
      this._link.parent.host.frameLoaded(this._link.frame, () => {
        if (!this._disposed) this.engine.call('__shown', null);
      });
    }
  }
}

/** Where an inline script's text starts in its document, which the parser
 *  noted as it met it, or null for one a script made. */
function inlineAt(element: Element): { line: number; column: number } | null {
  const at = sourcePositionOf(element);
  return at && { line: at.contentLine, column: at.contentColumn };
}

/** An address that matches `about:blank` (HTML 2.4.2): with a query or a
 *  fragment as much as without. */
const ABOUT_BLANK = /^about:blank(?:[?#]|$)/i;

/** An address's origin, as a realm's is held to. */
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return 'null';
  }
}

/** No sheet adopted: one array, so that a page that adopts none renders
 *  nothing again. */
export const NO_SHEETS: string[] = [];

/** A result's description, as the page's realm wrote it (`previewOf`):
 *  only a type, a line and an id are read, and nothing else of it. */
function valueOf(raw: unknown): ConsoleValue {
  const p = (raw ?? {}) as { t?: unknown; s?: unknown; id?: unknown };
  return {
    type: String(p.t ?? 'undefined'),
    text: String(p.s ?? ''),
    ...(typeof p.id === 'number' && { id: p.id }),
  };
}

function consoleValue(json: string): ConsoleValue | null {
  try {
    return valueOf(JSON.parse(json));
  } catch {
    return null;
  }
}

/** The addresses a script came by after the one asked for: those its
 *  redirects went through, and where it landed. */
function laterHops(asked: string, loaded: LoadedScript | null): string[] {
  if (!loaded || typeof loaded === 'string') return [];
  const final = loaded.url ?? asked;
  if (loaded.redirects?.length) return [...loaded.redirects.slice(1), final];
  return final === asked ? [] : [final];
}

/** Whether a script's `src`, as the host resolved it, is no URL at all: an
 *  absolute URL is what the host hands on where it parses. */
function unparseable(src: string): boolean {
  try {
    new URL(src);
    return false;
  } catch {
    // relative where the document had no base to resolve it against
    return /^[a-z][a-z0-9+.-]*:/i.test(src);
  }
}
