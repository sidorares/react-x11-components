// Run with: npm run examples:browser [-- <url>]
//
// Needs a display — an X server, or a Mac with REACT_X11_BACKEND=cocoa — and
// a network for anything past the start page.
//
// A tabbed web browser, made of this package's components and nothing
// else: `<Tabs>` is the strip, `<Html>` draws each page, core's `<textinput>`
// is the address bar. What `<Html>` leaves to its host — every request a
// page makes — is `HtmlNetwork` (`src/html/network.ts`), with this
// browser's User-Agent: the document, streamed into `<Html>` as it
// arrives, and each stylesheet, image and `@font-face` font the page asks
// for through `onResource`, resolved against the page's URL by `baseUrl`.
//
// Each tab's page runs in a process of its own, through core's `<Frame>`:
// `page.tsx` is that pane, and everything a page needs is in it. A page that
// throws, or grows past its heap (`PANE_FLAGS`), costs its own tab — which
// says so, and offers to reload — and never the strip, the toolbar or
// another tab. So does one that wedges its event loop: `<Frame>` asks its
// pane about once a second, and ends one that has not answered in 15
// seconds. This file is the rest: the history, the strip, the toolbar and
// the keys. Where no pane can be shown, the same page runs in this
// process instead, and `BROWSER_INLINE=1` asks for that anywhere.
//
// Nothing a page contains runs unless you say so. `<Html>` runs a page's
// scripts only with `scripts` (`src/html/scripts/`, docs/prd-html-scripts.md),
// and this browser turns it on only where Develop › JavaScript says so:
// for a site switched on there, or for every site not switched either way
// while Run Scripts by Default is on — which `BROWSER_SCRIPTS=1` turns on
// for a run. The
// engine keeps a page's scripts in a `vm` context of their own and stops
// one that runs away, but it is no boundary against a page that sets out
// to attack the machine: the tab's process is, and it is a weak one. A page
// that only draws itself with JavaScript shows what it has without it.
//
// What a browser keeps between two runs it keeps in its profile
// (`profile.ts`): the cookies, `localStorage`, `sessionStorage` and
// IndexedDB of every site, in one database every tab's process shares, the
// HTTP cache in a second beside it, and the tabs it had open, which come back with their histories when it starts
// again. `BROWSER_PROFILE=temp` (or `--temp-profile`) runs with a profile
// that goes when the browser does, `BROWSER_PROFILE=<dir>` with another, and
// `BROWSER_RESTORE=0` without the last session's tabs.
//
// Keys, on the platform's shortcut modifier — Ctrl on X11, Cmd on macOS:
//
//   T  new tab         W  close tab       L / F6  the address bar
//   R  reload (Shift: past the cache)    [ ]  back, forward (and Alt+←/→)
//   1–9  a tab by place    + − 0  zoom    Ctrl+Tab / Ctrl+Shift+Tab  cycle
//
// A middle click, or a click with the modifier held, opens a link in a new
// tab behind this one; a middle click on a tab closes it.
//
// The Develop menu — in the macOS menu bar, the desktop's panel where it
// has one, and drawn over the tab strip elsewhere — opens a tab's developer
// tools (`devtools/`), docked under its page: ⌥⌘I or Ctrl+Shift+I (and
// F12) for the tools, ⌥⌘J or Ctrl+Shift+J for the console, ⇧⌘C or
// Ctrl+Shift+C to choose an element in the page. Inspect, in the page's own
// menu, opens them on the element under the pointer. The same menu docks
// them on any side but the top, and holds the browser's two settings for a
// page: whether a site's scripts run, and the User-Agent every tab sends.
//
// Full screen — the green button on a Mac, the window manager's on X11 —
// gives the page the whole screen: the strip and the toolbar come back while
// the pointer is at the top edge or over them, and while the address bar has
// the focus.
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type { ReactElement } from 'react';
import {
  Button,
  Frame,
  Icon,
  MenuBar,
  ThemeProvider,
  createRoot,
  matchesShortcut,
  useFileDialog,
  useSupports,
  useTheme,
  useTitleBar,
  useWindowState,
} from 'react-x11';
import type {
  DrawnNode,
  FrameComponentProps,
  FrameError,
  FrameProps,
  KeyboardEvent as X11KeyboardEvent,
  LayoutEvent,
  MenuBarMenu,
  MouseEvent as X11MouseEvent,
  NtkWindow,
  TextInputNode,
} from 'react-x11';
import {
  XK_DELETE,
  XK_DOWN,
  XK_ESCAPE,
  XK_RETURN,
  XK_UP,
} from 'react-x11/keysyms';

import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../src/tabs/index.js';
import { displayUrl, urlFromInput } from './address.js';
import { presetFor, userAgentPresets } from './useragents.js';
import type { TabIcon } from './favicon.js';
import Page, { DEFAULT_USER_AGENT } from './page.js';
import type {
  History,
  HistoryEntry,
  LinkTarget,
  LoadHow,
  PageProps,
} from './page.js';
import { acceptFilters, safeFilename } from '../../src/html/index.js';
import type { PostData } from '../../src/html/index.js';
import {
  MENU_COMMANDS,
  developShortcuts,
  historyShortcut,
  shortcuts,
} from './keys.js';
import type { Command } from './keys.js';
import { DOCK_SIDES } from './devtools/model.js';
import './host-rules.js';
import { RemoteDebuggingEndpoint } from './remote/endpoint.js';
import type { DevtoolsPanel, DockSide } from './devtools/model.js';
import { DownloadShelf } from './shelf.js';
import { PermissionBar, QUESTIONS } from './permissions.js';
import type { PermissionAsk } from './permissions.js';
import { downloadsDir, freeName } from './downloads.js';
import type { DownloadState } from './downloads.js';
import { HISTORY, HOME, fileName } from './pages.js';
import { BrowsingHistory } from './history.js';
import { HistoryView } from './history-page.js';
import { SiteIcon } from './site-icon.js';
import { Suggestions, suggestionsFor } from './suggestions.js';
import type { OpenTab, Suggestion } from './suggestions.js';
import {
  PROFILE_DIR,
  openProfile,
  readPreferences,
  readSession,
  savePreferences,
  saveSession,
  tabKey,
} from './profile.js';
import type { Preferences, SavedSession } from './profile.js';
import { sparePanes } from './spare-pane.js';
import { shown, started, wakeAfter, wakeNext } from './tab-start.js';
import type { PageStart } from './tab-start.js';

/** What another application may drop on a page. */
const TAKES_FROM_OUTSIDE = ['files', 'uris', 'text'];

/** The pane each tab's page runs in: `page.tsx`'s default export. */
// as source under `tsx`, and compiled in the `bradawl` package
// (`packages/browser/`), where the file beside this one is `.js`
const PAGE = new URL(
  import.meta.url.endsWith('.tsx') ? './page.tsx' : './page.js',
  import.meta.url,
);

/**
 * How a page's process is started, after the browser's own flags, so these
 * win where the two disagree:
 *
 *  - `--max-old-space-size`: what it may hold, in megabytes of V8's old
 *    space. A page whose script allocates without end — which no `node:vm`
 *    context bounds — ends its own tab there, and not the machine's
 *    memory. Node enforces it; Bun 1.4 passes the flag on and enforces
 *    nothing (core's `docs/frame.md`). `BROWSER_PANE_HEAP_MB` sets it.
 *  - `--wasm-max-mem-pages`: how much `WebAssembly.Memory` a page may
 *    grow, in 64 KiB pages — the old-space bound does not count it, so a
 *    page could hold a half-gigabyte of wasm memory under a small heap
 *    cap. `BROWSER_PANE_WASM_MB` sets it, in megabytes. (ArrayBuffers are
 *    out of every flag; the pane watches its own resident size for those,
 *    `page.tsx`, past a cap these two bounds are part of.)
 *  - `--experimental-vm-modules`: what makes Node call the host for a
 *    page's `import()`, which fails there with the page's own error, and
 *    `vm.SourceTextModule`, which its module scripts run on; without it
 *    Node refuses an `import()` with an error of the host's, which reaches
 *    the host's `Function`, and the engine runs no script
 *    (`SCRIPTS_CONTAINED`). Bun needs no flag. The warning the flag prints
 *    in every pane is left out.
 */
const PANE_FLAGS = [
  `--max-old-space-size=${Number(process.env.BROWSER_PANE_HEAP_MB) || 1024}`,
  // in 64 KiB pages: megabytes × 16
  `--wasm-max-mem-pages=${(Number(process.env.BROWSER_PANE_WASM_MB) || 512) * 16}`,
  '--experimental-vm-modules',
  '--disable-warning=ExperimentalWarning',
];

/**
 * The environment a page's pane starts with, cut to what a windowed Node
 * process needs. A pane inherits the browser's environment (core's
 * `paneEnv` starts from `process.env`), which on a developer's machine
 * carries tokens, cloud credentials and `npm_config_*` secrets a page's
 * scripts have no business near. `<Frame env>` takes `undefined` to mean
 * "drop this one", so everything outside the allow-list below is dropped;
 * what stays is the display, the locale, the paths and this example's own
 * `BROWSER_*`/`REACT_X11_*` switches. It is a policy, not a boundary — the
 * `node:vm` sandbox does not read the environment either way — and it is
 * deliberately generous, so widen it rather than let the pane fail to
 * start.
 */
const PANE_ENV: Record<string, string | undefined> = (() => {
  const keep =
    /^(PATH|HOME|USER|LOGNAME|SHELL|PWD|TMPDIR|LANG|LC_[A-Z]+|LANGUAGE|TZ|TERM|DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|XDG_[A-Z_]+|NODE_[A-Z_]*|BROWSER_[A-Z_]+|REACT_X11_[A-Z_]+)$/;
  const out: Record<string, string | undefined> = {};
  for (const name of Object.keys(process.env)) {
    if (!keep.test(name)) out[name] = undefined;
  }
  return out;
})();

// --- the model ---------------------------------------------------------------

/**
 * One entry of a tab's history. The history is the page's process's — one
 * `HtmlSessionHistory` a tab, which a page's own `pushState` and fragments
 * write to as well as every document shown — and the page tells the browser
 * of it as it changes (`PageProps.onHistory`), so the address bar follows a
 * single-page app from route to route, and Back goes back one of them. This
 * is that history, mirrored: an entry's document, by the id of the
 * navigation that loaded it, is what its title, icon and POST are kept by.
 */
type Entry = HistoryEntry;

/** What the browser keeps of a document a navigation loaded. */
interface DocInfo {
  title: string | null;
  icon: TabIcon | null;
  /** The form data it answered, where a POST loaded it: a reload sends it
   *  again. */
  post: PostData | null;
  /** Whether it is the browser's own page saying none could be shown. */
  failed: boolean;
}

interface Navigation {
  seq: number;
  url: string;
  /** How its document comes into the history (`LoadHow`), and for a step
   *  to a document the page has let go, the entry's key. */
  how: LoadHow;
  key: string;
  /** Past the cache: a reload with Shift. */
  fresh: boolean;
  /** A form's POST, or null for a GET. */
  post: PostData | null;
}

/** A step the page is asked to take in the history: Back or Forward, or a
 *  fragment of the document shown, typed. */
interface Step {
  seq: number;
  delta: number;
  url: string;
}

interface Tab {
  id: string;
  /** What its `sessionStorage` is kept by in the profile, kept across a
   *  restart with the tab. */
  key: string;
  /** The history as the page last told it, and as it told it (JSON), which
   *  a page process that is new to the tab starts from. */
  entries: Entry[];
  index: number;
  history: string;
  /** What is kept of each document an entry is of, by its id. */
  docs: ReadonlyMap<number, DocInfo>;
  /** The document that arrived last, kept until the history has it. */
  last: number;
  /** The navigation in progress, until its document has all arrived. */
  loading: Navigation | null;
  /** The last step the page was asked to take. */
  step: Step | null;
  zoom: number;
  /** Put the caret in the address bar when the tab first shows. */
  focusAddress: boolean;
  devtools: Devtools;
  /** Whether its page has started: a restored tab not shown waits for the
   *  one shown to load first (`tab-start.ts`). */
  page: PageStart;
  /** The title a restored tab's page had at `url`, the session's, shown
   *  for it until its page says one: a tab held has no page to say it. */
  kept: { url: string; title: string } | null;
}

/** A tab's developer tools, which its page draws under itself. */
interface Devtools {
  open: boolean;
  /** The panel last asked for, and whether that ask was to choose an
   *  element in the page. */
  panel: DevtoolsPanel;
  pick: boolean;
  /** Counts the asks: each new one shows its panel. */
  ask: number;
}

const DEVTOOLS_CLOSED: Devtools = {
  open: false,
  panel: 'elements',
  pick: false,
  ask: 0,
};

interface State {
  tabs: Tab[];
  active: string;
}

type Action =
  | { type: 'open'; id: string; nav: Navigation; background: boolean }
  | { type: 'close'; id: string; fallback: Tab }
  | { type: 'select'; id: string }
  | { type: 'navigate'; id: string; nav: Navigation }
  | {
      type: 'commit';
      id: string;
      seq: number;
      title: string | null;
      posted: boolean;
      failed: boolean;
    }
  | { type: 'finish'; id: string; seq: number }
  | { type: 'stop'; id: string }
  /** The next held tab, started (`tab-start.ts`). */
  | { type: 'wake' }
  | { type: 'history'; id: string; history: string }
  | { type: 'step'; id: string; step: Step }
  | {
      type: 'meta';
      id: string;
      doc: number;
      title?: string | null;
      icon?: TabIcon | null;
    }
  | { type: 'zoom'; id: string; zoom: number }
  | { type: 'focused'; id: string }
  | {
      type: 'devtools';
      id: string;
      /** Open them, close them, or flip them. */
      open: boolean | 'toggle';
      panel?: DevtoolsPanel;
      pick?: boolean;
    };

let counter = 0;
const nextId = (): number => ++counter;

function navigation(
  url: string,
  how: LoadHow = 'push',
  fresh = false,
  post: PostData | null = null,
  key = '',
): Navigation {
  return { seq: nextId(), url, how, key, fresh, post };
}

function emptyTab(
  id: string,
  nav: Navigation | null,
  focusAddress: boolean,
): Tab {
  return {
    id,
    key: tabKey(),
    entries: [],
    index: -1,
    history: '',
    docs: new Map(),
    last: 0,
    loading: nav,
    step: null,
    zoom: 1,
    focusAddress,
    devtools: DEVTOOLS_CLOSED,
    page: 'starting',
    kept: null,
  };
}

function newTab(url: string, focusAddress = false): Tab {
  return emptyTab(`tab-${nextId()}`, navigation(url), focusAddress);
}

/**
 * The tabs a session kept, open again: each with its key and its history,
 * which its page's process starts from and loads the entry it shows from
 * (`Page`'s "the entry shown has no document here"), or the address it was
 * loading where it had no history yet. Every tab but the one shown is held,
 * its page started once the shown one's has loaded (`tab-start.ts`).
 */
function restoredState(saved: SavedSession, start: string | null): State {
  const tabs = saved.tabs.map((kept): Tab => {
    let history: History | null = null;
    try {
      history = kept.history ? (JSON.parse(kept.history) as History) : null;
    } catch {
      history = null;
    }
    const tab = emptyTab(
      `tab-${nextId()}`,
      history?.entries.length ? null : navigation(kept.url || HOME),
      false,
    );
    const url = history?.entries[history.index]?.url ?? kept.url;
    const restored: Tab = {
      ...tab,
      key: kept.key,
      zoom: kept.zoom,
      page: 'held',
      kept: kept.title && url ? { url, title: kept.title } : null,
    };
    return history?.entries.length
      ? {
          ...restored,
          entries: history.entries,
          index: history.index,
          history: kept.history,
        }
      : restored;
  });
  let active = tabs[Math.min(Math.max(saved.active, 0), tabs.length - 1)].id;
  // an address on the command line opens in a tab of its own, shown
  if (start) {
    const tab = newTab(start);
    tabs.push(tab);
    active = tab.id;
  }
  return { tabs: shown(tabs, active), active };
}

/** The tabs as a session keeps them. */
function savedOf(state: State): SavedSession {
  return {
    version: 1,
    tabs: state.tabs.map((tab) => {
      const title = titleOf(tab);
      return {
        key: tab.key,
        history: tab.history,
        url: tab.loading?.url ?? tab.entries[tab.index]?.url ?? '',
        zoom: tab.zoom,
        ...(title && { title }),
      };
    }),
    active: Math.max(
      0,
      state.tabs.findIndex((tab) => tab.id === state.active),
    ),
  };
}

/** What is kept of the document an entry is of. */
function infoOf(tab: Tab, entry: Entry | undefined): DocInfo | undefined {
  return entry && tab.docs.get(entry.doc);
}

/** The title of what the tab shows: its document's, or the session's where
 *  its page has said none yet and shows what the session kept it for. */
function titleOf(tab: Tab): string | null {
  const entry = tab.entries[tab.index];
  const info = infoOf(tab, entry);
  if (info) return info.title;
  const url = entry?.url ?? tab.loading?.url;
  return tab.kept && tab.kept.url === url ? tab.kept.title : null;
}

/** The entry shown, loaded again: a reload, sending the POST that loaded
 *  it again where one did. */
function reloadOf(tab: Tab, fresh = false): Navigation | null {
  const entry = tab.entries[tab.index];
  if (!entry) return null;
  return navigation(
    entry.url,
    'reload',
    fresh,
    infoOf(tab, entry)?.post ?? null,
  );
}

function update(state: State, id: string, change: (tab: Tab) => Tab): State {
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? change(tab) : tab)),
  };
}

/** The browser's state after `action`, and never with the tab shown held. */
function reducer(state: State, action: Action): State {
  const next = apply(state, action);
  const tabs = shown(next.tabs, next.active);
  return tabs === next.tabs ? next : { ...next, tabs };
}

function apply(state: State, action: Action): State {
  switch (action.type) {
    case 'open': {
      const tab = emptyTab(
        action.id,
        action.nav,
        !action.background && action.nav.url === HOME,
      );
      const at = state.tabs.findIndex((t) => t.id === state.active);
      const tabs = [...state.tabs];
      tabs.splice(action.background ? at + 1 : tabs.length, 0, tab);
      return { tabs, active: action.background ? state.active : tab.id };
    }
    case 'close': {
      const at = state.tabs.findIndex((t) => t.id === action.id);
      if (at < 0) return state;
      const tabs = state.tabs.filter((t) => t.id !== action.id);
      // the last tab closed opens a fresh one rather than an empty window
      if (!tabs.length)
        return { tabs: [action.fallback], active: action.fallback.id };
      const active =
        state.active === action.id
          ? tabs[Math.min(at, tabs.length - 1)].id
          : state.active;
      return { tabs, active };
    }
    case 'select':
      return state.tabs.some((t) => t.id === action.id)
        ? { ...state, active: action.id }
        : state;
    case 'navigate':
      return update(state, action.id, (tab) => ({
        ...tab,
        loading: action.nav,
      }));
    case 'commit':
      // a document arrived, which the history will say where it is in
      return update(state, action.id, (tab) => {
        const nav = tab.loading;
        if (nav?.seq !== action.seq) return tab;
        const docs = new Map(tab.docs).set(nav.seq, {
          title: action.title,
          icon: null,
          post: action.posted ? nav.post : null,
          failed: action.failed,
        });
        return { ...tab, docs, last: nav.seq };
      });
    case 'history':
      return update(state, action.id, (tab) => {
        const { entries, index } = JSON.parse(action.history) as History;
        // what is kept of documents no entry is of any more is let go
        const kept = new Set(entries.map((e) => e.doc));
        kept.add(tab.last);
        if (tab.loading) kept.add(tab.loading.seq);
        const docs = new Map([...tab.docs].filter(([doc]) => kept.has(doc)));
        return { ...tab, entries, index, history: action.history, docs };
      });
    case 'finish':
      return update(state, action.id, (tab) =>
        tab.loading?.seq === action.seq
          ? started({ ...tab, loading: null })
          : tab,
      );
    case 'stop':
      return update(state, action.id, (tab) =>
        started({ ...tab, loading: null }),
      );
    case 'wake':
      return { ...state, tabs: wakeNext(state.tabs, state.active) };
    case 'step':
      // Back or Forward stops what is loading, and goes from where the
      // history is
      return update(state, action.id, (tab) => {
        const index = tab.index + action.step.delta;
        if (index < 0 || index >= tab.entries.length) return tab;
        return {
          ...tab,
          step: action.step,
          loading: action.step.delta ? null : tab.loading,
        };
      });
    case 'meta':
      return update(state, action.id, (tab) => {
        const was = tab.docs.get(action.doc);
        if (!was) return tab;
        const docs = new Map(tab.docs).set(action.doc, {
          ...was,
          title: action.title !== undefined ? action.title : was.title,
          icon: action.icon !== undefined ? action.icon : was.icon,
        });
        return { ...tab, docs };
      });
    case 'zoom':
      return update(state, action.id, (tab) => ({ ...tab, zoom: action.zoom }));
    case 'focused':
      return update(state, action.id, (tab) => ({
        ...tab,
        focusAddress: false,
      }));
    case 'devtools':
      return update(state, action.id, (tab) => {
        const was = tab.devtools;
        const open = action.open === 'toggle' ? !was.open : action.open;
        if (!open) return { ...tab, devtools: { ...was, open, pick: false } };
        return {
          ...tab,
          devtools: {
            open,
            panel: action.panel ?? was.panel,
            pick: !!action.pick,
            ask: was.ask + 1,
          },
        };
      });
  }
}

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

function zoomStep(zoom: number, direction: 1 | -1): number {
  const at = ZOOMS.findIndex((z) => z >= zoom - 0.001);
  const next = Math.max(0, Math.min(ZOOMS.length - 1, at + direction));
  return ZOOMS[next];
}

const withoutHash = (url: string): string => url.split('#')[0];

/** Go to a typed `url` in `tab`: a new entry, and a `#fragment` of the
 *  document the tab shows one the page takes without loading anything. */
function navigateIn(
  tab: Tab,
  url: string,
  dispatch: (action: Action) => void,
): void {
  const entry = tab.entries[tab.index];
  if (
    entry &&
    url.includes('#') &&
    withoutHash(url) === withoutHash(entry.url)
  ) {
    dispatch({
      type: 'step',
      id: tab.id,
      step: { seq: nextId(), delta: 0, url },
    });
    return;
  }
  dispatch({ type: 'navigate', id: tab.id, nav: navigation(url) });
}

/** Back or Forward, in `tab`'s history. */
function stepIn(
  tab: Tab,
  delta: number,
  dispatch: (action: Action) => void,
): void {
  dispatch({
    type: 'step',
    id: tab.id,
    step: { seq: nextId(), delta, url: '' },
  });
}

/**
 * Focus the address bar with its text selected, so what is typed replaces
 * it — what Ctrl+L does in every browser. `<textinput>` has no public call
 * for its own selection: `selectAll()` on a node is a selection surface's,
 * and a field selects all only on Ctrl+A or from its edit menu. So this
 * reaches the method those two share, where the field has it, and is the
 * one place this example leans on core's internals.
 */
function focusField(node: TextInputNode | null | undefined): void {
  if (!node) return;
  node.focus();
  const own = (node as unknown as { _selectAll?: () => void })._selectAll;
  if (typeof own === 'function') own.call(node);
}

// --- glyphs ---------------------------------------------------------------
//
// Core's icon set is affordances — chevrons, a close, a plus — and those
// come from it. A globe (`site-icon.tsx`) and a circular arrow are nouns and
// are drawn here, the line AGENTS.md draws for this package.

/** ↻: a circle open at the top, its end an arrowhead turning clockwise. */
function ReloadGlyph({ size = 14 }: { size?: number }): ReactElement {
  const theme = useTheme() as unknown as { text?: string };
  return (
    <canvas
      style={{ width: size, height: size }}
      onDraw={(ctx, info) => {
        const w = info.width;
        const c = w / 2;
        const r = w * 0.34;
        const from = (-35 * Math.PI) / 180;
        const to = (265 * Math.PI) / 180;
        ctx.strokeStyle = theme.text ?? '#2d3436';
        ctx.fillStyle = theme.text ?? '#2d3436';
        ctx.lineWidth = 1.5 * info.scale;
        ctx.beginPath();
        ctx.arc(c, c, r, from, to);
        ctx.stroke();
        // the head, at the end the stroke travels to, along its tangent
        const x = c + r * Math.cos(to);
        const y = c + r * Math.sin(to);
        const dx = -Math.sin(to);
        const dy = Math.cos(to);
        const h = w * 0.3;
        ctx.beginPath();
        ctx.moveTo(x + dx * h * 0.7, y + dy * h * 0.7);
        ctx.lineTo(
          x - dx * h * 0.3 + dy * h * 0.5,
          y - dy * h * 0.3 - dx * h * 0.5,
        );
        ctx.lineTo(
          x - dx * h * 0.3 - dy * h * 0.5,
          y - dy * h * 0.3 + dx * h * 0.5,
        );
        ctx.closePath();
        ctx.fill();
      }}
    />
  );
}

/** A turning arc, while a page loads. */
function Spinner({ size = 16 }: { size?: number }): ReactElement {
  const theme = useTheme() as unknown as { accent?: string };
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setPhase((p) => (p + 1) % 24), 60);
    return () => clearInterval(timer);
  }, []);
  return (
    <canvas
      style={{ width: size, height: size }}
      onDraw={(ctx, info) => {
        const c = info.width / 2;
        const start = (phase / 24) * Math.PI * 2;
        ctx.strokeStyle = theme.accent ?? '#2980b9';
        ctx.lineWidth = 2 * info.scale;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(c, c, c - 2 * info.scale, start, start + Math.PI * 1.4);
        ctx.stroke();
      }}
    />
  );
}

function TabGlyph({
  icon,
  loading,
}: {
  icon: TabIcon | null;
  loading: boolean;
}): ReactElement {
  return loading ? <Spinner /> : <SiteIcon icon={icon} />;
}

// --- the tab strip -----------------------------------------------------------

function TabLabel({
  tab,
  onClose,
}: {
  tab: Tab;
  onClose: () => void;
}): ReactElement {
  const entry = tab.entries[tab.index];
  const info = infoOf(tab, entry);
  const [hover, setHover] = useState(false);
  // a tab held is loading nothing yet, and shows what it will load
  const held = tab.page === 'held';
  const url = entry?.url ?? (held ? tab.loading?.url : undefined);
  const title =
    tab.loading && !entry && !held
      ? 'Loading…'
      : (titleOf(tab) ?? (url ? fileName(url) : 'New Tab'));
  return (
    <box
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, width: 188 }}
      // a middle click closes a tab, as it does in every browser
      onMouseUp={(ev: X11MouseEvent<DrawnNode>) => {
        if (ev.button === 2) onClose();
      }}
    >
      <TabGlyph icon={info?.icon ?? null} loading={!!tab.loading && !held} />
      <text
        style={{
          flexGrow: 1,
          flexShrink: 1,
          fontSize: 12,
          maxLines: 1,
          textOverflow: 'ellipsis',
        }}
      >
        {title}
      </text>
      <box
        role="button"
        aria-label="Close tab"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onClick={(ev: X11MouseEvent<DrawnNode>) => {
          // the trigger around this selects on a click; closing it must not
          ev.stopPropagation();
          onClose();
        }}
        style={{
          width: 18,
          height: 18,
          borderRadius: 9,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: hover ? '$border' : 'transparent',
        }}
      >
        <Icon name="close" size={8} />
      </box>
    </box>
  );
}

// --- one tab's toolbar ---------------------------------------------------------

interface ToolbarProps {
  tab: Tab;
  active: boolean;
  dispatch: (action: Action) => void;
  register: (id: string, input: TextInputNode | null) => void;
  /** The address bar took the focus, or gave it up. */
  onAddressFocus: (focused: boolean) => void;
  /** What the address bar completes from. */
  history: BrowsingHistory;
  /** The other tabs, which it offers to switch to. */
  openTabs: () => OpenTab[];
  /** An address was typed to go to, so the visit counts as typed. */
  onTyped: (tab: string) => void;
}

function Toolbar({
  tab,
  active,
  dispatch,
  register,
  onAddressFocus,
  history,
  openTabs,
  onTyped,
}: ToolbarProps): ReactElement {
  const entry = tab.entries[tab.index] ?? null;
  const input = useRef<TextInputNode | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  // a document that arrived replaces what was being typed — but not a page
  // moving to another of its routes, which would take the words from under
  // someone's fingers, and not the first document of a new tab, which is
  // no news to someone who started typing in its address bar while its
  // process started: that wiped the first second or so of what they typed
  const shownDoc = useRef(entry?.doc);
  useEffect(() => {
    const before = shownDoc.current;
    shownDoc.current = entry?.doc;
    if (before !== undefined) setDraft(null);
  }, [entry?.doc]);
  // The suggestions, offered while something is typed into the focused
  // field: `picked` is the row the arrow keys moved to, or null for the one
  // the text itself chooses
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [picked, setPicked] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const [forgotten, forgot] = useReducer((n: number) => n + 1, 0);
  const offering = active && focused && !dismissed && !!draft?.trim();
  // worked out as the text changes, not at every render: it reads all of the
  // history. `forgotten` counts the rows removed from the list itself.
  const offered = useMemo(
    () =>
      offering
        ? suggestionsFor(draft!, history, openTabs(), urlFromInput)
        : { rows: [], first: 0 },
    [offering, draft, history, forgotten],
  );
  const selected = Math.min(picked ?? offered.first, offered.rows.length - 1);

  useEffect(() => {
    register(tab.id, input.current);
    return () => register(tab.id, null);
  }, [tab.id]);
  useEffect(() => {
    if (!active || !tab.focusAddress) return;
    input.current?.focus();
    dispatch({ type: 'focused', id: tab.id });
  }, [active, tab.focusAddress]);

  const address =
    draft ??
    displayUrl(tab.loading && !entry ? tab.loading.url : (entry?.url ?? ''));
  const visit = (url: string) => {
    setDraft(null);
    setDismissed(true);
    onTyped(tab.id);
    navigateIn(tab, url, dispatch);
    // the keys are the page's once there is one to have them
    input.current?.blur();
  };
  const go = (text: string) => {
    const url = urlFromInput(text);
    if (url) visit(url);
  };
  const pick = (row: Suggestion) => {
    if (row.kind !== 'tab') return visit(row.url);
    setDraft(null);
    setDismissed(true);
    dispatch({ type: 'select', id: row.tab });
  };
  const busy = !!tab.loading;

  return (
    <box
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        paddingLeft: 8,
        paddingRight: 8,
        paddingTop: 6,
        paddingBottom: 6,
        borderBottomWidth: 1,
        borderColor: '$border',
        backgroundColor: '$surface',
      }}
    >
      <Button
        variant="ghost"
        size="small"
        aria-label="Back"
        disabled={tab.index <= 0}
        onPress={() => stepIn(tab, -1, dispatch)}
      >
        <Icon name="chevronLeft" size={10} />
      </Button>
      <Button
        variant="ghost"
        size="small"
        aria-label="Forward"
        disabled={tab.index >= tab.entries.length - 1}
        onPress={() => stepIn(tab, 1, dispatch)}
      >
        <Icon name="chevronRight" size={10} />
      </Button>
      <Button
        variant="ghost"
        size="small"
        aria-label={busy ? 'Stop' : 'Reload'}
        onPress={() => {
          if (busy) return dispatch({ type: 'stop', id: tab.id });
          const nav = reloadOf(tab);
          if (nav) dispatch({ type: 'navigate', id: tab.id, nav });
        }}
      >
        {busy ? <Icon name="close" size={9} /> : <ReloadGlyph />}
      </Button>
      <textinput
        ref={input}
        value={address}
        placeholder="Search, or enter an address"
        onChange={(ev) => {
          setDraft(ev.value);
          setDismissed(false);
          setPicked(null);
          setWidth(input.current?.getClientRects()[0]?.width ?? 0);
        }}
        onSubmit={(ev) => go(ev.value)}
        onFocus={() => {
          setFocused(true);
          onAddressFocus(true);
        }}
        onBlur={() => {
          setFocused(false);
          onAddressFocus(false);
        }}
        onKeyDown={(ev) => {
          const count = offered.rows.length;
          if (count && (ev.keysym === XK_UP || ev.keysym === XK_DOWN)) {
            ev.preventDefault();
            const by = ev.keysym === XK_UP ? -1 : 1;
            setPicked((selected + by + count) % count);
          } else if (count && ev.keysym === XK_RETURN) {
            ev.preventDefault();
            pick(offered.rows[selected]);
          } else if (count && ev.keysym === XK_DELETE && ev.shiftKey) {
            // as browsers have it: the highlighted suggestion is forgotten
            const row = offered.rows[selected];
            if (row.kind !== 'page') return;
            ev.preventDefault();
            history.remove(row.url);
            forgot();
          } else if (ev.keysym === XK_ESCAPE) {
            // the list goes first, then what was typed
            if (count) setDismissed(true);
            else setDraft(null);
          }
        }}
        // the field is the pill, so the focus ring core draws round it
        // follows its corners
        style={{
          flexGrow: 1,
          height: 30,
          marginLeft: 6,
          paddingLeft: 14,
          paddingRight: 14,
          borderRadius: 15,
          borderWidth: 1,
          borderColor: '$border',
          backgroundColor: '$background',
          fontSize: 13,
          color: '$text',
        }}
      />
      {offered.rows.length && width ? (
        <Suggestions
          anchor={input}
          width={width}
          rows={offered.rows}
          selected={selected}
          history={history}
          onPick={pick}
        />
      ) : null}
      {tab.zoom !== 1 ? (
        <Button
          variant="ghost"
          size="small"
          onPress={() => dispatch({ type: 'zoom', id: tab.id, zoom: 1 })}
        >
          {`${Math.round(tab.zoom * 100)}%`}
        </Button>
      ) : null}
    </box>
  );
}

/** A site, as its scripts' switch is kept: the origin of its pages. */
function siteOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** A site as a menu names it: its host, and local files as one. */
function siteLabel(url: string): string {
  try {
    const { protocol, host } = new URL(url);
    return protocol === 'file:' ? 'Local Files' : host;
  } catch {
    return url;
  }
}

/** The Dock Side submenu's rows. */
const DOCK_LABELS: Record<DockSide, string> = {
  left: 'Left',
  bottom: 'Bottom',
  right: 'Right',
};

// --- one tab's page ------------------------------------------------------------

type PaneTransport = FrameComponentProps['transport'];

interface TabPageProps {
  /** A page's question, which goes up above the tab it is from. */
  onAskPermission(tab: string, id: number, origin: string, name: string): void;
  /** The tab's last answer. */
  permissionAnswer: PageProps['permissionAnswer'];
  permissionsMoved: PageProps['permissionsMoved'];
  onForgetPermissions(origin: string): void;
  /** A tab's download's news, or `null` where its process ended. */
  onDownloadState(tab: string, state: DownloadState | null): void;
  /** The downloads the shelf asked to have stopped. */
  cancelDownloads: readonly string[];
  tab: Tab;
  /** Whether it is the tab showing, the only one whose page Tab goes to. */
  active: boolean;
  /** Whether the page's scripts run (`PageProps.scripts`). */
  scripts: boolean;
  /** The User-Agent the pane sends and names, or `null` for the default.
   *  A change respawns the pane, so the tab reloads under the new agent. */
  userAgent: string | null;
  /** The side of the page the developer tools dock on, and a move of it
   *  from their strip, which every tab shares. */
  dock: DockSide;
  onDock: (side: DockSide) => void;
  /** Run the page in this process rather than a pane of its own. */
  inline: boolean;
  transport?: PaneTransport;
  dispatch: (action: Action) => void;
  open: (url: string, background: boolean, post?: PostData | null) => string;
  onCommand: (command: Command) => void;
  /** Whether the browser's remote debugging is on, and where the tab's
   *  page says its agent listens. */
  remoteDebugging: boolean;
  onDebugPort: (tab: string, port: number) => void;
  /** The size a client set the page to, in CSS pixels, or null for the
   *  page area's. */
  viewport: { width: number; height: number } | null;
}

/**
 * A tab's page: `page.tsx` in a pane of its own, told which step of the
 * history to show and what to load, and telling the history what arrived.
 * The callbacks it is handed keep their identity for the tab's life, so a
 * render of the browser that changed nothing the page shows sends it
 * nothing (`<Frame>` compares the bag value by value).
 */
function TabPage({
  tab,
  active,
  scripts,
  userAgent,
  dock,
  onDock,
  inline,
  transport,
  dispatch,
  open,
  onCommand,
  onDownloadState,
  cancelDownloads,
  onAskPermission,
  permissionAnswer,
  permissionsMoved,
  onForgetPermissions,
  remoteDebugging,
  onDebugPort,
  viewport,
}: TabPageProps): ReactElement {
  const id = tab.id;
  const onTabDebugPort = useCallback(
    (port: number) => onDebugPort(id, port),
    [id, onDebugPort],
  );
  const latest = useRef(tab);
  latest.current = tab;

  const onCommit = useCallback(
    (
      seq: number,
      _url: string,
      title: string | null,
      posted: boolean,
      failed: boolean,
    ) => dispatch({ type: 'commit', id, seq, title, posted, failed }),
    [id, dispatch],
  );
  const onHistory = useCallback(
    (history: string) => dispatch({ type: 'history', id, history }),
    [id, dispatch],
  );
  const onFinish = useCallback(
    (seq: number) => dispatch({ type: 'finish', id, seq }),
    [id, dispatch],
  );
  const onMeta = useCallback(
    (
      doc: number,
      title: string | null | undefined,
      icon: TabIcon | null | undefined,
    ) => dispatch({ type: 'meta', id, doc, title, icon }),
    [id, dispatch],
  );
  // what the page goes to — a link, a form, `location` — is its own
  // navigation, which the history takes as the page planned it
  const onLink = useCallback(
    (url: string, target: LinkTarget, post: PostData | null) => {
      if (target !== 'here') return open(url, target === 'background', post);
      dispatch({
        type: 'navigate',
        id,
        nav: navigation(url, 'page', false, post),
      });
    },
    [id, dispatch, open],
  );
  // and an entry whose document the page no longer has, loaded again with
  // the POST that loaded it where one did
  const onLoad = useCallback(
    (url: string, how: LoadHow, key: string, doc: number) => {
      const post = latest.current.docs.get(doc)?.post ?? null;
      dispatch({
        type: 'navigate',
        id,
        nav: navigation(url, how, false, post, key),
      });
    },
    [id, dispatch],
  );
  const onTabDownload = useCallback(
    (state: DownloadState) => onDownloadState(id, state),
    [id, onDownloadState],
  );
  const onTabAsks = useCallback(
    (ask: number, origin: string, name: string) =>
      onAskPermission(id, ask, origin, name),
    [id, onAskPermission],
  );
  const onBringForward = useCallback(
    () => dispatch({ type: 'select', id }),
    [id, dispatch],
  );
  // a file input's dialog, on this window: the pane reads what was chosen
  const { openFile, saveFile } = useFileDialog();
  const [picked, setPicked] = useState<PageProps['picked']>(null);
  const [dropped, setDropped] = useState<PageProps['dropped']>(null);
  const landed = useRef(false);
  const onPickFiles = useCallback(
    (pick: number, multiple: boolean, accept: string[]) => {
      openFile({ multiple, filters: acceptFilters(accept) }).then(
        (paths) => setPicked({ id: pick, paths }),
        () => setPicked({ id: pick, paths: null }),
      );
    },
    [openFile],
  );
  // and a download's, one at a time: a pane writes to the path that comes
  // back and to no other, so the name is cleaned here, whatever the page's
  // process says it is, and starts as one that replaces nothing
  const [savePath, setSavePath] = useState<PageProps['savePath']>(null);
  const placing = useRef<Promise<unknown>>(Promise.resolve());
  const onSaveFile = useCallback(
    (ask: string, name: string) => {
      placing.current = placing.current.then(async () => {
        const defaultFolder = downloadsDir();
        const path = await saveFile({
          title: 'Save As',
          defaultFolder,
          defaultName: freeName(
            defaultFolder,
            safeFilename(name) || 'download',
          ),
        }).catch(() => null);
        setSavePath({ id: ask, path });
      });
    },
    [saveFile],
  );
  // the page's Inspect opened its tools, or their own button closed them
  const onDevtools = useCallback(
    (open: boolean) =>
      dispatch({ type: 'devtools', id, open, panel: 'elements' }),
    [id, dispatch],
  );

  const props: PageProps = {
    loadSeq: tab.loading?.seq ?? 0,
    loadUrl: tab.loading?.url ?? '',
    loadHow: tab.loading?.how ?? 'push',
    loadKey: tab.loading?.key ?? '',
    loadFresh: tab.loading?.fresh ?? false,
    loadPost: tab.loading?.post ?? null,
    stepSeq: tab.step?.seq ?? 0,
    stepDelta: tab.step?.delta ?? 0,
    stepUrl: tab.step?.url ?? '',
    history: tab.history,
    tabKey: tab.key,
    hidden: !active,
    zoom: tab.zoom,
    scripts,
    userAgent,
    devtools: tab.devtools.open,
    devtoolsPanel: tab.devtools.panel,
    devtoolsPick: tab.devtools.pick,
    devtoolsAsk: tab.devtools.ask,
    devtoolsDock: dock,
    onDevtools,
    onDevtoolsDock: onDock,
    onCommit,
    onFinish,
    onHistory,
    onMeta,
    onLink,
    onPickFiles,
    picked,
    dropped,
    onSaveFile,
    savePath,
    onDownloadState: onTabDownload,
    cancelDownloads,
    onAskPermission: onTabAsks,
    permissionAnswer,
    permissionsMoved,
    onForgetPermissions,
    onBringForward,
    onLoad,
    onCommand,
    remoteDebugging: remoteDebugging ? id : null,
    onDebugPort: onTabDebugPort,
  };

  // a size a client set is the page's from the page area's corner, the
  // rest of the area left empty, whatever size the window is
  const sized = viewport && {
    width: viewport.width,
    height: viewport.height,
    flexGrow: 0,
    flexShrink: 0,
    alignSelf: 'flex-start' as const,
  };
  if (inline) {
    return sized ? (
      <box style={{ ...sized, flexDirection: 'column' }}>
        <Page {...props} />
      </box>
    ) : (
      <Page {...props} />
    );
  }
  return (
    <box
      style={{ flexGrow: 1, flexDirection: 'column' }}
      // a pane has no window of its own for another application's drag to
      // land on: the page hears of it through a prop, and whether it takes
      // the drop is no answer that could come back in time
      dropAccept={TAKES_FROM_OUTSIDE}
      onDragOver={(ev) =>
        setDropped({
          phase: 'over',
          x: ev.localX,
          y: ev.localY,
          types: ev.types,
        })
      }
      // a drop leaves the page too, and that is no news of its own: in the
      // same batch, it took the drop's place
      onDragLeave={() => {
        if (!landed.current) setDropped({ phase: 'leave' });
        landed.current = false;
      }}
      onDrop={(ev) => {
        landed.current = true;
        setDropped({
          phase: 'drop',
          x: ev.localX,
          y: ev.localY,
          types: ev.types,
          paths: ev.files.flatMap((file) => (file.path ? [file.path] : [])),
          ...(ev.text !== undefined && { text: ev.text }),
        });
      }}
    >
      <Frame
        src={PAGE}
        props={props as unknown as FrameProps}
        transport={transport}
        execArgv={PANE_FLAGS}
        env={PANE_ENV}
        // A tab aside is still in the window, so its pane would be a stop in
        // the window's order, between the page showing and the tab strip:
        // Tab off the end of a page went on into the next tab's, off screen.
        focusable={active}
        style={{ flexGrow: 1, backgroundColor: '$background', ...sized }}
        // A backend with no way to show a pane says so before anything is
        // spawned, as an `embed` failure: the page runs here instead. Any
        // other failure is the page's process ending under it.
        fallback={({ error, restart }) =>
          error?.phase === 'embed' ? (
            <Page {...props} />
          ) : (
            <Stopped error={error} onReload={restart} />
          )
        }
        onExit={({ expected }) => {
          // a navigation the process was loading is not arriving
          if (!expected) dispatch({ type: 'stop', id });
          // nor is anything it was saving
          onDownloadState(id, null);
        }}
      />
    </box>
  );
}

/** A tab whose page's process ended. Reloading starts a new one, which
 *  finds it has no document for the step it is shown and asks for it. */
function Stopped({
  error,
  onReload,
}: {
  error: FrameError | null;
  onReload: () => void;
}): ReactElement {
  return (
    <box
      style={{
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: 24,
        backgroundColor: '$background',
      }}
    >
      <text style={{ fontSize: 20, color: '$text' }}>
        This tab’s page stopped
      </text>
      <text
        style={{
          fontSize: 12,
          color: '$textMuted',
          maxWidth: 560,
          maxLines: 4,
          textOverflow: 'ellipsis',
        }}
      >
        {error?.message ?? 'Its process ended.'}
      </text>
      <Button onPress={onReload}>Reload</Button>
    </box>
  );
}

/**
 * Where a tab that is not showing keeps its page: its process, its
 * document and where it was scrolled all stay, so the pane stays mounted —
 * at its full size, off to the side of the window, where the window clips
 * it away whole. Hidden the way `<TabsContent>` hides a panel,
 * `display: 'none'`, a `<foreign>` stays mapped and is squeezed to a pixel,
 * and the page inside would lay its whole document out again at that width
 * on every switch of tab, and again on the way back. X carries a window's
 * position in 16 bits, which is what bounds how far aside.
 *
 * Its full size is the size the window last held still at, not the size
 * it is now (`useSettledSize`). A pane that followed the window would lay
 * its page out again at every step of a drag — and on macOS draw it into a
 * new set of surfaces — as much work for each tab aside as for the one
 * showing, for pixels nobody sees. Brought to the window's size once the
 * window stops, the tab shown next is that size already, and showing it
 * lays nothing out.
 */
const ASIDE = -30000;

/** How long the window's size holds still before the tabs aside are
 *  brought to it. */
const SETTLE_MS = 200;

interface Size {
  width: number;
  height: number;
}

/** The size the tabs' area last held still at — null until it has — and
 *  the `onLayout` that watches the area. */
function useSettledSize(): [Size | null, (ev: LayoutEvent) => void] {
  const [size, setSize] = useState<Size | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onLayout = useCallback((ev: LayoutEvent) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => setSize({ width: ev.width, height: ev.height }),
      SETTLE_MS,
    );
  }, []);
  return [size, onLayout];
}

// --- the window --------------------------------------------------------------

export interface BrowserProps {
  /** Where the browser has been, kept by the host: absent, this run's
   *  alone, in memory. */
  history?: BrowsingHistory;
  start?: string;
  /** A seam for screenshots; by default the browser, and every page's
   *  `prefers-color-scheme`, follow the desktop. */
  colorScheme?: 'light' | 'dark' | 'system';
  /** Run every page in this process rather than a pane of its own. */
  inline?: boolean;
  /** How a page's pane is started — `<Frame transport>`, the seam a test
   *  runs panes through without forking. */
  paneTransport?: PaneTransport;
  /** Whether a site's scripts run where nobody switched them on or off for
   *  it, at the start: Develop › JavaScript › Run Scripts by Default
   *  changes it. Default: `BROWSER_SCRIPTS=1`. */
  scripts?: boolean;
  /** Told when that default changes, to keep for the next run. */
  onScriptsByDefault?: (on: boolean) => void;
  /** The last session's tabs, to open again in place of `start`'s alone:
   *  `start`, where given, opens beside them. */
  restore?: SavedSession | null;
  /** Told the tabs as they change, for the next run to restore. */
  onSession?: (session: SavedSession) => void;
  /** A tab closed, whose `sessionStorage` the profile can let go. */
  onTabClosed?: (key: string) => void;
  /** A user answered a page, for the profile to keep. */
  onPermission?: (
    origin: string,
    name: string,
    state: 'granted' | 'denied',
  ) => void;
  /** Forget what a user said to an origin. */
  onForgetPermissions?: (origin: string) => void;
  /** The sites whose scripts someone switched on or off, as last kept. */
  sites?: [site: string, on: boolean][];
  /** Told the sites' switches as they change. */
  onSites?: (sites: [site: string, on: boolean][]) => void;
  /** The User-Agent preset in force, by id, as last kept (`useragents.ts`);
   *  absent means the default. */
  userAgent?: string;
  /** Told when the chosen User-Agent preset changes, to keep for next run. */
  onUserAgent?: (id: string) => void;
  /** The side the developer tools dock on, as last kept. Default:
   *  `'bottom'`. */
  devtoolsDock?: DockSide;
  /** Told when they move to another side. */
  onDevtoolsDock?: (side: DockSide) => void;
  /** Open the Chrome DevTools Protocol on this port of the loopback
   *  interface, 0 for any (`--remote-debugging-port`): `remote/`. Null or
   *  absent, none. */
  remoteDebuggingPort?: number | null;
}

/**
 * Whether the strip and the toolbar show. Always, but in full screen, where
 * they step aside for the page as a browser's do and come back while the
 * pointer is at the window's top edge or over them, or while the address bar
 * has the focus. Leaving them hides them a moment later, so a pointer that
 * crosses a gap on its way between the two does not make them flicker.
 *
 * `fullscreen` turns as the transition begins, before the animation, so the
 * chrome goes while the window grows rather than after it.
 */
function useChrome(fullscreen: boolean) {
  const [hover, setHover] = useState(false);
  const [typing, setTyping] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);
  // out of full screen, a hover from before it does not hold them open
  useEffect(() => {
    if (!fullscreen) setHover(false);
  }, [fullscreen]);
  return {
    shown: !fullscreen || hover || typing,
    enter: () => {
      cancel();
      setHover(true);
    },
    leave: () => {
      cancel();
      timer.current = setTimeout(() => setHover(false), CHROME_LINGER_MS);
    },
    setTyping,
  };
}

/** How long the chrome stays after the pointer leaves it in full screen. */
const CHROME_LINGER_MS = 400;

/** The title bar the window asks for, where the tab strip is in it: macOS,
 *  and Wayland where the frame is the app's own. The window buttons are centred in it, and the labels of the tabs are 3px
 *  below the middle of their 40px strip, which hangs 6px from the top. */
const TITLE_BAR = 46;

export function Browser({
  start = HOME,
  colorScheme = 'system',
  inline = false,
  paneTransport,
  scripts = process.env.BROWSER_SCRIPTS === '1',
  restore = null,
  onSession,
  onTabClosed,
  onPermission,
  onForgetPermissions,
  sites: keptSites,
  onSites,
  userAgent: keptUserAgent,
  onUserAgent,
  onScriptsByDefault,
  devtoolsDock: keptDock = 'bottom',
  onDevtoolsDock,
  remoteDebuggingPort = null,
  history: keptHistory,
}: BrowserProps): ReactElement {
  const [state, dispatch] = useReducer(reducer, start, (url) => {
    if (restore?.tabs.length) {
      return restoredState(restore, url === HOME ? null : url);
    }
    const tab = newTab(url, url === HOME);
    return { tabs: [tab], active: tab.id };
  });
  // the tabs as they change, for the next run; and a closed tab's session
  // let go
  const sessionNow = useRef(onSession);
  sessionNow.current = onSession;
  useEffect(() => sessionNow.current?.(savedOf(state)), [state]);
  const keys = useRef(new Set(state.tabs.map((tab) => tab.key)));
  useEffect(() => {
    const now = new Set(state.tabs.map((tab) => tab.key));
    for (const key of keys.current) if (!now.has(key)) onTabClosed?.(key);
    keys.current = now;
  }, [state.tabs]);
  // Where the browser has been (`history.ts`): each tab's entry is a visit
  // the first time the tab shows it at that address, and its document's
  // title and icon are the page's as they come. A restored tab's entries
  // were visited by the run that kept them.
  const [history] = useState(() => keptHistory ?? new BrowsingHistory());
  const [seen] = useState(
    () =>
      new Set(
        state.tabs.flatMap((tab) =>
          tab.entries.map((e) => `${tab.id} ${e.id} ${e.url}`),
        ),
      ),
  );
  const typedIn = useRef(new Set<string>());
  const onTyped = useCallback((tab: string) => {
    typedIn.current.add(tab);
  }, []);
  useEffect(() => {
    for (const tab of state.tabs) {
      const entry = tab.entries[tab.index];
      const info = infoOf(tab, entry);
      // a restored tab's entry has no document until its page has one
      if (!entry || !info || info.failed) continue;
      const key = `${tab.id} ${entry.id} ${entry.url}`;
      if (!seen.has(key)) {
        seen.add(key);
        history.visit(entry.url, typedIn.current.delete(tab.id));
      }
      if (info.title) history.title(entry.url, info.title);
      if (info.icon) history.icon(entry.url, info.icon);
    }
  }, [state.tabs]);
  // The next tab's process, started before it is asked for, where the
  // browser starts its own (`spare-pane.ts`); `BROWSER_SPARE_PANE=0` turns
  // it off.
  const [spares] = useState(() =>
    inline || paneTransport || process.env.BROWSER_SPARE_PANE === '0'
      ? null
      : sparePanes({ execArgv: PANE_FLAGS, env: PANE_ENV }),
  );
  useEffect(() => () => spares?.dispose(), [spares]);
  const cocoa = useSupports('nativeControls');
  /** The shortcut modifier, as a chord names it. */
  const mod = cocoa ? 'Super' : 'Control';
  const inputs = useRef(new Map<string, TextInputNode | null>());
  const register = useCallback((id: string, node: TextInputNode | null) => {
    if (node) inputs.current.set(id, node);
    else inputs.current.delete(id);
  }, []);

  const active = state.tabs.find((t) => t.id === state.active) ?? state.tabs[0];
  const entry = active.entries[active.index];
  const [settled, onAreaLayout] = useSettledSize();
  // The tabs a session left held start one at a time, once those starting
  // before them have loaded, the shown one first (`tab-start.ts`): the time
  // is counted from the last change to which tabs are starting.
  const wake = wakeAfter(state.tabs);
  const starting = state.tabs
    .filter((tab) => tab.page === 'starting')
    .map((tab) => tab.id)
    .join(' ');
  useEffect(() => {
    if (wake === null) return;
    const timer = setTimeout(() => dispatch({ type: 'wake' }), wake);
    return () => clearTimeout(timer);
  }, [wake, starting]);
  // and a held tab has no page yet: its process starts as it does
  const pages = state.tabs.filter((tab) => tab.page !== 'held');

  const windowRef = useRef<NtkWindow | null>(null);
  const { fullscreen } = useWindowState(windowRef);
  // the strip draws in the title bar where it can, past the window buttons
  const titleBar = useTitleBar(windowRef);
  const chrome = useChrome(fullscreen);
  // a tab that opens on its address bar shows the bar to type in
  const chromeShown = chrome.shown || active.focusAddress;
  // Ctrl+L in full screen: the field is focused once it is shown again
  const [addressWanted, setAddressWanted] = useState(false);
  // what the tabs have saved and are saving, and what the shelf has stopped
  const [downloads, setDownloads] = useState<readonly DownloadState[]>([]);
  const [cancelled, setCancelled] = useState<readonly string[]>([]);
  const tabOf = useRef(new Map<string, string>());
  const onDownloadState = useCallback(
    (tab: string, state: DownloadState | null) => {
      if (state) tabOf.current.set(state.id, tab);
      setDownloads((all) => {
        // a process that ended takes what it was saving with it
        if (!state) {
          return all.map((item) =>
            item.state === 'running' && tabOf.current.get(item.id) === tab
              ? { ...item, state: 'failed', error: 'The tab closed.' }
              : item,
          );
        }
        return all.some((item) => item.id === state.id)
          ? all.map((item) => (item.id === state.id ? state : item))
          : [...all, state];
      });
    },
    [],
  );
  // What pages have asked their user, oldest first, a tab's at the top of
  // that tab; and the answers, which go back as props.
  const [asks, setAsks] = useState<readonly PermissionAsk[]>([]);
  const [answers, setAnswers] = useState<
    ReadonlyMap<string, NonNullable<PageProps['permissionAnswer']>>
  >(new Map());
  const [permissionsMoved, setPermissionsMoved] =
    useState<PageProps['permissionsMoved']>(null);
  const onAskPermission = useCallback(
    (tab: string, id: number, origin: string, name: string) =>
      setAsks((all) => [...all, { tab, id, origin, name }]),
    [],
  );
  const onAnswer = (ask: PermissionAsk, state: 'granted' | 'denied' | null) => {
    if (state) onPermission?.(ask.origin, ask.name, state);
    setAsks((all) => all.filter((a) => a !== ask));
    setAnswers((all) => new Map(all).set(ask.tab, { id: ask.id, state }));
    if (state) {
      setPermissionsMoved((last) => ({
        n: (last?.n ?? 0) + 1,
        origin: ask.origin,
        names: [ask.name],
      }));
    }
  };
  const onForget = useCallback((origin: string) => {
    onForgetPermissions?.(origin);
    setPermissionsMoved((last) => ({
      n: (last?.n ?? 0) + 1,
      origin,
      names: Object.keys(QUESTIONS),
      forgot: true,
    }));
  }, []);
  const asked = asks.find((a) => a.tab === active.id);
  useEffect(() => {
    if (!addressWanted || !chromeShown) return;
    setAddressWanted(false);
    focusField(inputs.current.get(active.id));
  }, [addressWanted, chromeShown]);

  // Which sites run their scripts: each site's switch, where someone
  // flipped it, and `scripts` for the rest. A site is an origin, as a
  // browser's site settings are kept.
  const [sites, setSites] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(keptSites ?? []),
  );
  const sitesTold = useRef(sites);
  useEffect(() => {
    if (sitesTold.current === sites) return;
    sitesTold.current = sites;
    onSites?.([...sites]);
  }, [sites]);
  // and the default for the rest, which the Develop menu turns on and off
  const [byDefault, setByDefault] = useState(scripts);
  // a new tab's first page likely runs its scripts where that is the default
  useEffect(() => spares?.setScripts(byDefault), [spares, byDefault]);
  const scriptsFor = (url: string): boolean =>
    sites.get(siteOf(url)) ?? byDefault;
  /** The page shown in `tab` loaded again where what its scripts do moved:
   *  a document's scripts are run or not as it is made. */
  const reloadFor = (tab: Tab, was: boolean, now: boolean) => {
    const nav = was !== now && reloadOf(tab);
    if (nav) dispatch({ type: 'navigate', id: tab.id, nav });
  };
  /** A site's switch: on, off, or `null` to go back to the default. */
  const switchSite = (tab: Tab, on: boolean | null) => {
    const url = tab.entries[tab.index]?.url;
    if (!url) return;
    const was = scriptsFor(url);
    const site = siteOf(url);
    setSites((all) => {
      const next = new Map(all);
      if (on === null) next.delete(site);
      else next.set(site, on);
      return next;
    });
    reloadFor(tab, was, on ?? byDefault);
  };
  const switchDefault = (on: boolean) => {
    const url = entry?.url;
    const was = url ? scriptsFor(url) : byDefault;
    setByDefault(on);
    onScriptsByDefault?.(on);
    // the page in view follows where its site has no switch of its own
    if (url && !sites.has(siteOf(url))) reloadFor(active, was, on);
  };

  // The User-Agent every tab sends and names: the browser's one setting,
  // not a tab's. The presets name the host's OS, so they are worked out
  // once from `process.platform`. The chosen string is a prop every page
  // reads (`TabPage`), so a change reaches each running pane, which sets it
  // on its network for the next request; the active tab reloads so the agent
  // shows on the page in view at once, the way a browser's UA override
  // applies on the next load. Other tabs take it on their next navigation.
  const userAgents = useMemo(() => userAgentPresets(process.platform), []);
  const [userAgentId, setUserAgentId] = useState(
    () => presetFor(userAgents, keptUserAgent).id,
  );
  const userAgentValue = presetFor(userAgents, userAgentId).value;
  const chooseUserAgent = (nextId: string): void => {
    if (nextId === userAgentId) return;
    setUserAgentId(nextId);
    onUserAgent?.(nextId);
    const nav = reloadOf(active);
    if (nav) dispatch({ type: 'navigate', id: active.id, nav });
  };

  // The side the developer tools dock on: the browser's, as a browser
  // keeps it, so every tab's tools open where the last were put. A page
  // hears of a move from its tools' strip through a callback that keeps its
  // identity, as every callback a pane is handed does.
  const [dock, setDock] = useState<DockSide>(keptDock);
  const chooseDock = (side: DockSide) => {
    if (side === dock) return;
    setDock(side);
    onDevtoolsDock?.(side);
  };
  const latestDock = useRef(chooseDock);
  latestDock.current = chooseDock;
  const onDock = useCallback((side: DockSide) => latestDock.current(side), []);

  const open = useCallback(
    (url: string, background: boolean, post: PostData | null = null) => {
      const id = `tab-${nextId()}`;
      dispatch({
        type: 'open',
        id,
        nav: navigation(url, 'push', false, post),
        background,
      });
      return id;
    },
    [],
  );
  const close = (id: string) =>
    dispatch({ type: 'close', id, fallback: newTab(HOME, true) });
  // A page a form's POST loaded is loaded by sending the POST again — the
  // browser would otherwise show what a GET of its URL gets, which is
  // usually a different page. Browsers ask before they do; this one sends
  // what the person sent a moment ago, to the site they sent it to.
  const reload = (fresh: boolean) => {
    const nav = reloadOf(active, fresh);
    if (nav) dispatch({ type: 'navigate', id: active.id, nav });
  };
  const cycle = (by: number) => {
    const at = state.tabs.findIndex((t) => t.id === active.id);
    const next = state.tabs[(at + by + state.tabs.length) % state.tabs.length];
    dispatch({ type: 'select', id: next.id });
  };
  const selectAt = (n: number) => {
    const tab = n === 9 ? state.tabs[state.tabs.length - 1] : state.tabs[n - 1];
    if (tab) dispatch({ type: 'select', id: tab.id });
  };
  const zoom = (to: number) =>
    dispatch({ type: 'zoom', id: active.id, zoom: to });

  // The Chrome DevTools Protocol, where the browser was started with a
  // port for it (`remote/endpoint.ts`): the tabs listed as targets, and
  // each tab's page an agent of its own, which says where it listens.
  const [debugPorts, setDebugPorts] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const onDebugPort = useCallback(
    (tab: string, port: number) =>
      setDebugPorts((all) => new Map(all).set(tab, port)),
    [],
  );
  // what a client sized each tab's page to (`Emulation.
  // setDeviceMetricsOverride`), and the window's size (`Browser.
  // setWindowBounds`), which nothing else changes but the window manager
  const [viewports, setViewports] = useState<
    ReadonlyMap<string, { width: number; height: number }>
  >(() => new Map());
  const [windowSize, setWindowSize] = useState({ width: 1180, height: 820 });
  const debugging = useRef({ open, close, state, userAgentValue, windowSize });
  debugging.current = { open, close, state, userAgentValue, windowSize };
  const [endpoint] = useState(() =>
    remoteDebuggingPort === null
      ? null
      : new RemoteDebuggingEndpoint({
          openTab: (url, background) =>
            debugging.current.open(urlFromInput(url) ?? url, background),
          closeTab: (id) => debugging.current.close(id),
          activateTab: (id) => dispatch({ type: 'select', id }),
          userAgent: () =>
            debugging.current.userAgentValue ?? DEFAULT_USER_AGENT,
          setViewport: (id, size) =>
            setViewports((all) => {
              const next = new Map(all);
              if (size) next.set(id, size);
              else next.delete(id);
              return next;
            }),
          scale: () =>
            (windowRef.current as { scale?: number } | null)?.scale ?? 1,
          windowBounds: () => {
            const wnd = windowRef.current as {
              width?: number;
              height?: number;
              scale?: number;
            } | null;
            // the window as it is, which the window manager may have
            // resized, where it says, in logical pixels
            const scale = wnd?.scale ?? 1;
            return wnd?.width && wnd.height
              ? {
                  width: Math.round(wnd.width / scale),
                  height: Math.round(wnd.height / scale),
                }
              : debugging.current.windowSize;
          },
          setWindowBounds: (bounds) =>
            setWindowSize((was) => ({
              width: Math.round(bounds.width ?? was.width),
              height: Math.round(bounds.height ?? was.height),
            })),
          quit: () => process.exit(0),
        }),
  );
  useEffect(() => {
    if (!endpoint || remoteDebuggingPort === null) return;
    endpoint.listen(remoteDebuggingPort).then(
      // what Chrome prints, which a client that started the browser reads
      // the browser's socket from
      () =>
        console.error(
          `\nDevTools listening on ${endpoint.webSocketDebuggerUrl}`,
        ),
      (error) => console.error('[browser] remote debugging:', error),
    );
    return () => endpoint.close();
  }, [endpoint]);
  useEffect(() => {
    endpoint?.update(
      state.tabs.map((tab) => ({
        id: tab.id,
        url: tab.entries[tab.index]?.url ?? tab.loading?.url ?? '',
        title: titleOf(tab) ?? '',
        port: debugPorts.get(tab.id) ?? null,
      })),
    );
  }, [endpoint, state.tabs, debugPorts]);
  // a tab closed takes its agent's port with it, and its page's size
  useEffect(() => {
    const ids = new Set(state.tabs.map((tab) => tab.id));
    if ([...debugPorts.keys()].some((id) => !ids.has(id))) {
      setDebugPorts((all) => new Map([...all].filter(([id]) => ids.has(id))));
    }
    if ([...viewports.keys()].some((id) => !ids.has(id))) {
      setViewports((all) => new Map([...all].filter(([id]) => ids.has(id))));
    }
  }, [state.tabs]);

  const openTabs = (): OpenTab[] =>
    state.tabs.flatMap((tab) => {
      const url = tab.entries[tab.index]?.url;
      return tab.id !== active.id && url && url !== HOME
        ? [{ id: tab.id, url, title: titleOf(tab) ?? '' }]
        : [];
    });
  /** The history page: here where the tab shown is new, else in a tab of
   *  its own, as browsers open it. */
  const showHistory = () => {
    if (entry?.url === HISTORY) return;
    if (!entry || entry.url === HOME) {
      navigateIn(active, HISTORY, dispatch);
    } else open(HISTORY, false);
  };
  // the history page is drawn here, over the tab's place
  const historyShown = entry?.url === HISTORY && !active.loading;

  const run = (command: Command) => {
    switch (command) {
      case 'history':
        return showHistory();
      case 'newTab':
        return open(HOME, false);
      case 'closeTab':
        return close(active.id);
      case 'address':
        if (chromeShown) return focusField(inputs.current.get(active.id));
        chrome.setTyping(true);
        return setAddressWanted(true);
      case 'reload':
        return reload(false);
      case 'reloadFresh':
        return reload(true);
      case 'back':
        return stepIn(active, -1, dispatch);
      case 'forward':
        return stepIn(active, 1, dispatch);
      case 'nextTab':
        return cycle(1);
      case 'previousTab':
        return cycle(-1);
      case 'zoomIn':
        return zoom(zoomStep(active.zoom, 1));
      case 'zoomOut':
        return zoom(zoomStep(active.zoom, -1));
      case 'zoomReset':
        return zoom(1);
      case 'stop':
        return dispatch({ type: 'stop', id: active.id });
      case 'devtools':
        return dispatch({ type: 'devtools', id: active.id, open: 'toggle' });
      case 'console':
        return dispatch({
          type: 'devtools',
          id: active.id,
          open: true,
          panel: 'console',
        });
      case 'pick':
        return dispatch({
          type: 'devtools',
          id: active.id,
          open: true,
          panel: 'elements',
          pick: true,
        });
      case 'viewSource':
        if (entry && /^(https?|file):/.test(entry.url)) {
          open(`view-source:${entry.url}`, false);
        }
        return;
      default:
        return selectAt(Number(command.slice(3)));
    }
  };
  // Checked in the window's `onKeyDown` rather than bound as accelerators.
  // While a page has the focus a key is on its way into the page's pane,
  // and an accelerator runs only after the focused element's own default
  // action — a pane's is to forward the key — so it would never see one. A
  // handler on the window sees every key first, and a key it takes
  // (`preventDefault`) goes no further. A page the pointer rests on is sent
  // keys past all of this on X11, and passes the chords back (`keys.ts`).
  const chords = shortcuts(mod).filter(
    ([command]) => !MENU_COMMANDS.has(command),
  );
  const onKeyDown = (ev: X11KeyboardEvent) => {
    for (const [command, shortcut] of chords) {
      if (!matchesShortcut(ev, shortcut)) continue;
      // Escape is the page's, or the address bar's, unless there is a load
      // to stop
      if (command === 'stop' && !active.loading) return;
      ev.preventDefault();
      run(command);
      return;
    }
  };
  // what a page passes back is the same command, from the tab it is in
  const latestRun = useRef(run);
  latestRun.current = run;
  const onCommand = useCallback(
    (command: Command) => latestRun.current(command),
    [],
  );

  const title = titleOf(active) ?? (entry ? fileName(entry.url) : 'New Tab');

  // The Develop menu. Its items' chords are bound by the bar — and on macOS
  // answered by the system's menu bar — so the window's `onKeyDown` above
  // leaves them out (`DEVELOP`).
  const develop = new Map(developShortcuts(mod));
  // a page whose site has a switch: what the web and local files load
  const scriptable = !!entry && /^(https?|file):/.test(entry.url);
  const menus: MenuBarMenu[] = [
    {
      label: 'History',
      items: [
        {
          key: 'history',
          label: 'Show All History',
          shortcut: historyShortcut(mod),
          onSelect: () => run('history'),
        },
      ],
    },
    {
      label: 'Develop',
      items: [
        {
          key: 'devtools',
          label: 'Developer Tools',
          toggleType: 'checkmark',
          toggleState: active.devtools.open ? 1 : 0,
          shortcut: develop.get('devtools'),
          onSelect: () => run('devtools'),
        },
        {
          key: 'console',
          label: 'JavaScript Console',
          shortcut: develop.get('console'),
          onSelect: () => run('console'),
        },
        {
          key: 'pick',
          label: 'Select an Element in the Page',
          shortcut: develop.get('pick'),
          onSelect: () => run('pick'),
        },
        {
          key: 'dock',
          label: 'Dock Side',
          items: DOCK_SIDES.map((side) => ({
            key: `dock-${side}`,
            label: DOCK_LABELS[side],
            toggleType: 'radio',
            toggleState: side === dock ? 1 : 0,
            onSelect: () => chooseDock(side),
          })),
        },
        { key: 'rule', type: 'separator' },
        {
          key: 'source',
          label: 'View Page Source',
          enabled: scriptable,
          shortcut: develop.get('viewSource'),
          onSelect: () => run('viewSource'),
        },
        { key: 'rule-2', type: 'separator' },
        {
          key: 'javascript',
          label: 'JavaScript',
          items: [
            {
              key: 'js-site',
              label: scriptable
                ? `Run Scripts on ${siteLabel(entry.url)}`
                : 'Run Scripts on This Site',
              enabled: scriptable,
              toggleType: 'checkmark',
              toggleState: scriptable && scriptsFor(entry.url) ? 1 : 0,
              onSelect: () => switchSite(active, !scriptsFor(entry!.url)),
            },
            {
              key: 'js-forget',
              label: 'Use the Default for This Site',
              visible: scriptable && sites.has(siteOf(entry.url)),
              onSelect: () => switchSite(active, null),
            },
            { key: 'js-rule', type: 'separator' },
            {
              key: 'js-default',
              label: 'Run Scripts by Default',
              toggleType: 'checkmark',
              toggleState: byDefault ? 1 : 0,
              onSelect: () => switchDefault(!byDefault),
            },
          ],
        },
        {
          key: 'user-agent',
          label: 'User Agent',
          items: userAgents.map((preset) => ({
            key: `ua-${preset.id}`,
            label: preset.label,
            toggleType: 'radio',
            toggleState: preset.id === userAgentId ? 1 : 0,
            onSelect: () => chooseUserAgent(preset.id),
          })),
        },
      ],
    },
  ];

  // in the window only where no menu bar outside it takes it: above the
  // strip, or under the toolbar where the strip is the title bar, which a
  // menu bar would take the top of from the tabs and the window buttons
  const menuBar = <MenuBar menus={menus} />;

  return (
    <window
      ref={windowRef}
      title={title}
      width={windowSize.width}
      height={windowSize.height}
      titleBar="overlay"
      titleBarHeight={TITLE_BAR}
      onKeyDown={onKeyDown}
    >
      <ThemeProvider
        colorScheme={colorScheme}
        style={{ backgroundColor: '$background', flexGrow: 1 }}
      >
        {chromeShown ? null : (
          // in full screen, the edge the pointer reaches for to get the
          // chrome back
          <box
            style={{ height: 3, flexShrink: 0 }}
            onMouseEnter={chrome.enter}
          />
        )}
        {/* Hidden rather than unmounted, so an address half typed and the
            field that holds it are there when the chrome comes back. */}
        <box
          style={{ flexShrink: 0, display: chromeShown ? 'flex' : 'none' }}
          onMouseEnter={chrome.enter}
          onMouseLeave={chrome.leave}
        >
          {titleBar.overlay ? null : menuBar}
          <Tabs
            value={active.id}
            onValueChange={(e) => dispatch({ type: 'select', id: e.value })}
            variant="outline"
            bordered={false}
            radius={10}
            size="sm"
            ground="$surface"
            // the strip and the toolbar; the page below takes the rest
            style={{ flexGrow: 0, flexShrink: 0 }}
          >
            {/* The window's title bar where it can be: its empty stretch
                moves the window, and the tabs keep their presses. */}
            <TabsList
              style={{
                // past the window buttons; elsewhere the strip's own room
                // for the feet of the tabs at its ends
                ...(titleBar.insetLeft > 0 && {
                  paddingLeft: titleBar.insetLeft,
                }),
                ...(titleBar.insetRight > 0 && {
                  paddingRight: titleBar.insetRight,
                }),
                paddingTop: 6,
                backgroundColor: '$surfaceHover',
              }}
            >
              {state.tabs.map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id}>
                  <TabLabel tab={tab} onClose={() => close(tab.id)} />
                </TabsTrigger>
              ))}
              <Button
                variant="ghost"
                size="small"
                aria-label="New tab"
                onPress={() => open(HOME, false)}
              >
                <Icon name="plus" size={10} />
              </Button>
            </TabsList>
            {state.tabs.map((tab) => (
              <TabsContent
                key={tab.id}
                value={tab.id}
                style={{ paddingTop: 0, flexGrow: 0 }}
              >
                <Toolbar
                  tab={tab}
                  active={tab.id === active.id}
                  dispatch={dispatch}
                  register={register}
                  onAddressFocus={chrome.setTyping}
                  history={history}
                  openTabs={openTabs}
                  onTyped={onTyped}
                />
              </TabsContent>
            ))}
            {titleBar.overlay ? menuBar : null}
          </Tabs>
        </box>
        {asked ? (
          <PermissionBar
            ask={asked}
            onAnswer={(answer) => onAnswer(asked, answer)}
          />
        ) : null}
        {/* Every box from here to the page's scroller shrinks, or a page
            taller than the window makes them all as tall as it is, and
            nothing scrolls: a flex item's floor is its content until it
            says otherwise. */}
        <box
          style={{
            flexGrow: 1,
            flexShrink: 1,
            minHeight: 0,
            position: 'relative',
          }}
          onLayout={onAreaLayout}
        >
          {pages.map((tab) => (
            <box
              key={tab.id}
              style={{
                position: 'absolute',
                top: 0,
                // its pane is a window over whatever is drawn here, so a
                // tab showing the history page stands aside too
                left: tab.id === active.id && !historyShown ? 0 : ASIDE,
                ...(tab.id === active.id || !settled
                  ? { bottom: 0, width: '100%' }
                  : settled),
                flexDirection: 'column',
              }}
            >
              <TabPage
                tab={tab}
                active={tab.id === active.id && !historyShown}
                scripts={scriptsFor(
                  tab.loading?.url ?? tab.entries[tab.index]?.url ?? '',
                )}
                userAgent={userAgentValue}
                dock={dock}
                onDock={onDock}
                inline={inline}
                transport={paneTransport ?? spares?.transport}
                dispatch={dispatch}
                open={open}
                onCommand={onCommand}
                onDownloadState={onDownloadState}
                cancelDownloads={cancelled}
                onAskPermission={onAskPermission}
                permissionAnswer={answers.get(tab.id)}
                permissionsMoved={permissionsMoved}
                onForgetPermissions={onForget}
                remoteDebugging={!!endpoint}
                onDebugPort={onDebugPort}
                viewport={viewports.get(tab.id) ?? null}
              />
            </box>
          ))}
          {historyShown ? (
            <box
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: 0,
                width: '100%',
              }}
            >
              <HistoryView
                history={history}
                onOpen={(url, background) => {
                  if (background) open(url, true);
                  else navigateIn(active, url, dispatch);
                }}
              />
            </box>
          ) : null}
        </box>
        <DownloadShelf
          downloads={downloads}
          onCancel={(id) => setCancelled((all) => [...all, id])}
          onDismiss={(id) =>
            setDownloads((all) => all.filter((d) => d.id !== id))
          }
        />
      </ThemeProvider>
    </window>
  );
}

export default Browser;

/** `--remote-debugging-port=<n>`, as Chrome takes it, or
 *  `BROWSER_REMOTE_DEBUGGING_PORT`: the port, or null for none. */
function remoteDebuggingPort(): number | null {
  const flag = process.argv
    .slice(2)
    .find((a) => a.startsWith('--remote-debugging-port='));
  const value =
    flag?.slice('--remote-debugging-port='.length) ??
    process.env.BROWSER_REMOTE_DEBUGGING_PORT;
  if (value === undefined || value === '') return null;
  const port = Number(value);
  return Number.isInteger(port) && port >= 0 && port < 65536 ? port : null;
}

if (!process.env.REACT_X11_NO_AUTORUN) {
  // `--disable-popup-blocking`, as Chrome takes it: a window a page opens
  // with no press or key behind it is opened, in every tab's process
  if (process.argv.includes('--disable-popup-blocking')) {
    process.env.BROWSER_POPUP_BLOCKING = '0';
  }
  // `--use-fake-device-for-media-stream` and `--use-fake-ui-for-media-stream`:
  // fake cameras, microphones and screens, and their prompts answered yes
  // (`page.tsx`), as a test harness starts Chrome
  if (process.argv.includes('--use-fake-device-for-media-stream')) {
    process.env.BROWSER_FAKE_MEDIA = '1';
  }
  if (process.argv.includes('--use-fake-ui-for-media-stream')) {
    process.env.BROWSER_FAKE_MEDIA_UI = '1';
  }
  const arg = process.argv.slice(2).find((a) => !a.startsWith('--'));
  const start = arg ? (urlFromInput(arg) ?? HOME) : HOME;
  // The profile is opened before any tab's process is started: what the
  // last session left that lives only as long as one — its session cookies,
  // the `sessionStorage` of tabs not coming back — goes first, unless its
  // tabs do come back, as a browser that continues where it left off keeps
  // them.
  const profile = await openProfile();
  const restore = readSession();
  profile?.endSession({
    keepTabs: restore?.tabs.map((tab) => tab.key) ?? [],
    keepSessionCookies: !!restore,
  });
  const root = await createRoot();
  const kept = readPreferences();
  const history = await BrowsingHistory.open(PROFILE_DIR);
  /** One preference changed: the rest kept as they are on disk. */
  const keep = (change: Partial<Preferences>) =>
    savePreferences({
      version: 1,
      scripts: [],
      ...readPreferences(),
      ...change,
    });
  root.render(
    <Browser
      start={start}
      history={history}
      inline={process.env.BROWSER_INLINE === '1'}
      restore={restore}
      onSession={saveSession}
      onTabClosed={(key) => profile?.forgetTab(key)}
      onPermission={(origin, name, state) =>
        profile?.permissions.set(origin, name, state)
      }
      onForgetPermissions={(origin) => profile?.permissions.forget(origin)}
      // `BROWSER_SCRIPTS` says for this run, where it is set
      scripts={
        process.env.BROWSER_SCRIPTS
          ? process.env.BROWSER_SCRIPTS === '1'
          : (kept?.scriptsByDefault ?? false)
      }
      onScriptsByDefault={(scriptsByDefault) => keep({ scriptsByDefault })}
      sites={kept?.scripts}
      onSites={(scripts) => keep({ scripts })}
      userAgent={kept?.userAgent}
      onUserAgent={(userAgent) => keep({ userAgent })}
      devtoolsDock={kept?.devtoolsDock}
      onDevtoolsDock={(devtoolsDock) => keep({ devtoolsDock })}
      remoteDebuggingPort={remoteDebuggingPort()}
    />,
  );
}
