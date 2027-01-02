// One tab's page: its documents, loaded and drawn. The browser runs one of
// these in a process of its own for each tab, through core's `<Frame>`
// (browser.tsx), so a page that throws, wedges its event loop or grows
// without bound costs its own tab and nothing else — the tab shows what
// happened and offers to reload, and the strip, the toolbar and every other
// tab carry on. On a backend with no way to show a pane the same component
// runs in the browser's own process instead.
//
// Everything a page needs lives here and nothing the tab strip does: the
// document and its resources come through this process's own network layer,
// `<Html>` draws them, and the status bubble — a hovered link, a notice, a
// count of resources still in flight — is drawn here, because it sits over
// the page and a host can draw nothing over a pane.
//
// A page's scripts run here too where the browser's switch says so for its
// site (`scripts`): `<Html scripts>` is the engine, one `node:vm` context a
// document over `<Html>`'s DOM, and this hands it the browser's seams — its
// network, its history, its title and its chords. The process is what
// bounds it: a page that runs away is stopped by a timeout and says so in
// the bubble, and one that grows without bound costs this tab.
//
// The tab's history is here too: one `HtmlSessionHistory` a tab, handed to
// every document the tab shows, so a page's `pushState` and its own Back are
// entries of the same history the toolbar's Back and Forward step through.
// A document whose scripts run takes its place in it as they start, and
// writes its own entries; one shown with JavaScript off is shown to it here
// (`show`), and its fragments are kept here (`fragment`). Which document
// is shown follows from it: a step to another document's entry shows the
// document again as it was left where the session kept it (its
// back-forward cache), else the document's source the tab still has, or
// asks the browser to load it again. Each document is an `<Html>` of its
// own, and those the session keeps stay mounted, hidden, their requests
// held until they are shown again.
//
// Its cookies and its storage are the profile's (`profile.ts`): this
// process opens the database every tab's shares, sends and stores its
// requests' cookies through a jar over it, and hands a page's scripts the
// same jar for `document.cookie` and the database for `localStorage`,
// IndexedDB and — kept by the tab's key — `sessionStorage`.
//
// What crosses the boundary is small on purpose. In: what to load and how
// it comes into the history, a step to take in it, the zoom, whether
// scripts run — numbers, strings and a flag, so a browser re-render that
// changed none of them sends nothing. Out, through callbacks that arrive as
// one-way messages: the history as it stands, which the browser draws its
// toolbar from, a document's title and icon, a link followed or a form
// submitted — which is a link with, for a POST, a body — and a document to
// load again. The documents are this process's, kept by the id the browser
// gave the navigation that loaded each one.
//
// So are the tab's developer tools (`devtools/`), docked under its
// documents, since this is where the document is: the browser says whether
// they are open and which panel it asked for, and hears when the page's
// own menu opens them or their own button closes them. What the tab's
// pages write to their console is kept here from the start, so tools
// opened later show it.
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ReactElement } from 'react';
import * as DomUtils from 'domutils';
import {
  ContextMenu,
  canPlayMediaType,
  isFramed,
  matchesShortcut,
  useAccelerator,
  useApp,
  useClipboard,
  useSupports,
} from 'react-x11';
import type {
  DrawnNode,
  KeyboardEvent as X11KeyboardEvent,
  MenuItem,
  MouseEvent as X11MouseEvent,
  ScrollableNode,
  WheelEvent as X11WheelEvent,
} from 'react-x11';
import {
  XK_DOWN,
  XK_END,
  XK_ESCAPE,
  XK_HOME,
  XK_PAGE_DOWN,
  XK_PAGE_UP,
  XK_SPACE,
  XK_UP,
} from 'react-x11/keysyms';

import {
  CookieJar,
  Html,
  HtmlNetwork,
  HtmlServiceWorkers,
  HtmlSessionHistory,
  NetworkError,
  canPlayMedia,
  coreMediaDevices,
  fakeMediaDevices,
  decodeText as decode,
  dispositionOf,
  downloadName,
  downloadSource,
  isXmlType,
  linkTarget,
  navigableFor,
  preloadHtmlScripts,
  publicSuffixList,
  readHtmlFiles,
  schemeOf,
  htmlTextDecoder,
  readyFor,
  sniffCharset,
  sniffDocumentEncoding,
  sniffXmlEncoding,
  threadTransport,
  useHtmlClipboard,
  useHtmlNotifications,
  useHtmlHandle,
  videoSource,
  gpuWebGL,
  dawnWebGPU,
  onnxWebNN,
} from '../../src/html/index.js';
import type {
  HtmlDocumentHop,
  Document,
  DocumentResponse,
  Element,
  FormSubmission,
  HtmlDownloadRequest,
  HtmlNotifications,
  HtmlPermissions,
  HtmlPermissionState,
  HtmlDownloadSource,
  HtmlDrop,
  HtmlPickFiles,
  HtmlPopup,
  HtmlPopups,
  HtmlScripts,
  HtmlSessionEntry,
  PostData,
  ResourceRequest,
  ResourceResult,
  ViewportOverflow,
} from '../../src/html/index.js';
import {
  MOST_PDF,
  drawsItself,
  kindOf,
  readAll,
  readJson,
  readXml,
} from './documents.js';
import type { Viewer } from './documents.js';
import { decodeIcon, iconCandidates } from './favicon.js';
import { saveDownload } from './downloads.js';
import type { DownloadState } from './downloads.js';
import { openProfile } from './profile.js';
import { unanswered } from './permissions.js';
import { shortcuts } from './keys.js';
import type { Command } from './keys.js';
import type { TabIcon } from './favicon.js';
import { PopupWindow, PopupWindows } from './popup-window.js';
import { Dock, Highlight } from './devtools/dock.js';
import { RenderOverlay } from './devtools/render-overlay.js';
import { RenderProbe } from './devtools/render-probe.js';
import { ConsoleLog, Inspection, levelOf } from './devtools/model.js';
import { NetworkLog } from './devtools/network-log.js';
import type { DevtoolsPanel, DockSide } from './devtools/model.js';
import { HOST_RULES_ENV, HOST_RULES_SETUP } from './host-rules.js';
import { PageAgent } from './remote/agent.js';
import type { AgentPage } from './remote/agent.js';
import { NO_EMULATION, emulatedDevices } from './emulation.js';
import type { Emulation } from './emulation.js';
import { NetworkTap } from './remote/network.js';
import {
  BLANK,
  HISTORY,
  HOME,
  blankPage,
  errorPage,
  fileName,
  homePage,
  imagePage,
  textPage,
} from './pages.js';

/** The keys a scroll pane moves its offset down or up with (core's
 *  `Scrollable.defaultKeyDown`). */
/** The GL a page's WebGL contexts draw through, where this machine has one:
 *  none, and they draw nothing. */
const GPU_WEBGL = (await gpuWebGL()) ?? undefined;
/** What a page's `navigator.gpu` runs on: Dawn, where the `webgpu` package is
 *  installed and `BROWSER_WEBGPU` is not `0`; none, and a page has no
 *  `navigator.gpu`. */
const GPU_WEBGPU =
  process.env.BROWSER_WEBGPU === '0'
    ? undefined
    : ((await dawnWebGPU()) ?? undefined);
/** What a page's `navigator.ml` runs on: ONNX Runtime, where the
 *  `onnxruntime-node` package is installed and `BROWSER_WEBNN` is not `0`;
 *  none, and a page has no `navigator.ml`. Nothing of it is loaded until a
 *  page makes a context. */
const CPU_WEBNN =
  process.env.BROWSER_WEBNN === '0'
    ? undefined
    : ((await onnxWebNN()) ?? undefined);

const VERTICAL_SCROLL_KEYS = new Set<number>([
  XK_UP,
  XK_DOWN,
  XK_PAGE_UP,
  XK_PAGE_DOWN,
  XK_HOME,
  XK_END,
  XK_SPACE,
]);

/** The developer tools' panels, loaded the first time a tab opens them:
 *  a tab that never does loads none of what they are made of. */
const DevTools = lazy(() => import('./devtools/index.js'));

/** What shows a document `<Html>` does not, loaded the first time a tab
 *  shows one. */
const DocumentViewer = lazy(() => import('./viewers.js'));

/** How many downloads may wait for the user to say where they go, before a
 *  page asking for more is refused: each is a dialog of its own. */
const MOST_UNPLACED = 4;

/** What a secondary press was on, which the page's menu is about. */
interface MenuTarget {
  /** The link under it. */
  href: string | null;
  /** The element under it, which Inspect opens the tools on. */
  element: Element | null;
  /** The document's selected text, which Copy copies. */
  selected: string;
  /** The document's node, which Select All selects all of. */
  surface: DrawnNode | null;
}

/** The kinds of node a field's widget is, whose own menu a press on one
 *  opens. */
const FIELDS = new Set(['textinput', 'textarea']);

/** The schemes a link may take this browser to. */
const OPENS = /^(?:https?|file|data|about|view-source):/i;

/**
 * What this browser says it is, to servers and to a page's scripts: the
 * machine it runs on, as Chrome names it in its reduced user agent — macOS
 * as 10.15.7 and Windows as NT 10.0, whatever the version. A page offers
 * what runs where the reader is: a Mac's reader of diabrowser.com was asked
 * to join a waitlist for Linux. `navigator.platform` is the one this names
 * (`<Html scripts>`).
 */
export const DEFAULT_USER_AGENT = `Mozilla/5.0 (${
  process.platform === 'darwin'
    ? 'Macintosh; Intel Mac OS X 10_15_7'
    : process.platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : 'X11; Linux x86_64'
}) react-x11-components/0.9 (example browser; +https://github.com/sidorares/react-x11-components)`;

/** The profile this process keeps its cookies and storage in, where the
 *  browser has one and the runtime has SQLite. */
const profile = await openProfile();

/** What a user said with no profile to keep it in: this tab's alone. */
const unkeptPermissions = new Map<string, HtmlPermissionState>();

/** What a remote debugging client set (`Browser.setPermission`), over what
 *  the profile says: a test's, for this tab's process alone. */
const remotePermissions = new Map<string, HtmlPermissionState>();

/** The browser's `--use-fake-device-for-media-stream` and
 *  `--use-fake-ui-for-media-stream`, as Chrome takes them: a camera drawing
 *  a test pattern, a microphone playing a tone and a screen in place of the
 *  machine's, and their permission prompts answered yes without a bar. */
const FAKE_MEDIA = process.env.BROWSER_FAKE_MEDIA === '1';
const FAKE_MEDIA_UI = process.env.BROWSER_FAKE_MEDIA_UI === '1';
const MEDIA_PERMISSIONS = new Set(['camera', 'microphone', 'display-capture']);

/** Where a permission stands for an origin, for a page's `navigator.permissions`
 *  and for what guards a feature: asked often, and read from the profile, where
 *  another tab's process may have just kept an answer. */
function sitePermission(name: string, origin: string): HtmlPermissionState {
  return (
    remotePermissions.get(`${origin} ${name}`) ??
    profile?.permissions.get(origin, name) ??
    unkeptPermissions.get(`${origin} ${name}`) ??
    unanswered(name, origin)
  );
}

/** The cookies every tab shares, through the profile; the Public Suffix
 *  List where the optional `tldts` is installed. */
const cookies = new CookieJar({ store: profile?.cookies });
void publicSuffixList().then((list) => {
  if (list) cookies.publicSuffix = list;
});

/** The service workers of the pages this process shows, whose registrations
 *  and scripts every tab shares through the profile, each tab running its
 *  own thread of a worker. */
const serviceWorkers = new HtmlServiceWorkers({
  store: profile?.serviceWorkers ?? undefined,
});

/** What a remote debugging client watches of this process's requests, and
 *  holds (`remote/network.ts`): nothing, and a check, until one does. */
const networkTap = new NetworkTap();

/** One process's network: a tab's own memory, where each tab is a process,
 *  over the profile's HTTP cache, which every tab shares and the next run
 *  finds, and the profile's cookies. `BROWSER_DEBUG=1` logs every request
 *  and what came of it — `cached` for one the cache answered, `revalidated`
 *  for a 304. */
const network = new HtmlNetwork({
  // `--host-resolver-rules`, on the threads that resolve this process's
  // names as much as in it (`host-rules.ts`)
  ...(process.env[HOST_RULES_ENV] && { threadSetup: HOST_RULES_SETUP }),
  // the default; the component sets it from `props.userAgent`, Develop ›
  // User Agent, before each load, so a switch takes on the next navigation
  userAgent: DEFAULT_USER_AGENT,
  cookies,
  httpCache: profile?.httpCache ?? undefined,
  storage: profile?.storage,
  serviceWorkers,
  // on a thread of its own: a page that keeps this one busy laying itself
  // out and running its scripts holds back no download — the 2.3 MB
  // script a playground's frame on joshwcomeau.com waits for came in
  // 2.5 s here and 0.27 s there
  fetch: networkTap.wrap(
    threadTransport(
      process.env[HOST_RULES_ENV] ? { setup: HOST_RULES_SETUP } : {},
    ),
  ),
  log: process.env.BROWSER_DEBUG
    ? (...parts) => console.error('[browser]', ...parts)
    : undefined,
});
/** What a page's synchronous XMLHttpRequests are made through. */
const SYNC_NETWORK = network.syncNetwork();

/** How long a page's own code may run in a task before it is stopped. */
const SCRIPT_TIMEOUT_MS = 10_000;

/** Where a followed link goes: this tab, a new one, or one behind this. */
export type LinkTarget = 'here' | 'tab' | 'background';

/**
 * How a navigation's document comes into the tab's history:
 *
 *  - `push`: a new entry, the browser's own — an address typed, a tab
 *    opened.
 *  - `page`: as the page planned it, the navigation its scripts started —
 *    a push or a replace — and a push where none ran: a link, a form,
 *    `location`.
 *  - `reload`: the current entry again, from the toolbar; `pageReload` the
 *    same from the page's own `location.reload()`, which planned it.
 *  - `traverse`: the entry `key`, a step back or forward to a document the
 *    page no longer has.
 */
export type LoadHow = 'push' | 'page' | 'reload' | 'pageReload' | 'traverse';

/** One entry of a tab's history as the page tells the browser of it
 *  (`onHistory`). */
export interface HistoryEntry {
  /** The session's id for it, which no other entry has. */
  id: string;
  /** Its key, which a replace keeps. */
  key: string;
  url: string;
  /** The document it is an entry of, by the id of the navigation that
   *  loaded it, or 0 for one nothing has loaded yet. */
  doc: number;
}

/** A tab's history: its entries, and which is shown. */
export interface History {
  entries: HistoryEntry[];
  index: number;
}

/** What the browser tells a tab's page, and hears back. */
export interface PageProps {
  /** The navigation to load, until its document has all arrived — its id
   *  becomes the document's — or 0. */
  loadSeq: number;
  loadUrl: string;
  /** How it comes into the history, and for a traversal the entry's key. */
  loadHow: LoadHow;
  loadKey: string;
  /** Past the cache: a reload with Shift. */
  loadFresh: boolean;
  /** The form data to POST, where the navigation is a form's POST — or a
   *  reload of the page one answered. */
  loadPost: PostData | null;
  /** A step to take in the history, once for each `stepSeq`: `stepDelta`
   *  entries back or forward, or with `stepUrl`, to that fragment of the
   *  document shown. */
  stepSeq: number;
  stepDelta: number;
  stepUrl: string;
  /** The tab's history as the browser last heard it (`History`, as JSON):
   *  what a page process new to the tab — its last one having ended —
   *  starts from. Read once. */
  history: string;
  /** The tab's key, which its `sessionStorage` is kept by across a
   *  restart. A prop rather than the process's environment, so a process
   *  started before its tab was known — the browser's spare — can be any
   *  tab's. */
  tabKey: string;
  /** Whether the tab is out of sight: behind another tab, so its documents
   *  are hidden (`document.visibilityState`, `visibilitychange`). */
  hidden?: boolean;
  zoom: number;
  /** Whether the page's scripts run: the browser's switch, for the site
   *  the page is from. Read as a document is made; the browser reloads the
   *  page when it changes. */
  scripts: boolean;
  /** The User-Agent to send and to name as `navigator.userAgent`, from
   *  Develop › User Agent, or `null`/absent for the default. The network takes it
   *  for its next request and `navigator` as the next document's scripts
   *  start, so the browser reloads the page when it changes. */
  userAgent?: string | null;
  /** The developer tools: whether they are open under the page, the panel
   *  the browser asked for last, whether that ask was to choose an element
   *  in the page, and a count of its asks — each new one shows its panel. */
  devtools: boolean;
  devtoolsPanel: DevtoolsPanel;
  devtoolsPick: boolean;
  devtoolsAsk: number;
  /** The side of the page they are docked on: the browser's, for every
   *  tab. */
  devtoolsDock: DockSide;
  /** The page's Inspect opened the tools, or their own button closed them. */
  onDevtools(open: boolean): void;
  /** Their strip moved them to another side. */
  onDevtoolsDock(side: DockSide): void;
  /** A navigation's document started to arrive. `posted` when it is the
   *  answer to a POST — not to the GET a redirect after one turned it into
   *  — so a reload sends the POST again; `failed` when it is the browser's
   *  own page saying none could be shown. */
  onCommit(
    seq: number,
    url: string,
    title: string | null,
    posted: boolean,
    failed: boolean,
  ): void;
  /** …and all of it has. */
  onFinish(seq: number): void;
  /** The history changed (`History`, as JSON): a document shown, a page's
   *  `pushState`, a step back. The address bar and Back and Forward
   *  follow it. */
  onHistory(history: string): void;
  /** A document's title or icon, as the page learns them; `undefined` is
   *  "no news". */
  onMeta(
    doc: number,
    title: string | null | undefined,
    icon: TabIcon | null | undefined,
  ): void;
  /** A link followed, or a form submitted: with `post`, a POST of it. */
  onLink(url: string, target: LinkTarget, post: PostData | null): void;
  /** A file input asked for files. A pane has no AppKit to show a panel
   *  from, so the browser shows the dialog, and what was chosen comes back
   *  as `picked`, under `id`. */
  onPickFiles(id: number, multiple: boolean, accept: string[]): void;
  /** A page asks its user something, which the browser puts to them. */
  onAskPermission(id: number, origin: string, name: string): void;
  /** The last answer to `onAskPermission`, where the user gave one. */
  permissionAnswer?: { id: number; state: HtmlPermissionState | null } | null;
  /** What moved in the profile, for every tab's pages to hear. */
  permissionsMoved?: {
    n: number;
    origin: string;
    names: string[];
    /** Whether the user let the origin ask again. */
    forgot?: boolean;
  } | null;
  /** Let this page's origin ask again. */
  onForgetPermissions(origin: string): void;
  /** Its notification was clicked: show the tab. */
  onBringForward(): void;
  /** A download wants a place. A pane has no AppKit to show a panel from,
   *  so the browser shows the save dialog, starting on `name`, and where the
   *  user said comes back as `savePath`, under `id`. */
  onSaveFile(id: string, name: string): void;
  /** The last answer to `onSaveFile`: the path chosen, or null where the
   *  dialog was dismissed. */
  savePath?: { id: string; path: string | null } | null;
  /** A download's news: the browser draws its shelf from it. */
  onDownloadState(state: DownloadState): void;
  /** The downloads the shelf asked to have stopped, by id. */
  cancelDownloads?: readonly string[];
  /** The last answer to `onPickFiles`: paths, or null where it was
   *  cancelled. */
  picked?: { id: number; paths: string[] | null } | null;
  /** What another application is dragging over the page, or has dropped on
   *  it: a pane has no window for one to land on, so the browser takes it
   *  and says so here. Positions are the pane's own. */
  dropped?: (HtmlDrop & { phase: 'over' | 'drop' }) | { phase: 'leave' } | null;
  /** An entry wants its document loaded, which this process does not have:
   *  a step to one it let go, the page's own reload, or the entry shown
   *  after a crash. `doc` is the document it was, whose POST to send. */
  onLoad(url: string, how: LoadHow, key: string, doc: number): void;
  /** One of the browser's own chords, pressed while this page had the key
   *  (`keys.ts`). */
  onCommand(command: Command): void;
  /** The window a page opened that this page is, in a `<popup>` of the
   *  process of the tab that opened it (`popup-window.tsx`). */
  popup?: HtmlPopup;
  /** The tab's id as a remote debugging target, where the browser was
   *  started with `--remote-debugging-port`: the page then runs an agent
   *  (`remote/agent.ts`) and says where it listens with `onDebugPort`. */
  remoteDebugging?: string | null;
  onDebugPort?(port: number): void;
  /** And the windows of that tab, which a page in one of them adds to. */
  windows?: PopupWindows;
}

/** What a page is drawn with where no remote debugging client emulates
 *  anything. */

/** The navigation number of the `about:blank` a window opened with, which no
 *  load made. */
const OPENED_SEQ = -1;

/** The document of a window a page opened, as it opens. */
const OPENED_DOC: Doc = {
  source: '',
  partial: false,
  baseUrl: 'about:blank',
  url: 'about:blank',
};

/** What it shows, which `<Html scripts>` made as `window.open` was called,
 *  and which no session has: number 0 is no entry's. */
const OPENED_VIEWS: Views = {
  views: [
    {
      n: 0,
      seq: OPENED_SEQ,
      url: 'about:blank',
      scripted: true,
      zoom: 1,
      number: 0,
    },
  ],
  shown: 0,
};

/** What `<Html>` is given for one document. */
interface Doc {
  source: string;
  /** More source may still arrive — the document is streaming. */
  partial: boolean;
  charset?: string;
  /** What it was served as, where that may be XML. */
  contentType?: string;
  /** What its relative URLs resolve against; null for the browser's own
   *  pages, which name only absolute ones. */
  baseUrl: string | null;
  /** Where it was loaded from, where a redirect ended. */
  url: string;
  /** What shows it where `<Html>` does not (`viewers.tsx`), and what to call
   *  it where it is saved from there. */
  viewer?: Viewer;
  filename?: string;
  /** Its response's headers, for what it says of itself to its engine. */
  headers?: [string, string][];
  /** The responses that redirected it here, which count as much. */
  redirects?: HtmlDocumentHop[];
  /** It came from a prefetch (`HtmlScripts.prefetched`). */
  prefetched?: boolean;
}

/** How many documents a tab keeps to show again as they were left, its
 *  session's back-forward cache (`backForwardCache`): as many as Chrome
 *  keeps on the desktop. */
const BFCACHE = 6;

/** A document the tab shows, or keeps to show again as it was left: each
 *  an `<Html>` of its own. */
interface View {
  /** Counts the documents shown, each an `<Html>` of its own. */
  n: number;
  /** Which, by the navigation that loaded it. */
  seq: number;
  /** The address it is shown at: where it was loaded, or the entry a step
   *  went to. */
  url: string;
  /** Whether its scripts run, which is whether its engine keeps its
   *  entries or this process does. */
  scripted: boolean;
  zoom: number;
  /** Its number in the tab's session (`HtmlSessionEntry.document`), once
   *  it has come into it: as its scripts start, or as it is shown to the
   *  session where none run (`show`). */
  number?: number;
  /** What it asks of the pane that scrolls it, once it has been laid out. */
  overflow?: ViewportOverflow;
  /** Its response's headers (`Doc.headers`). */
  headers?: [string, string][];
  /** The responses that redirected it here (`Doc.redirects`). */
  redirects?: HtmlDocumentHop[];
  /** It came from a prefetch (`HtmlScripts.prefetched`). */
  prefetched?: boolean;
}

/** The documents the tab has an `<Html>` for, and which of them is shown. */
interface Views {
  views: readonly View[];
  shown: number;
}

/**
 * What the tab shows once its session changed — the WPT runner's `follow`
 * (`scripts/conformance/testharness.tsx`): the document shown came into
 * the session under a number of its own once its `<Html>` is in; a step
 * to a document the session keeps shows that one again; and a document
 * neither shown, current nor kept goes. One on its way in stays shown,
 * and the one it will take the place of stays mounted until it is in, so
 * that it is told where it goes — and kept, where it may be — as it goes.
 */
function follow(
  state: Views,
  session: HtmlSessionHistory,
  mounted: ReadonlySet<number>,
): Views {
  const entry = session.current;
  if (!entry) return state;
  let views = state.views;
  const arriving = (v: View) => !mounted.has(v.n) || v.number === undefined;
  // the current entry's document, where no view has its number, is the
  // one in last that has none
  if (!views.some((v) => v.number === entry.document)) {
    const fresh = [...views]
      .reverse()
      .find((v) => v.number === undefined && mounted.has(v.n));
    if (fresh) {
      views = views.map((v) =>
        v === fresh ? { ...v, number: entry.document } : v,
      );
    }
  }
  const newest = (number: number | undefined) =>
    [...views].reverse().find((v) => v.number === number && mounted.has(v.n))
      ?.n;
  const shownView = views.find((v) => v.n === state.shown);
  const shown =
    shownView && arriving(shownView)
      ? state.shown
      : (newest(entry.document) ?? state.shown);
  const kept = new Set(session.kept);
  views = views.filter(
    (v) =>
      v.n === shown ||
      arriving(v) ||
      ((v.number === entry.document || kept.has(v.number!)) &&
        v.n === newest(v.number)),
  );
  const same =
    views.length === state.views.length &&
    views.every((v, i) => v === state.views[i]);
  return same && shown === state.shown
    ? state
    : { views: same ? state.views : views, shown };
}

/**
 * One document's requests. They go out while it is shown, and while the
 * tab keeps it hidden in the back-forward cache nothing new does: what
 * `<Html>` asks for waits to be shown again, and so does what the page's
 * scripts ask for — its workers', since nothing of the page's own runs
 * while it is kept. What `<Html>` had waiting for the network's pacing as
 * it was kept is stopped, and asked for again once it is shown; what was
 * on the wire already finishes into the network's cache, which every
 * document shares, so it is not cut, and is handed over once the document
 * is shown — where the cache may keep it, and asked for again where not.
 * The page's own requests from before it was kept, its `pagehide` beacon
 * among them, finish too: what a page was promised cannot be asked for
 * again on its behalf, and the answer waits for it in its frozen engine.
 * `drop()` lets whatever waits go, as the document does.
 */
class DocumentRequests {
  /** What `<Html>` asked for and has not had yet, waiting or on its way:
   *  the status bubble's count, while the document is the one shown. */
  pending = 0;
  private held = false;
  private gone = false;
  private controller = new AbortController();
  private waiting: (() => void)[] = [];
  /** Told each time `pending` moves. */
  private readonly counted: () => void;

  constructor(counted: () => void) {
    this.counted = counted;
  }

  /** Whether the tab keeps the document hidden. */
  hold(held: boolean): void {
    if (this.gone || held === this.held) return;
    this.held = held;
    if (held) this.controller.abort();
    else {
      this.controller = new AbortController();
      this._wake();
    }
  }

  /** The document goes: what waits is declined, and what is on its way
   *  for `<Html>` is stopped. */
  drop(): void {
    if (this.gone) return;
    this.gone = true;
    this.controller.abort();
    this._wake();
  }

  /** A resource `<Html>` asked for, loaded with `load`. */
  async resource<T>(
    load: (signal: AbortSignal) => Promise<T | null>,
  ): Promise<T | null> {
    this._count(1);
    try {
      for (;;) {
        if (!(await this._shown())) return null;
        const signal = this.controller.signal;
        let got: T | null = null;
        try {
          got = await load(signal);
        } catch (error) {
          if (!signal.aborted) throw error;
        }
        // stopped as the document was kept: asked for again once shown
        if (!signal.aborted || this.gone) return got;
      }
    } finally {
      this._count(-1);
    }
  }

  /** A request of the page's scripts', sent with `send` once the document
   *  is shown. */
  async page<T>(send: () => Promise<T>): Promise<T> {
    if (!(await this._shown())) throw new Error('The document is gone.');
    return send();
  }

  /** Once the document is shown, or gone: whether it is shown. */
  private async _shown(): Promise<boolean> {
    while (this.held && !this.gone) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    return !this.gone;
  }

  private _wake(): void {
    for (const wake of this.waiting.splice(0)) wake();
  }

  private _count(by: number): void {
    this.pending += by;
    this.counted();
  }
}

/** Where to scroll the document shown once it is drawn: where an entry was
 *  left, its fragment, or the top. */
interface ScrollTarget {
  n: number;
  entry: string | null;
  fragment: boolean;
}

/** Whether this process can run a page's scripts, once it is known: the
 *  engine is loaded the first time a document would run them. */
let engine: boolean | null = null;
let engineAsked: Promise<boolean> | null = null;
function askEngine(): Promise<boolean> {
  engineAsked ??= preloadHtmlScripts().then((runs) => (engine = runs));
  return engineAsked;
}

/** A history the browser kept, as a session again, with the documents its
 *  entries were of by this process's number for each. */
function restored(json: string): {
  session: HtmlSessionHistory;
  seqOf: Map<number, number>;
} {
  let kept: History | null = null;
  try {
    kept = json ? (JSON.parse(json) as History) : null;
  } catch {
    kept = null;
  }
  const entries = kept?.entries ?? [];
  const session = new HtmlSessionHistory(
    {
      entries: entries.map((e) => ({
        url: e.url,
        key: e.key,
        id: e.id,
        document: e.doc || undefined,
      })),
      index: kept?.index,
    },
    { backForwardCache: BFCACHE },
  );
  const seqOf = new Map<number, number>();
  session.entries.forEach((e, i) => {
    if (entries[i].doc) seqOf.set(e.document, entries[i].doc);
  });
  return { session, seqOf };
}

/**
 * The pane watches its own resident memory. `--max-old-space-size` bounds
 * V8's heap and `--wasm-max-mem-pages` a page's wasm memory, but neither
 * counts ArrayBuffers, which a script can hold without end (`new
 * Uint8Array(128 << 20)` in a loop). Past the cap the pane ends itself and
 * the tab shows the crash-and-reload a page whose process died shows.
 *
 * The cap is those two bounds and `PANE_RSS_OVER_MB` past them, for the
 * ArrayBuffers and what the process is with no page at all — some 450 MB of
 * it on a Mac, a pane's libraries and the renderer — since resident memory
 * counts all of it. A fixed 2048 left a page some 100 MB past a full heap
 * and a full wasm memory, and unkernel.dev, a Linux kernel whose 512 MB of
 * guest memory the wasm bound holds, was ended loading.
 * `BROWSER_PANE_RSS_MB` sets the cap itself. Only in a real pane: under
 * `BROWSER_INLINE` the page shares the browser's process, where exiting
 * would take the whole browser, so `isFramed()` gates it.
 */
const PANE_RSS_OVER_MB = 2048;

/** The pane's cap: its heap's bound, its wasm memory's, and the rest. */
function paneRssLimitMb(): number {
  const set = Number(process.env.BROWSER_PANE_RSS_MB);
  if (set) return set;
  const flag = (name: string): number => {
    const arg = process.execArgv.find((a) => a.startsWith(`--${name}=`));
    return arg ? Number(arg.slice(name.length + 3)) || 0 : 0;
  };
  // the flags `browser.tsx` starts a pane with; a pane started with none of
  // them gets the old default's room
  const heap = flag('max-old-space-size') || 1024;
  const wasm = flag('wasm-max-mem-pages') / 16 || 512;
  return heap + wasm + PANE_RSS_OVER_MB;
}

if (isFramed()) {
  const limit = paneRssLimitMb() * 1024 * 1024;
  const watch = setInterval(() => {
    if (process.memoryUsage().rss > limit) {
      process.stderr.write(
        `browser pane: resident memory over ${Math.round(limit / 1048576)} MB; ending the tab.\n`,
      );
      process.exit(1);
    }
  }, 1000);
  (watch as { unref?: () => void }).unref?.();
}

export default function Page(props: PageProps): ReactElement {
  const { loadSeq, zoom } = props;
  // which tab's `sessionStorage` the profile keeps, before any document of
  // the tab runs: said again at every render, which changes nothing after
  // the first. In the browser's own process (`BROWSER_INLINE`) every tab
  // shares one profile, and its `sessionStorage` stays memory.
  if (isFramed()) profile?.forTab(props.tabKey || null);
  const cocoa = useSupports('nativeControls');
  // whether a page's `<video>` is handed to the platform's player, and
  // what that player says of a type's codecs (AV1 on a Mac with no AV1
  // decoder is a source to pass over for the next)
  const plays = useSupports('mediaPlayback');
  const app = useApp();
  const platformPlays = (type: string) => canPlayMediaType(app, type);
  const [docs, setDocs] = useState<ReadonlyMap<number, Doc>>(
    () => new Map(props.popup ? [[OPENED_SEQ, OPENED_DOC]] : []),
  );
  // the windows this tab's pages opened, drawn by the tab's: a window a popup
  // opened outlives the popup, as it does in a browser
  const [windows] = useState(() => props.windows ?? new PopupWindows());
  const opened = useSyncExternalStore(windows.watch, windows.list);
  const docsNow = useRef(docs);
  docsNow.current = docs;
  // The tab's history, and which navigation's document each of its
  // documents is: from what the browser kept, where this process is new to
  // a tab whose last one ended.
  const [{ session, seqOf }] = useState(() => restored(props.history));
  // The documents the tab has an `<Html>` for: the one shown, those the
  // session keeps to show again, and one on its way in with the one it
  // takes the place of. One state, changed only by updaters: the session
  // tells of a change a microtask on, which may be before React has drawn
  // a document just added.
  const [{ views, shown: shownN }, setViews] = useState<Views>(
    props.popup ? OPENED_VIEWS : { views: [], shown: 0 },
  );
  const shown = views.find((v) => v.n === shownN) ?? null;
  const shownNow = useRef(shown);
  shownNow.current = shown;
  // the documents whose `<Html>` is in: one that is may have come into the
  // session, as its scripts start
  const mounted = useRef(new Set<number>());
  const doc = shown?.seq ?? 0;
  const url = shown?.url ?? '';
  const page = docs.get(doc) ?? null;
  const viewer = page?.viewer ?? null;
  const tree = viewer?.kind === 'json' || viewer?.kind === 'xml';
  const handle = useHtmlHandle();
  const scroller = useRef<ScrollableNode | null>(null);
  // The Rendering panel's probe, which wraps nothing until a probe is on
  // (devtools/render-probe.ts); the node it watches is the document's,
  // reached through the handle's ref, which is `<Html>`'s internals and
  // the example's to reach
  const renderProbe = useMemo(
    () =>
      new RenderProbe(
        () => (handle.ref as { current?: unknown }).current ?? null,
      ),
    [],
  );
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // what a secondary press was on, which the context menu is about
  const [menuAt, setMenuAt] = useState<MenuTarget | null>(null);
  const clipboard = useClipboard();
  const pageClipboard = useHtmlClipboard();
  // the tab's developer tools: what they inspect, and what its pages wrote
  // to their console, kept from the start
  const [inspection] = useState(() => new Inspection());
  const [consoleLog] = useState(() => new ConsoleLog());
  // and what its network does while they are open, as a browser's tools
  // log it: what was asked before they opened is not there
  const [networkLog] = useState(() => new NetworkLog());
  // what the document shown has asked for and not had
  const [pending, setPending] = useState(0);
  /** Each document's requests, by its view, held while it is kept. */
  const requests = useRef(new Map<number, DocumentRequests>());
  const requestsOf = (n: number): DocumentRequests => {
    let made = requests.current.get(n);
    if (!made) {
      const own = new DocumentRequests(() => {
        if (shownNow.current?.n === n) setPending(own.pending);
      });
      made = own;
      requests.current.set(n, made);
    }
    return made;
  };
  /** What the browser was told of each document's title and icon. */
  const told = useRef(
    new Map<number, { title: string | null; icon: boolean }>(),
  );
  /** Where each entry of the history was scrolled to, by its id, for Back
   *  and Forward. */
  const scrolls = useRef(new Map<string, number>());
  const [scrollTarget, setScrollTarget] = useState<ScrollTarget | null>(null);
  const shows = useRef(0);
  // What the document asks of the pane that scrolls it, once laid out —
  // only down: the document is as wide as the pane, which never scrolls
  // across.
  const hidden = shown?.overflow?.y === 'hidden';
  // The latest callbacks, for the effects that outlive a render: across a
  // process they are stubs that may be new ones with every update.
  const live = useRef(props);
  live.current = props;
  // What the tab emulates (`emulation.ts`), which the devtools' Emulation
  // panel and a remote debugging client (`remote/agent.ts`) each change a
  // part of: the reader's colour scheme and motion, scripts off, another
  // user agent and scripts to run in each new document, a turned or folding
  // screen, and the devices a page asks. The scripts' switch and the agent
  // take on the next document, as the Develop menu's do; the rest at once.
  const [emulation, setEmulationState] = useState<Emulation>(NO_EMULATION);
  const emulationNow = useRef(emulation);
  emulationNow.current = emulation;
  const emulated = useRef(emulatedDevices(() => emulationNow.current)).current;
  const emulate = useRef((change: Partial<Emulation>) => {
    const before = emulationNow.current;
    const after = { ...before, ...change };
    // what a page reads at once, ahead of the render that draws it
    emulationNow.current = after;
    emulated.moved(before);
    setEmulationState(after);
  }).current;
  /** Whether a document loaded now runs its scripts. */
  const scriptsOn = () =>
    live.current.scripts && !emulationNow.current.scriptsDisabled;
  const agent = useRef<PageAgent | null>(null);

  // A pane that is a window of its own is sent the keys typed while the
  // pointer is over it, past the browser's handlers: the browser's chords
  // go back to it from here. Elsewhere the browser saw them first.
  const relay = useSupports('embedding') && isFramed();
  const chords = useMemo(() => shortcuts(cocoa ? 'Super' : 'Control'), [cocoa]);
  useAccelerator(
    chords.flatMap(([, shortcut]) => shortcut),
    (ev) => {
      const hit = chords.find(([, shortcut]) => matchesShortcut(ev, shortcut));
      if (hit) live.current.onCommand(hit[0]);
    },
    { enabled: relay },
  );

  const store = useCallback((id: number, next: Doc | null) => {
    setDocs((all) => {
      const out = new Map(all);
      if (next) out.set(id, next);
      else out.delete(id);
      return out;
    });
  }, []);

  /** The entry shown, where it is the document shown's: not while a
   *  document whose scripts run is on its way in, which its engine takes
   *  its place in the history for as they start. */
  const shownEntry = (): HtmlSessionEntry | null => {
    const current = session.current;
    const now = shownNow.current;
    return current && now?.number === current.document ? current : null;
  };

  /** What was on its way in and has not come into the session goes, as a
   *  navigation another one overtook does — and so does the document
   *  `again`, where a reload makes it again, which the session never keeps.
   *  Left mounted, the first would come into the session after the one
   *  that overtook it. */
  const overtaken = (views: readonly View[], again?: number) =>
    views.filter((v) => v.number !== undefined && v.number !== again);

  /** Show a document the tab has, in an `<Html>` of its own, at `at`:
   *  scrolled to where the entry `entry` was left, or its fragment, or the
   *  top. The one shown before stays mounted, hidden, until this one has
   *  come into the session, which may keep it (`follow`). */
  const showDoc = (
    seq: number,
    doc: Doc,
    at: string,
    entry: string | null,
    again?: number,
  ) => {
    const n = ++shows.current;
    // the browser's own pages run nothing, and a document whose scripts
    // turn out not to run here is shown to the history as one with none
    const runs = scriptsOn() && doc.baseUrl !== null;
    if (runs) void askEngine();
    const view: View = {
      n,
      seq,
      url: at,
      scripted: runs && engine !== false,
      zoom: live.current.zoom,
      headers: doc.headers,
      redirects: doc.redirects,
      prefetched: doc.prefetched,
    };
    setViews(({ views }) => ({
      views: [...overtaken(views, again), view],
      shown: n,
    }));
    setScrollTarget({ n, entry, fragment: at.includes('#') });
  };

  /**
   * What the history makes of the document a navigation loaded, before it
   * is shown: a new entry, the page's own plan, the current entry again, or
   * the entry a step went to. Answers the entry it is shown at where that is
   * known — whose place it is scrolled to — and notes which document it is;
   * and for a reload, the number of the document it makes again.
   */
  const plan = (
    how: LoadHow,
    key: string,
    seq: number,
  ): { entry: string | null; again?: number } => {
    const at =
      how === 'traverse'
        ? session.entries.findIndex((e) => e.key === key)
        : session.index;
    // a tab's first document, `about:blank`, is its initial one, which a
    // navigation replaces (HTML 7.4.2.2): kept, `history.length` counted it
    // and a page's `history.back()` went back to it
    if (
      (how === 'push' || how === 'page') &&
      session.entries.length === 1 &&
      session.current?.url === 'about:blank'
    ) {
      session.replace();
      return { entry: null };
    }
    if (how === 'push' || (how === 'traverse' && at < 0)) {
      session.push();
      return { entry: null };
    }
    if (how === 'page') return { entry: null };
    if (how === 'traverse' && at !== session.index) {
      const to = session.go(at - session.index);
      if (to) seqOf.set(to.document, seq);
      return { entry: to?.id ?? null };
    }
    // the current entry again: the page's own reload planned itself
    if (how !== 'pageReload') session.reload();
    const current = session.current;
    if (current) seqOf.set(current.document, seq);
    return { entry: current?.id ?? null, again: current?.document };
  };

  // The User-Agent the Develop menu chose, onto this process's network —
  // before the load effect below, so a navigation it starts in the same
  // commit (the reload the browser dispatches when the agent changes) goes
  // out with the new agent. `navigator.userAgent` follows through
  // `scriptsOf`, so the wire and the script agree.
  const userAgent =
    emulation.userAgent ?? props.userAgent ?? DEFAULT_USER_AGENT;
  useEffect(() => {
    network.userAgent = userAgent;
  }, [userAgent]);

  // The navigation in progress, loaded; a new one, or none, aborts it. A
  // document cut off mid-stream stays as far as it got — the stop button's
  // meaning — rather than waiting for the rest forever.
  useEffect(() => {
    if (!loadSeq) return;
    agent.current?.started(props.loadUrl);
    const seq = loadSeq;
    const { loadHow: how, loadKey: key } = props;
    const controller = new AbortController();
    let saving = false;
    void loadDocument(
      {
        seq,
        url: props.loadUrl,
        fresh: props.loadFresh,
        scripts: scriptsOn(),
        reload: how === 'reload' || how === 'pageReload',
        post: props.loadPost,
        // a link or a script's navigation is the document's, whose site
        // decides which cookies go with it; the browser's own are
        // same-site with anything
        initiator: how === 'page' ? (session.current?.url ?? null) : null,
      },
      cocoa,
      controller.signal,
      {
        commit: (committed, first, title, posted, failed) => {
          store(seq, first);
          const { entry, again } = plan(how, key, seq);
          showDoc(seq, first, committed, entry, again);
          live.current.onCommit(seq, committed, title, posted, !!failed);
        },
        progress: (next) => store(seq, next),
        finish: () => live.current.onFinish(seq),
        // not a document after all: the tab stays on what it was showing,
        // and the request goes on as a download, which only its shelf can
        // stop now
        download: (source) => {
          // a window its sandbox lets save nothing stays as it was
          if (props.popup?.downloads === false) {
            controller.abort();
            live.current.onFinish(seq);
            return;
          }
          saving = true;
          live.current.onFinish(seq);
          save(source, nextDownload(), controller);
        },
      },
    );
    return () => {
      if (!saving) controller.abort();
      setDocs((all) => {
        const cut = all.get(seq);
        if (!cut?.partial) return all;
        return new Map(all).set(seq, { ...cut, partial: false });
      });
    };
  }, [loadSeq]);

  // A document shown with no scripts running in it is shown to the
  // history here, as its engine would as they start.
  useLayoutEffect(() => {
    if (!shown || shown.scripted || shown.number !== undefined) return;
    const { n, seq } = shown;
    const number = session.show(shown.url).document;
    seqOf.set(number, seq);
    setViews((state) => ({
      ...state,
      views: state.views.map((v) => (v.n === n ? { ...v, number } : v)),
    }));
  }, [shown?.n, shown?.scripted]);

  // A new zoom is a new `<Html>`, and where the document's scripts run, a
  // new document at the entry shown — which its own navigations may have
  // moved on from where it was shown: a reload, as the history has it. The
  // documents kept to show again go: a node's scale is its life's, so one
  // kept would come back at the zoom it was left at, and a step back loads
  // it again at this one.
  useLayoutEffect(() => {
    if (!shown || shown.zoom === zoom) return;
    if (shown.scripted) session.reload();
    const at = shownEntry()?.url ?? shown.url;
    setViews((state) => ({
      ...state,
      views: state.views
        .filter((v) => v.n === state.shown)
        .map((v) => ({ ...v, zoom, url: at })),
    }));
  }, [zoom]);

  // A document shown to run its scripts, in a process that turned out to
  // run none: shown to the history here instead.
  const [, engineKnown] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (props.scripts && engine === null) void askEngine().then(engineKnown);
  }, [props.scripts]);
  useEffect(() => {
    if (engine === false && shown?.scripted) {
      setViews((state) => ({
        ...state,
        views: state.views.map((v) =>
          v.n === state.shown ? { ...v, scripted: false } : v,
        ),
      }));
    }
  });

  // The documents follow the history as it changes: the one shown comes
  // into it, one the session keeps stays, hidden, and is shown again as a
  // step reaches it, and the rest go (`follow`).
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(
    () =>
      session.onChange(() => {
        setViews((state) => follow(state, session, mounted.current));
        redraw();
      }),
    [],
  );

  // A document shown again from the back-forward cache is scrolled to where
  // its entry was left: the pane is the tab's, and was scrolled through the
  // documents shown since. A document new to the tab was scrolled as it was
  // shown (`showDoc`). Before `mounted` moves on, which tells the two apart.
  const lastShown = useRef(0);
  useLayoutEffect(() => {
    if (shownN === lastShown.current) return;
    lastShown.current = shownN;
    if (shownN) setPending(requestsOf(shownN).pending);
    const current = session.current;
    if (!mounted.current.has(shownN) || !current) return;
    setScrollTarget({
      n: ++shows.current,
      entry: current.id,
      fragment: current.url.includes('#'),
    });
  }, [shownN]);

  // What the views came to: which are mounted, which are kept and so hold
  // their requests, and which went. The browser hears of the history —
  // its address bar and its Back and Forward follow it — and the documents
  // no entry or view is of any more are let go.
  const toldHistory = useRef('');
  useLayoutEffect(() => {
    mounted.current = new Set(views.map((v) => v.n));
    const kept = new Set(session.kept);
    for (const v of views) {
      if (v.number !== undefined) seqOf.set(v.number, v.seq);
      requestsOf(v.n).hold(
        v.n !== shownN && v.number !== undefined && kept.has(v.number),
      );
    }
    for (const [n, made] of requests.current) {
      if (mounted.current.has(n)) continue;
      made.drop();
      requests.current.delete(n);
    }
    const history: History = {
      entries: session.entries.map((e) => ({
        id: e.id,
        key: e.key,
        url: e.url,
        doc: seqOf.get(e.document) ?? 0,
      })),
      index: session.index,
    };
    const json = JSON.stringify(history);
    if (json !== toldHistory.current) {
      toldHistory.current = json;
      live.current.onHistory(json);
    }
    const held = new Set(history.entries.map((e) => e.doc));
    for (const v of views) held.add(v.seq);
    held.add(live.current.loadSeq);
    setDocs((all) => {
      let out: Map<number, Doc> | null = null;
      for (const id of all.keys()) {
        if (held.has(id)) continue;
        out ??= new Map(all);
        out.delete(id);
      }
      return out ?? all;
    });
    for (const id of told.current.keys()) {
      if (!held.has(id)) told.current.delete(id);
    }
  });

  /** Show the document of another document's entry: the one the tab still
   *  has, where the entry is at its address, or else loaded again. */
  const showEntry = (to: HtmlSessionEntry) => {
    const seq = seqOf.get(to.document) ?? 0;
    const held = docsNow.current.get(seq);
    // a document's scripts may have moved its entry to another address with
    // `pushState`, which a step back to it loads, as a browser that kept no
    // document would
    if (held && withoutHash(held.url) === withoutHash(to.url)) {
      showDoc(seq, held, to.url, to.id);
    } else {
      // what was on its way in would come into the session at the entry
      // the step went to
      setViews((state) => ({ ...state, views: overtaken(state.views) }));
      live.current.onLoad(to.url, 'traverse', to.key, seq);
    }
  };

  /** Go `delta` entries back or forward. Among the document's own entries
   *  it goes there itself — its engine as a task, and here, at once, where
   *  it runs none; to a document the session keeps, that one is shown again
   *  as it was left, once the session tells of it; to another document's,
   *  that document is shown. */
  const goBy = (delta: number) => {
    const from = session.index;
    const target = session.entries[from + delta];
    const kept = !!target && session.kept.includes(target.document);
    const to = session.go(delta);
    if (to) return showEntry(to);
    if (kept) {
      // what was on its way in instead goes, as a step overtakes it
      setViews((state) => ({ ...state, views: overtaken(state.views) }));
      return;
    }
    const current = shownEntry();
    if (!current || shownNow.current?.scripted || session.index === from) {
      return;
    }
    setScrollTarget({
      n: ++shows.current,
      entry: current.id,
      fragment: current.url.includes('#'),
    });
  };
  const goByNow = useRef(goBy);
  goByNow.current = goBy;

  /** A fragment of the document shown, as an entry of its own, scrolled
   *  to. Where its scripts run their engine keeps its fragments, and one
   *  the browser asks for (a typed one) loads the document again. */
  const toFragment = (to: string, typed: boolean): boolean => {
    const current = shownEntry();
    if (
      current &&
      to.includes('#') &&
      withoutHash(to) === withoutHash(current.url) &&
      session.fragment(to)
    ) {
      setScrollTarget({ n: ++shows.current, entry: null, fragment: true });
      return true;
    }
    if (typed) live.current.onLoad(to, 'push', '', 0);
    return false;
  };

  // A step the browser asks for — Back, Forward, a fragment typed — taken
  // once: a process new to the tab has taken none of the ones before it.
  const stepped = useRef(props.stepSeq);
  useEffect(() => {
    if (props.stepSeq === stepped.current) return;
    stepped.current = props.stepSeq;
    if (props.stepUrl) toFragment(props.stepUrl, true);
    else goBy(props.stepDelta);
  }, [props.stepSeq]);

  // The entry shown has no document here: this process is newer than the
  // history, which the one before it kept, and is gone. Asked for once.
  const lost = useRef(false);
  useEffect(() => {
    const current = session.current;
    if (views.length || loadSeq || lost.current || !current) return;
    lost.current = true;
    live.current.onLoad(
      current.url,
      'reload',
      current.key,
      seqOf.get(current.document) ?? 0,
    );
  }, [views.length, loadSeq]);

  /** What a document asks for, through its requests (`DocumentRequests`):
   *  fetched while it is shown, and held while it is kept. */
  const onResourceOf =
    (view: View) =>
    (request: ResourceRequest): Promise<ResourceResult | null> | null => {
      const pageUrl = withoutHash(view.url);
      // a video, or an audio, is the player's to open, and nothing is
      // fetched here
      if (request.kind === 'video' || request.kind === 'audio') {
        const src =
          plays &&
          videoSource(request.url, request.type, pageUrl, platformPlays);
        if (!src) return null;
        // read through the network's relay, which answers the player in
        // byte ranges whatever the origin does, with the page's cookies
        const kind = request.kind;
        return network
          .playerUrl(src, pageUrl, kind)
          .then((at) =>
            kind === 'audio'
              ? { kind: 'audio' as const, src: at }
              : { kind: 'video' as const, src: at },
          );
      }
      return requestsOf(view.n).resource((signal) =>
        resource(request, pageUrl, signal),
      );
    };

  // the title as each document states it, and its icon once its head is in
  const onDocumentOf = (view: View, page: Doc) => (document: Document) => {
    const { seq: doc, url } = view;
    const title = titleOf(document);
    const headDone =
      !page.partial ||
      !!DomUtils.findOne((el) => el.name === 'body', document.children);
    queueMicrotask(() => {
      let was = told.current.get(doc);
      if (!was) told.current.set(doc, (was = { title: null, icon: false }));
      if (title !== was.title) {
        was.title = title;
        live.current.onMeta(doc, title, undefined);
      }
      if (headDone && !was.icon && schemeOf(url) !== 'about') {
        was.icon = true;
        void loadIcon(iconCandidates(document, url), url).then((icon) => {
          if (icon) live.current.onMeta(doc, undefined, icon);
        });
      }
    });
  };

  // Scroll: to where the entry was left, or to its fragment, or the top —
  // as a document is shown, and as one with no scripts goes among its own
  // entries. One whose scripts run scrolls itself among its own (HTML's
  // scroll restoration), and is left to.
  const finished = !!page && !page.partial;
  const savedFor = (target: ScrollTarget | null) =>
    target?.entry ? scrolls.current.get(target.entry) : undefined;
  useLayoutEffect(() => {
    if (!page || !scrollTarget) return;
    const saved = savedFor(scrollTarget);
    if (saved === undefined && scrollTarget.fragment) return;
    scroller.current?.scrollTo({ x: 0, y: saved ?? 0 });
  }, [scrollTarget?.n, !!page]);
  useEffect(() => {
    if (!scrollTarget?.fragment || !finished) return;
    if (savedFor(scrollTarget) !== undefined) return;
    // Where the element is is a question for the layout, which runs after
    // this commit rather than in it: asked a macrotask later, a page just
    // built has been laid out at the width it is shown at.
    const timer = setTimeout(() => {
      // what the fragment points at: the text a `#:~:text=` names, to the
      // middle of the pane, or the element an id names, to its top
      const part = handle.indicatedPart();
      const pane = scroller.current;
      if (!part || !pane) return;
      const { rect } = part;
      const shown = pane.getClientRects()[0]?.height ?? 0;
      const y =
        part.block === 'center'
          ? (rect.y + rect.height / 2) * zoom - shown / 2
          : rect.y * zoom;
      pane.scrollTo({ y: Math.max(0, y) });
    }, 0);
    return () => clearTimeout(timer);
  }, [scrollTarget?.n, finished]);

  const onLink = (href: string, ev: X11MouseEvent<DrawnNode>) => {
    if (/^javascript:/i.test(href)) {
      setNotice(
        props.scripts
          ? 'javascript: links are not run by this browser.'
          : 'Scripts do not run on this site; Develop › JavaScript turns them on.',
      );
      return;
    }
    if (!OPENS.test(href)) {
      setNotice(
        `${schemeOf(href) || 'That'}: links are not something this browser opens.`,
      );
      return;
    }
    // ⌘ or Ctrl opens it in a tab behind this one, and with Shift in a tab
    // in front, as a browser has it. On X11 ⌘ is Super, which reaches here
    // as `metaKey` — XQuartz, a Mac keyboard on Linux — so either is taken
    // there; on macOS Ctrl+click is the secondary click, never this.
    const modifier = cocoa ? ev.metaKey : ev.ctrlKey || ev.metaKey;
    let link = handle.elementAt(ev.x, ev.y);
    while (link && link.name !== 'a' && link.name !== 'area') {
      link = link.parent?.type === 'tag' ? (link.parent as Element) : null;
    }
    if (modifier) {
      live.current.onLink(href, ev.shiftKey ? 'tab' : 'background', null);
      return;
    }
    // one whose target names a frame of the page's is loaded there by
    // `<Html scripts>` before it gets here, and goes nowhere without them
    const to = navigableFor(handle.document, linkTarget(link, handle.document));
    if (typeof to !== 'string') return;
    // a fragment of the document shown loads nothing: an entry of its own
    // (one whose scripts run took the link before it got here)
    if (to === 'here' && toFragment(href, false)) return;
    live.current.onLink(href, to, null);
  };

  // A form is a link it writes itself: a GET is one to `submission.url`,
  // which has the entries in its query, and a POST one with a body. Where
  // it goes is decided as a link's is (`navigableFor`): `_blank` a new tab,
  // and a name one of the page's frames has that frame, which `<Html
  // scripts>` loads before this is called, and nothing does without them.
  // The tab stays where it is either way, as Chrome's does when Facebook's
  // pixel posts into its hidden frame.
  // What a file input is given: the browser shows the dialog, since a pane
  // has no AppKit to show one from, and this process reads what was chosen,
  // so nothing of a file passes through the browser.
  const pickFiles = useMemo<HtmlPickFiles>(() => {
    let next = 1;
    return (request) =>
      new Promise<string[] | null>((resolve) => {
        const id = next;
        next += 1;
        picking.current.set(id, resolve);
        live.current.onPickFiles(id, request.multiple, request.accept);
      }).then((paths) => (paths ? readHtmlFiles(paths) : null));
  }, []);
  const picking = useRef(new Map<number, (paths: string[] | null) => void>());
  const answered = props.picked;
  useEffect(() => {
    if (!answered) return;
    picking.current.get(answered.id)?.(answered.paths);
    picking.current.delete(answered.id);
  }, [answered]);

  // What is saved is written here, where the response is being read, and
  // each one is stopped by the shelf or by this process's end.
  const saving = useRef(new Map<string, AbortController>());
  const saved = useRef(0);
  // what is waiting for the user to say where it goes, and how many, counting
  // those whose response has not come
  const placing = useRef(new Map<string, (path: string | null) => void>());
  const unplaced = useRef(0);
  const placeOf = (id: string, name: string) =>
    new Promise<string | null>((resolve) => {
      placing.current.set(id, resolve);
      live.current.onSaveFile(id, name);
    });
  const save = (
    source: HtmlDownloadSource | Promise<HtmlDownloadSource>,
    id: string,
    controller: AbortController,
  ) => {
    if (unplaced.current >= MOST_UNPLACED) {
      controller.abort();
      void Promise.resolve(source).catch(() => {});
      setNotice('This page asked to save more files than can be answered.');
      return;
    }
    unplaced.current += 1;
    let placed = false;
    const place = () => {
      if (!placed) unplaced.current -= 1;
      placed = true;
    };
    saving.current.set(id, controller);
    void Promise.resolve(source)
      .then(async (from) => {
        // nothing is read until there is somewhere for it to go, and the
        // user may take longer about that than a response may stall
        from.hold?.();
        const path = await placeOf(id, from.filename);
        place();
        // dismissed: the request goes, and nothing has been written
        if (path === null) return controller.abort();
        await saveDownload(id, from, path, controller.signal, (state) =>
          live.current.onDownloadState(state),
        );
      })
      .catch((error: Error) =>
        live.current.onDownloadState({
          id,
          name: '',
          path: null,
          received: 0,
          size: null,
          state: 'failed',
          error: error.message,
        }),
      )
      .finally(() => {
        place();
        saving.current.delete(id);
      });
  };
  const savePath = props.savePath;
  useEffect(() => {
    if (!savePath) return;
    placing.current.get(savePath.id)?.(savePath.path);
    placing.current.delete(savePath.id);
  }, [savePath]);
  useEffect(
    () => () => {
      // nobody is left to answer for a page that went
      for (const left of placing.current.values()) left(null);
      placing.current.clear();
    },
    [],
  );
  const nextDownload = () => {
    saved.current += 1;
    return `${process.pid}.${saved.current}`;
  };
  // what a page asks its user is put to them in the browser's window, and
  // comes back as a prop
  const notifier = useHtmlNotifications();
  const asking = useRef(
    new Map<number, (state: HtmlPermissionState) => void>(),
  );
  const asked = useRef(0);
  const permissionsHeard = useRef(new Set<(name: string) => void>());
  // a permission of a pair of sites, `storage-access`, is kept, and asked
  // about, as the frame's origin in the page's: by its origin alone, the
  // user's yes to a widget in one page was a yes to it in every page
  const pairedOrigin = (name: string, origin: string, topLevel?: string) =>
    topLevel && name === 'storage-access' ? `${origin} in ${topLevel}` : origin;
  const pagePermissions = useRef<HtmlPermissions>({
    state: (name, origin, topLevel) =>
      sitePermission(name, pairedOrigin(name, origin, topLevel)),
    request: (name, embedded, topLevel) =>
      new Promise((resolve) => {
        const origin = pairedOrigin(name, embedded, topLevel);
        if (FAKE_MEDIA_UI && MEDIA_PERMISSIONS.has(name)) {
          if (sitePermission(name, origin) === 'prompt') {
            unkeptPermissions.set(`${origin} ${name}`, 'granted');
          }
          resolve(sitePermission(name, origin));
          return;
        }
        asked.current += 1;
        const id = asked.current;
        asking.current.set(id, (state) => {
          if (state !== 'prompt') {
            unkeptPermissions.set(`${origin} ${name}`, state);
          }
          resolve(sitePermission(name, origin));
        });
        live.current.onAskPermission(id, origin, name);
      }),
    watch: (listener) => {
      permissionsHeard.current.add(listener);
      return () => permissionsHeard.current.delete(listener);
    },
  }).current;
  // the machine's cameras, microphones and screen, through core's media
  // capture, each kind asked of the user in the bar above the page as a
  // page first wants it, and the screen every time: the bar is the picker
  // where the display has none (X11)
  const [fakeMedia] = useState(() => (FAKE_MEDIA ? fakeMediaDevices() : null));
  const pageMedia = useMemo(
    () =>
      fakeMedia ??
      coreMediaDevices(app, {
        permission: (name, origin) => sitePermission(name, origin),
        request: async (ask) => {
          const names = [
            ask.camera && 'camera',
            ask.microphone && 'microphone',
            ask.display && 'display-capture',
          ].filter((name): name is string => !!name);
          for (const name of names) {
            const state = sitePermission(name, ask.origin);
            if (state === 'denied') return false;
            if (state === 'granted' && name !== 'display-capture') continue;
            if (
              (await pagePermissions.request(name, ask.origin)) !== 'granted'
            ) {
              return false;
            }
          }
          return true;
        },
      }),
    [app, pagePermissions, fakeMedia],
  );
  // whether the tab is out of sight, which every document of it reads
  // through one object, told as the browser says it moved
  const hiddenNow = useRef(!!props.hidden);
  const visibilityHeard = useRef(new Set<() => void>());
  const pageVisibility = useRef({
    hidden: () => hiddenNow.current,
    watch: (listener: () => void) => {
      visibilityHeard.current.add(listener);
      return () => void visibilityHeard.current.delete(listener);
    },
  }).current;
  useEffect(() => {
    if (hiddenNow.current === !!props.hidden) return;
    hiddenNow.current = !!props.hidden;
    for (const heard of [...visibilityHeard.current]) heard();
  }, [props.hidden]);
  // a remote debugging client's word on a permission (`Browser.
  // setPermission`), told to the page as a user's answer is, and to the
  // fake devices, which answer for their own
  const setRemotePermission = useRef(
    (name: string, origin: string, state: HtmlPermissionState | null) => {
      if (state) remotePermissions.set(`${origin} ${name}`, state);
      else remotePermissions.delete(`${origin} ${name}`);
      const kind =
        name === 'display-capture'
          ? 'display'
          : name === 'camera' || name === 'microphone'
            ? name
            : null;
      if (kind) fakeMedia?.setPermission(kind, state ?? 'prompt');
      for (const heard of permissionsHeard.current) heard(name);
    },
  ).current;
  const pageNotifications = useMemo<HtmlNotifications>(
    () => ({ ...notifier, focus: () => live.current.onBringForward() }),
    [notifier],
  );
  const answer = props.permissionAnswer;
  useEffect(() => {
    if (!answer) return;
    asking.current.get(answer.id)?.(answer.state ?? 'prompt');
    asking.current.delete(answer.id);
  }, [answer]);
  const moved = props.permissionsMoved;
  useEffect(() => {
    if (!moved) return;
    for (const name of moved.names) {
      if (moved.forgot) unkeptPermissions.delete(`${moved.origin} ${name}`);
      for (const heard of permissionsHeard.current) heard(name);
    }
  }, [moved]);
  useEffect(
    () => () => {
      // nobody is left to answer for a page that went
      for (const left of asking.current.values()) left('prompt');
      asking.current.clear();
    },
    [],
  );

  const onDownload = (request: HtmlDownloadRequest) => {
    const controller = new AbortController();
    save(
      network.download(request, controller.signal, session.current?.url),
      nextDownload(),
      controller,
    );
  };
  /** Save what the tab shows, as it was served: the bytes of a PDF it has,
   *  and anything else from the network again, with the page's cookies. */
  const saveShown = () =>
    onDownload({
      url: withoutHash(url),
      filename: page?.filename ?? '',
      ...(viewer?.kind === 'pdf' && {
        bytes: viewer.bytes,
        type: 'application/pdf',
      }),
    });
  const cancelled = props.cancelDownloads;
  useEffect(() => {
    for (const id of cancelled ?? []) saving.current.get(id)?.abort();
  }, [cancelled]);

  // what the browser took for the page, which has no window of its own
  const dropped = props.dropped;
  useEffect(() => {
    if (!dropped) return;
    if (dropped.phase === 'over') handle.dragOver(dropped);
    else if (dropped.phase === 'leave') handle.dragLeave();
    else void handle.dropHere(dropped);
  }, [dropped, handle]);

  const onSubmit = (submission: FormSubmission) => {
    const { url: action, method, body, contentType, target } = submission;
    if (!/^(?:https?|file|data):/i.test(action)) {
      setNotice(
        `${schemeOf(action) || 'That'}: forms are not something this browser sends.`,
      );
      return;
    }
    const post: PostData | null =
      method === 'post' && /^https?:/i.test(action)
        ? { body: body ?? '', contentType: contentType ?? '', from: url }
        : null;
    const to = navigableFor(handle.document, target);
    if (typeof to === 'string') live.current.onLink(action, to, post);
  };

  // A document's scripts, where they run: the browser's seams, the latest
  // of each, and the tab's history. Where the page is shown — the pane, its
  // scroll and the zoom — is `<Html>`'s to read, from the scroller around it
  // and the `scale` between; a script's source comes through `onResource`
  // like any other resource. A document the session keeps runs nothing,
  // and what its workers ask of the network waits for it to be shown again.
  const scriptsOf = (view: View): HtmlScripts | false =>
    view.scripted && {
      // as long as a browser lets a script run before it says anything:
      // the default of 2 s stopped JetStream's `jsdom-d3-startup`. Under
      // the 15 s after which a `<Frame>` ends a pane that stops answering
      timeout: SCRIPT_TIMEOUT_MS,
      headers: view.headers,
      redirects: view.redirects,
      prefetched: view.prefetched,
      userAgent,
      ...(emulation.preludes.length && { preludes: emulation.preludes }),
      language: (process.env.LANG ?? 'en-US').split('.')[0].replace('_', '-'),
      // what the platform's player opens, where there is one: a stream's
      // playlist among it, which a page with no `MediaSource` hands it
      canPlayType: (type) => (plays ? canPlayMedia(type, platformPlays) : ''),
      session,
      navigate: (to, how, post) => {
        if (how === 'tab') return live.current.onLink(to, 'tab', null);
        // a fragment the document went to itself, which its engine has
        // written to the history already
        if (to.includes('#') && session.current?.url === to) return;
        live.current.onLink(
          to,
          'here',
          post ? { ...post, from: view.url } : null,
        );
      },
      // a window with an opener, drawn in this process: every one asked
      // for, behind a press or a key, and what has none is said so
      popups: windowsAnswer,
      ...(props.popup && { popup: props.popup }),
      // a page may close a tab with nothing to go back to
      close: (alone) => {
        if (alone) live.current.onCommand('closeTab');
        return alone;
      },
      reload: () => {
        const current = session.current;
        if (!current) return;
        live.current.onLoad(
          current.url,
          'pageReload',
          current.key,
          seqOf.get(current.document) ?? 0,
        );
      },
      // `history.go` past the document's own entries, and `back()` to another
      // document's: the history planned the step, which is taken here
      go: (delta) => goBy(delta),
      log: (level, text) => {
        consoleLog.write(levelOf(level), text);
        if (view.n === shownNow.current?.n) agent.current?.console(level, text);
        if (process.env.BROWSER_DEBUG) console.error(`[page ${level}]`, text);
      },
      title: (title) => live.current.onMeta(view.seq, title, undefined),
      fetch: (request, signal) =>
        requestsOf(view.n).page(() =>
          network.fetcher(withoutHash(view.url))(request, signal),
        ),
      // `document.cookie` is the jar the network sends with, and the storage
      // the profile's, where there is one, shared with every tab
      cookies,
      storage: profile?.storage,
      // and what a page's worker answers and keeps, the navigations of its
      // scope and what its pages ask for, as a browser's does
      serviceWorkers,
      // a page's WebTransport sessions, over quico where it is installed
      webTransport: network.webTransport,
      // and its WebSockets, over the runtime's own, with the tab's cookies
      webSocket: {
        connect: (request, events) =>
          network.webSockets(withoutHash(view.url)).connect(request, events),
      },
      // and its synchronous XMLHttpRequests, on a thread of their own
      syncNetwork: SYNC_NETWORK,
      // what a page puts on the machine's clipboard and reads off it
      clipboard: pageClipboard,
      // what a page asks for goes to the bar above it, and what it is told
      // stays in the profile; its notifications go to the desktop
      permissions: pagePermissions,
      // where the device is, how it is held, its battery and its load, as
      // the tab emulates them, and none of them where it does not
      devices: emulated.devices,
      // whether the tab is behind another, which its documents are told
      visibility: pageVisibility,
      notifications: pageNotifications,
      // and its peer connections, over werift where it is installed
      webRTC: network.webRTC,
      // and its cameras, microphones and screen, the machine's
      mediaDevices: pageMedia,
      // and its WebGL, on the GPU where x11-dri can reach one
      webgl: GPU_WEBGL,
      webgpu: GPU_WEBGPU,
      // and its neural networks, on the processor
      webnn: CPU_WEBNN,
      onTimeout: () =>
        setNotice('A script on this page ran too long, and was stopped.'),
      // the browser's own chords stay the browser's, whatever a page's
      // listener says: a page cancels a key, never the shortcut to close it
      reserved: (event) =>
        (event.type === 'keydown' || event.type === 'keyup') &&
        ((cocoa ? event.metaKey : event.ctrlKey) ||
          (event.altKey && /^Arrow(Left|Right)$/.test(event.key ?? '')) ||
          /^F(?:5|6|12)$/.test(event.key ?? '')),
    };

  const windowsAnswer = useMemo<HtmlPopups>(
    () => ({
      open: windows.add,
      // the browser's `--disable-popup-blocking`, which a test that opens
      // windows from its scripts runs with, as Chrome's does
      unblocked: process.env.BROWSER_POPUP_BLOCKING === '0',
      blocked: () => setNotice('A pop-up window was blocked.'),
    }),
    [windows],
  );

  // The page's menu: a link's items where the press was on one, Copy where
  // something is selected, the history, and the tools — Inspect opens them
  // on the element under the press. Nothing where the press was on a
  // field, whose own edit menu is what it gets.
  const pageMenu = useMemo<MenuItem[]>(() => {
    if (!menuAt) return [];
    const { href, element, selected, surface } = menuAt;
    const items: MenuItem[] = [];
    if (href) {
      items.push(
        {
          key: 'open-tab',
          label: 'Open Link in New Tab',
          enabled: OPENS.test(href),
          onSelect: () => live.current.onLink(href, 'background', null),
        },
        {
          key: 'copy-link',
          label: 'Copy Link Address',
          onSelect: () => {
            clipboard.write(href).catch(() => {});
          },
        },
        { key: 'link-rule', type: 'separator' },
      );
    }
    if (selected) {
      items.push(
        {
          key: 'copy',
          label: 'Copy',
          onSelect: () => {
            clipboard.write(selected).catch(() => {});
          },
        },
        { key: 'copy-rule', type: 'separator' },
      );
    }
    items.push(
      {
        key: 'back',
        label: 'Back',
        enabled: session.index > 0,
        onSelect: () => live.current.onCommand('back'),
      },
      {
        key: 'forward',
        label: 'Forward',
        enabled: session.index < session.entries.length - 1,
        onSelect: () => live.current.onCommand('forward'),
      },
      {
        key: 'reload',
        label: 'Reload',
        onSelect: () => live.current.onCommand('reload'),
      },
      {
        key: 'forget-permissions',
        label: 'Reset Site Permissions',
        enabled: /^https?:/.test(url),
        onSelect: () => live.current.onForgetPermissions(new URL(url).origin),
      },
      { key: 'history-rule', type: 'separator' },
      {
        key: 'select-all',
        label: 'Select All',
        enabled: !!surface,
        onSelect: () => surface?.selectAll(),
      },
      {
        key: 'save-as',
        label: 'Save As…',
        enabled: /^(?:https?|file):/.test(url),
        onSelect: saveShown,
      },
      {
        key: 'source',
        label: 'View Page Source',
        // a PDF's or a player's source is bytes, and no reading of it
        enabled:
          /^(?:https?|file):/.test(url) &&
          viewer?.kind !== 'pdf' &&
          viewer?.kind !== 'video' &&
          viewer?.kind !== 'audio',
        onSelect: () =>
          live.current.onLink(`view-source:${withoutHash(url)}`, 'tab', null),
      },
      { key: 'tools-rule', type: 'separator' },
      {
        key: 'inspect',
        label: 'Inspect',
        enabled: !!element,
        onSelect: () => {
          inspection.reveal(element);
          live.current.onDevtools(true);
        },
      },
    );
    return items;
  }, [menuAt, clipboard, url, viewer]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  // the link under the pointer was the last document's
  useEffect(() => setHoverLink(null), [shownN]);

  // the tools: a document shown anew is said so in the console, and what
  // was inspected was the last document's
  useEffect(() => {
    inspection.selected.set(null);
    inspection.hovered.set(null);
    if (url) consoleLog.write('navigation', `Navigated to ${url}`);
    if (shown) agent.current?.committed();
  }, [shownN]);

  // The tab's remote debugging agent, where the browser opened a port for
  // it: started once, on a port of its own, which the browser hears of.
  const debugTarget = props.popup ? null : (props.remoteDebugging ?? null);
  useEffect(() => {
    if (!debugTarget) return;
    const target: AgentPage = {
      targetId: debugTarget,
      handle: () => handle,
      viewport: () => scroller.current,
      zoom: () => live.current.zoom,
      url: () => session.current?.url ?? shownNow.current?.url ?? '',
      title: () => handle.title ?? '',
      scripted: () => !!shownNow.current?.scripted,
      navigate: (to) => live.current.onLink(to, 'here', null),
      reload: (fresh) =>
        live.current.onCommand(fresh ? 'reloadFresh' : 'reload'),
      go: (delta) => goByNow.current(delta),
      history: () => ({
        entries: session.entries.map((e) => ({ url: e.url, title: '' })),
        index: session.index,
      }),
      emulation: () => emulationNow.current,
      emulate,
      bringToFront: () => live.current.onBringForward(),
      network: networkTap,
      clearCache: () => network.clear(),
      setPermission: setRemotePermission,
      renderProbe: () => renderProbe,
    };
    const made = new PageAgent(target);
    agent.current = made;
    let gone = false;
    made.listen().then(
      (port) => {
        if (!gone) live.current.onDebugPort?.(port);
      },
      (error) => console.error('[browser] remote debugging:', error),
    );
    return () => {
      gone = true;
      made.close();
      if (agent.current === made) agent.current = null;
    };
  }, [debugTarget]);
  // the browser asked to choose an element in the page; and tools closed
  // choose nothing
  const { devtools, devtoolsAsk } = props;
  useEffect(() => {
    if (devtools && props.devtoolsPick) inspection.picking.set(true);
  }, [devtoolsAsk]);
  useEffect(() => {
    if (devtools)
      return network.observe((activity) => networkLog.take(activity));
    inspection.picking.set(false);
    inspection.hovered.set(null);
  }, [devtools]);
  /** While choosing, the press that chose: its release and its click are
   *  the page's no more than the press was. */
  const picked = useRef(false);
  const elementOfPress = (ev: X11MouseEvent<DrawnNode>) =>
    handle.elementAt(ev.x, ev.y);

  const busy = !!loadSeq || !!page?.partial;
  const status =
    hoverLink ??
    notice ??
    (busy
      ? 'Loading…'
      : pending > 0
        ? `Loading ${pending} resource${pending === 1 ? '' : 's'}…`
        : null);

  const pageBox = (
    <box
      style={{
        flexGrow: 1,
        flexShrink: 1,
        minHeight: 0,
        position: 'relative',
        backgroundColor: '$background',
      }}
      onKeyDownCapture={(ev: X11KeyboardEvent<DrawnNode>) => {
        // Escape stops choosing an element
        if (ev.keysym !== XK_ESCAPE || !inspection.picking.value) return;
        inspection.picking.set(false);
        inspection.hovered.set(null);
        ev.preventDefault();
        ev.stopPropagation();
      }}
    >
      <ContextMenu
        items={pageMenu}
        // the menu's wrapper takes the focus while a menu is open, for its
        // keys, and is no stop of the Tab order between toolbar and page
        tabIndex={-1}
        style={{ flexGrow: 1, flexShrink: 1, minHeight: 0 }}
        onContextMenuCapture={(ev: X11MouseEvent<DrawnNode>) => {
          // a field's own edit menu is what a press on one gets
          let surface: DrawnNode | null = null;
          for (let n: DrawnNode | null = ev.target; n; n = n.parent) {
            if (FIELDS.has(n.kind)) return setMenuAt(null);
            if (n.kind === 'htmlview') {
              surface = n;
              break;
            }
          }
          setMenuAt({
            href: handle.hrefAt(ev.x, ev.y),
            element: handle.elementAt(ev.x, ev.y),
            selected: surface?.selectedText() ?? '',
            surface,
          });
          // and the page's menu stands in for the document's edit menu,
          // which a cancelled press does not open
          ev.preventDefault();
        }}
      >
        <box
          ref={scroller}
          style={{
            overflow: 'scroll',
            flexGrow: 1,
            flexShrink: 1,
            minHeight: 0,
            // what shows a viewer's document is beside the pane, and scrolls
            // itself: in it, each would be as tall as all it holds
            ...(viewer && { display: 'none' }),
          }}
          // A document whose root or body is `overflow: hidden` gave that to
          // the viewport, and the reader is not to scroll it: no bar, no wheel,
          // no keys — though a link to a fragment, and Back and Forward, still
          // scroll there, which is why the pane still scrolls.
          scrollbar={!hidden}
          onWheel={(ev: X11WheelEvent<DrawnNode>) => {
            if (!hidden || !ev.deltaY) return;
            // what scrolls inside the document, a text area's widget, scrolls
            for (let n = ev.target as DrawnNode | null; n; n = n.parent) {
              if (n === scroller.current) break;
              const inner = n as {
                canScroll?: (x: number, y: number) => boolean;
              };
              if (inner.canScroll?.(ev.deltaX, ev.deltaY)) return;
            }
            ev.preventDefault();
          }}
          onKeyDown={(ev: X11KeyboardEvent<DrawnNode>) => {
            // the pane's own keys, where it has the focus; with a modifier
            // they are the browser's chords
            if (
              hidden &&
              ev.target === scroller.current &&
              ev.keysym !== undefined &&
              VERTICAL_SCROLL_KEYS.has(ev.keysym) &&
              !ev.ctrlKey &&
              !ev.metaKey &&
              !ev.altKey
            ) {
              ev.preventDefault();
            }
          }}
          onScroll={(ev) => {
            const entry = shownEntry();
            if (entry) scrolls.current.set(entry.id, ev.scrollY);
          }}
          onMouseMove={(ev: X11MouseEvent<DrawnNode>) => {
            const href = handle.hrefAt(ev.x, ev.y);
            if (href !== hoverLink) setHoverLink(href);
            if (inspection.picking.value) {
              inspection.hovered.set(elementOfPress(ev));
            }
          }}
          onMouseLeave={() => {
            setHoverLink(null);
            if (inspection.picking.value) inspection.hovered.set(null);
          }}
          // While choosing an element, a press chooses the one under it and
          // goes no further: the page never hears it, nor its release and
          // its click, so a link chosen is not followed.
          onMouseDownCapture={(ev: X11MouseEvent<DrawnNode>) => {
            if (!inspection.picking.value) return;
            picked.current = true;
            inspection.picking.set(false);
            inspection.hovered.set(null);
            inspection.reveal(elementOfPress(ev));
            ev.preventDefault();
            ev.stopPropagation();
          }}
          onMouseUpCapture={(ev: X11MouseEvent<DrawnNode>) => {
            if (!picked.current) return;
            ev.preventDefault();
            ev.stopPropagation();
          }}
          onClickCapture={(ev: X11MouseEvent<DrawnNode>) => {
            if (!picked.current) return;
            picked.current = false;
            ev.preventDefault();
            ev.stopPropagation();
          }}
          onMouseDown={(ev: X11MouseEvent<DrawnNode>) => {
            // a middle click opens the link in a tab behind this one
            if (ev.button !== 2) return;
            const href = handle.hrefAt(ev.x, ev.y);
            if (href) live.current.onLink(href, 'background', null);
          }}
        >
          {views.map((view) => {
            const source = docs.get(view.seq);
            if (!source || source.viewer) return null;
            // one the session keeps is laid out, drawn and handed nothing
            // while it is hidden, and the handle is the document shown's
            const visible = view.n === shownN;
            return (
              // Zoom is core's `scale`, CSS `zoom` for a subtree. A node's
              // scale is constant for its life by core's contract, and
              // `<Html>` keeps its device-pixel work on that promise, so a
              // new zoom is a new page — built from the source it already
              // has and resources the network layer kept.
              //
              // Both grow: a page shorter than the window is still as tall
              // as it, as a browser's canvas is, so its background reaches
              // the bottom at any size rather than stopping where the text
              // does.
              <box
                key={`${view.n}@${view.zoom}`}
                scale={view.zoom}
                style={
                  visible
                    ? { flexDirection: 'column', flexGrow: 1 }
                    : { display: 'none' }
                }
              >
                <Html
                  ref={visible ? handle.ref : undefined}
                  // the web's `medium`: every page's `rem` is sixteen pixels
                  // in a browser, and a design system spaces a page in them,
                  // where the theme's own text size set it all an eighth too
                  // tight
                  fontSize={16}
                  // and a page that does not say which colour scheme it is
                  // drawn in is light, on white, as every browser draws it —
                  // the reader's own preference is still what its
                  // `prefers-color-scheme` rules are asked
                  defaultColorScheme="light"
                  // what a remote debugging client emulates of the reader,
                  // where one does (`Emulation.setEmulatedMedia`)
                  preferredColorScheme={emulation.colorScheme}
                  reducedMotion={emulation.reducedMotion}
                  // and a turned or folding screen, which the devtools'
                  // Emulation panel emulates
                  screenOrientation={emulation.screenOrientation}
                  foldingScreen={emulation.foldingScreen}
                  onParsed={
                    visible
                      ? () => agent.current?.domContentLoaded()
                      : undefined
                  }
                  onLoaded={visible ? () => agent.current?.loaded() : undefined}
                  source={source.source}
                  contentType={source.contentType}
                  partial={source.partial}
                  charset={source.charset}
                  // where it is shown, and where it runs no scripts, at the
                  // fragment of the entry shown, which is `:target`
                  baseUrl={
                    source.baseUrl &&
                    addressOf(view, visible ? shownEntry() : null)
                  }
                  onResource={onResourceOf(view)}
                  onLink={onLink}
                  onSubmit={onSubmit}
                  onPickFiles={pickFiles}
                  onDropFiles={readHtmlFiles}
                  onDownload={onDownload}
                  headers={view.headers}
                  scripts={scriptsOf(view)}
                  onDocument={onDocumentOf(view, source)}
                  onViewportOverflow={(overflow) =>
                    setViews((state) => ({
                      ...state,
                      views: state.views.map((v) =>
                        v.n === view.n ? { ...v, overflow } : v,
                      ),
                    }))
                  }
                  style={{ flexGrow: 1 }}
                />
              </box>
            );
          })}
          {/* over the document, in the pane that scrolls it */}
          <Highlight handle={handle} inspection={inspection} />
          <RenderOverlay probe={renderProbe} handle={handle} />
        </box>
        {shown && viewer ? (
          // A node's scale is its life's, so a tree at a new zoom is a new
          // tree. A PDF takes the browser's zoom itself and keeps its place,
          // and a player scales its own bar, or a zoom would start it again.
          <box
            key={tree ? `${shown.n}@${shown.zoom}` : shown.n}
            scale={tree ? shown.zoom : 1}
            style={{ flexGrow: 1, flexShrink: 1, minHeight: 0 }}
          >
            <Suspense fallback={null}>
              <DocumentViewer
                viewer={viewer}
                zoom={zoom}
                onSave={saveShown}
                onLink={(to) => {
                  // a document's link goes where a stranger's would, and
                  // one from a file is no way to reach this machine's files
                  if (/^https?:/i.test(to)) {
                    live.current.onLink(to, 'here', null);
                  }
                }}
                onTitle={(title) =>
                  live.current.onMeta(shown.seq, title, undefined)
                }
              />
            </Suspense>
          </box>
        ) : null}
      </ContextMenu>
      {status ? (
        <box
          style={{
            position: 'absolute',
            left: 0,
            bottom: 0,
            maxWidth: '70%',
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 3,
            paddingBottom: 3,
            borderTopWidth: 1,
            borderRightWidth: 1,
            borderColor: '$border',
            backgroundColor: '$surface',
          }}
        >
          <text
            style={{
              fontSize: 11,
              color: '$textMuted',
              maxLines: 1,
              textOverflow: 'ellipsis',
            }}
          >
            {status}
          </text>
        </box>
      ) : null}
    </box>
  );

  const dock = (
    <Dock
      page={pageBox}
      side={props.devtoolsDock}
      tools={
        devtools ? (
          <Suspense fallback={null}>
            <DevTools
              handle={handle}
              docKey={shownN}
              inspection={inspection}
              log={consoleLog}
              network={networkLog}
              loadSource={(source, kind) =>
                network
                  .resource(source, kind, withoutHash(url))
                  .then(async (f) => {
                    if (!f) return null;
                    const charset = f.charset ?? sniffCharset(f.bytes);
                    await readyFor(charset);
                    return decode(f.bytes, charset);
                  })
              }
              url={url}
              cookies={cookies}
              storage={profile?.storage ?? null}
              probe={renderProbe}
              panel={props.devtoolsPanel}
              ask={devtoolsAsk}
              dock={props.devtoolsDock}
              onDock={(side) => live.current.onDevtoolsDock(side)}
              onClose={() => live.current.onDevtools(false)}
              emulation={emulation}
              onEmulate={emulate}
            />
          </Suspense>
        ) : null
      }
    />
  );
  if (props.popup) return dock;
  return (
    <>
      {dock}
      {opened.map((popup) => (
        <PopupWindow
          key={popup.id}
          popup={popup}
          page={props}
          windows={windows}
          Page={Page}
        />
      ))}
    </>
  );
}

const withoutHash = (url: string): string => url.split('#')[0];

/** The address a document is shown at: where it was shown, and where it
 *  runs no scripts, at the fragment of its entry shown now — one whose
 *  scripts run keeps its own fragments. */
function addressOf(view: View, entry: HtmlSessionEntry | null): string {
  if (view.scripted || !entry) return view.url;
  const at = entry.url.indexOf('#');
  return withoutHash(view.url) + (at < 0 ? '' : entry.url.slice(at));
}

// --- loading a document ------------------------------------------------------

/**
 * How soon a streaming document is first handed to `<Html>`, and how that
 * grows. Each hand-over parses what arrived and lays out the whole document
 * so far, which on a long page costs more than the network does: at a
 * steady 120 ms Wikipedia's 540 KB article took 18 seconds to arrive, the
 * layouts starving the stream. Doubling after each one keeps the first
 * screen early and a long page to a handful of layouts.
 */
const STREAM_FIRST = 120;
const STREAM_MOST = 2000;

interface Navigation {
  seq: number;
  url: string;
  fresh: boolean;
  /** Whether the site's scripts run: where they do not, neither does its
   *  worker. */
  scripts: boolean;
  /** Whether a reload asked for it, which a worker reads. */
  reload: boolean;
  post: PostData | null;
  /** The document that started it, or null for the browser. */
  initiator: string | null;
}

interface LoadCallbacks {
  /** The document started to arrive, from `url` — where a redirect ended —
   *  and whether it answers a POST. */
  commit(
    url: string,
    first: Doc,
    title: string | null,
    posted: boolean,
    failed?: boolean,
  ): void;
  progress(next: Doc): void;
  finish(): void;
  /** It is to be saved, not shown. */
  download(source: HtmlDownloadSource): void;
}

/**
 * Load a navigation's document: the browser's own pages at once, anything
 * else through the network, an HTML response streamed into the page as it
 * arrives and a response of another kind turned into a page of its own.
 */
async function loadDocument(
  nav: Navigation,
  cocoa: boolean,
  signal: AbortSignal,
  on: LoadCallbacks,
): Promise<void> {
  const own = (
    source: string,
    title: string | null,
    url = nav.url,
    posted = false,
    viewer?: Viewer,
    filename?: string,
    failed?: boolean,
  ) => {
    on.commit(
      url,
      { source, partial: false, baseUrl: null, url, viewer, filename },
      title,
      posted,
      failed,
    );
    on.finish();
  };
  /** The page saying why there is none, which no history remembers. */
  const refused = (url: string, message: string, code: string) =>
    own(
      errorPage(url, message, code),
      null,
      nav.url,
      false,
      undefined,
      undefined,
      true,
    );
  if (nav.url === HOME) return own(homePage(cocoa), 'New Tab');
  if (nav.url === BLANK) return own(blankPage(), 'about:blank');
  if (nav.url === HISTORY) {
    return own('<!doctype html><title>History</title>', 'History');
  }
  if (schemeOf(nav.url) === 'about') {
    return own(
      errorPage(nav.url, 'There is no such page.', 'ERR_INVALID_URL'),
      nav.url,
    );
  }
  const viewSource = nav.url.startsWith('view-source:');
  const target = viewSource ? nav.url.slice('view-source:'.length) : nav.url;
  if (nav.fresh) network.clear();

  let response: DocumentResponse;
  try {
    response = await network.document(target, signal, nav.post, {
      initiator: nav.initiator,
      // a hard reload asks past a worker, and what it brings is uncontrolled
      serviceWorkers: !nav.scripts ? false : nav.fresh ? 'bypass' : true,
      reload: nav.reload,
    });
  } catch (error) {
    if (signal.aborted) return;
    return refused(target, ...failure(error));
  }
  if (signal.aborted) return;
  // no content is no navigation (HTML 7.4.2.3.3): the tab goes on showing
  // what it showed
  if (response.status === 204 || response.status === 205) return;

  const posted = !!nav.post && !response.redirected;
  const kind = viewSource ? 'text' : kindOf(response.type, response.url);
  // what says it is a file, or is nothing this browser can show or hold
  if (
    !viewSource &&
    (kind === 'other' ||
      dispositionOf(response.disposition).attachment ||
      (kind === 'pdf' && (response.size ?? 0) > MOST_PDF))
  ) {
    on.download(downloadSource(response, ''));
    return;
  }
  const viewed = (viewer: Viewer) =>
    own(
      '',
      fileName(response.url),
      response.url,
      posted,
      viewer,
      downloadName(response.url, '', response.disposition, response.type),
    );
  // the player opens it from its URL, and nothing of it is read here
  if (kind === 'video') {
    return viewed({ kind, src: response.url, type: response.type });
  }
  if (kind === 'audio') {
    return viewed({
      kind,
      src: response.url,
      type: response.type,
      name: fileName(response.url),
    });
  }
  if (kind !== 'html') {
    let bytes: Uint8Array;
    try {
      bytes =
        kind === 'pdf'
          ? await readAll(response.whole ?? response.body, signal, MOST_PDF)
          : await readAll(response.body, signal);
    } catch (error) {
      if (signal.aborted) return;
      return refused(target, ...failure(error));
    }
    if (signal.aborted) return;
    const url = viewSource ? `view-source:${response.url}` : response.url;
    if (kind === 'image') {
      network.seed({ ...response, bytes });
      return own(imagePage(response.url), fileName(response.url), url, posted);
    }
    if (kind === 'pdf') return viewed({ kind, bytes });
    const xml = isXmlType(response.type);
    const charset = xml
      ? sniffXmlEncoding(bytes, response.charset)
      : (response.charset ?? sniffCharset(bytes));
    await readyFor(charset);
    const text = decode(bytes, charset);
    // XML that says how it looks is a document like any
    if (kind === 'xml' && drawsItself(text)) {
      const landed = landedAt(response.url, target);
      on.commit(
        landed,
        {
          source: text,
          partial: false,
          contentType: response.type,
          baseUrl: landed,
          url: landed,
        },
        null,
        posted,
      );
      on.finish();
      return;
    }
    // text that says it is JSON or XML and is not is shown as what it is
    const tree =
      kind === 'json' ? readJson(text) : kind === 'xml' ? readXml(text) : null;
    if (tree) return viewed(tree);
    return own(
      textPage(url, text),
      viewSource ? url : fileName(url),
      url,
      posted,
    );
  }

  // HTML: stream it. The encoding is found before a byte is decoded, from
  // the first kilobyte (`sniffEncoding`).
  let head: Uint8Array = new Uint8Array(0);
  const iterator = response.body[Symbol.asyncIterator]();
  let ended = false;
  try {
    while (head.length < 1024) {
      const { done, value } = await iterator.next();
      if (signal.aborted) return;
      if (done) {
        ended = true;
        break;
      }
      head = concat(head, value);
    }
  } catch (error) {
    if (signal.aborted) return;
    return refused(target, ...failure(error));
  }
  const charset = isXmlType(response.type)
    ? sniffXmlEncoding(head, response.charset)
    : await sniffDocumentEncoding(head, response.charset, null, response.url);
  const at = landedAt(response.url, target);
  const decoder = await htmlTextDecoder(charset);
  if (signal.aborted) return;
  // a byte order mark says which encoding this is, and is no part of its text
  let source = decoder.decode(head, { stream: true }).replace(/^\ufeff/, '');
  const first: Doc = {
    source,
    partial: !ended,
    charset,
    contentType: response.type,
    baseUrl: at,
    url: at,
    headers: response.headers,
    redirects: response.redirects,
    prefetched: response.prefetched,
  };
  on.commit(at, first, null, posted);
  let last = Date.now();
  let interval = STREAM_FIRST;
  try {
    while (!ended) {
      const { done, value } = await iterator.next();
      if (signal.aborted) {
        void iterator.return?.();
        return;
      }
      if (done) break;
      source += decoder.decode(value, { stream: true });
      if (Date.now() - last >= interval) {
        last = Date.now();
        interval = Math.min(interval * 2, STREAM_MOST);
        on.progress({ ...first, source });
      }
    }
  } catch {
    // the page is what arrived, as a browser keeps a page whose connection
    // dropped: it has been shown, so there is no error page to go to
    if (signal.aborted) return;
  }
  source += decoder.decode();
  on.progress({ ...first, source, partial: false });
  on.finish();
}

/** Why a load failed, as `errorPage` takes it. */
function failure(error: unknown): [message: string, code: string] {
  return error instanceof NetworkError
    ? [error.message, error.code]
    : [String((error as Error)?.message ?? error), 'ERR_FAILED'];
}

/** Where a navigation's document is: where its response came from, at the
 *  fragment the navigation asked for where that names none — a fetch's
 *  response never does, and a redirect keeps the one it was asked for (HTML
 *  7.4.5, "process a navigate fetch"). Dropped, a link to another page's
 *  `#section`, or its `#:~:text=`, landed at the top. */
function landedAt(response: string, asked: string): string {
  const at = asked.indexOf('#');
  return response.includes('#') || at < 0
    ? response
    : response + asked.slice(at);
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/**
 * The subresource a page asked for, as `<Html>` takes it back: through the
 * network's own `onResource`, which hands on all the request says of itself
 * — its CORS mode, a module's type, the document that asked, its referrer
 * policy and its clock. Asked by its URL and kind alone, a module went with
 * no `Origin`, and a CDN that answers CORS only to a request that names one
 * (`Vary: Origin`) sent nothing the module could be let through by:
 * vscode.dev's workbench failed to load.
 */
function resource(
  request: ResourceRequest,
  page: string,
  signal: AbortSignal,
): Promise<ResourceResult | null> {
  return network.resources(page, { signal })(request) ?? Promise.resolve(null);
}

/** Decoded icons by URL, for every document this process shows: a site's
 *  icon is fetched and decoded once. */
const icons = new Map<string, Promise<TabIcon | null>>();

async function loadIcon(
  candidates: string[],
  page: string,
): Promise<TabIcon | null> {
  for (const url of candidates) {
    let pending = icons.get(url);
    if (!pending) {
      pending = network
        .resource(url, 'image', page)
        .then((f) => (f ? decodeIcon(f.bytes, url) : null));
      icons.set(url, pending);
    }
    const icon = await pending;
    if (icon) return icon;
  }
  return null;
}

/** The document's `<title>`, its white space collapsed as a tab shows it. */
function titleOf(doc: Document): string | null {
  const title = DomUtils.findOne((el) => el.name === 'title', doc.children);
  const text = title
    ? DomUtils.textContent(title).replace(/\s+/g, ' ').trim()
    : '';
  return text || null;
}
