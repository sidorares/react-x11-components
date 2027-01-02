// A navigable's session history across the documents one `<Html>` shows
// (HTML 7.4.1, "session history"): what a host keeps for a tab and hands
// each of the tab's documents as `scripts.session`, so that the documents
// are one history, as a browser's tab holds them.
//
// The engine does the bookkeeping. A document's own navigations —
// `pushState`, a fragment, an intercepted `navigate` — are written here as
// they happen, with their keys, ids and states; a navigation the page
// starts to another document is planned here before the host is asked to
// go there (`navigate`, `reload`, `go`); and the next document the host
// shows with the session takes the plan, or is a push where there is none —
// an address the host went to itself. So a host that loads what it is asked
// to load into the same history has said everything: that the new document
// replaces the old one, and in which history.
//
// A document shown with no scripts running in it has no engine to do that,
// so the host says it was shown (`show`) and keeps its fragments itself
// (`fragment`); and whatever made a change, the host hears of it
// (`onChange`), which is how an address bar and a Back button follow the
// history the documents write.
//
// Light on purpose: a host makes one without the engine (`./hook.ts`), and
// nothing here imports anything heavy. What the engine reads and writes is
// kept out of the class, in `STATES`, so the class's declaration is the
// host's API alone.
import { withoutFragmentDirective } from '../text-fragments.js';
import type { UrlClass } from './platform.js';
import type { HtmlNavigationSource } from '../popups.js';

declare const crypto: { randomUUID?(): string } | undefined;
declare const URL: UrlClass;
declare const queueMicrotask: (fn: () => void) => void;
declare const performance: { now(): number };

/** How a document came to be shown (the Navigation API's
 *  `NavigationType`). */
export type HtmlNavigationType = 'push' | 'replace' | 'reload' | 'traverse';

/** One entry of a session's history, as a host sees it. */
export interface HtmlSessionEntry {
  /** Where it is. */
  readonly url: string;
  /** Its navigation API key (`NavigationHistoryEntry.key`): the entry's
   *  place in the list, which a replace keeps. */
  readonly key: string;
  /** Its navigation API id, which no other entry has. */
  readonly id: string;
  /** The document it is an entry of: the entries one document's own
   *  navigations made share a number, and no two documents do. A reload,
   *  or a traversal to an entry whose document has gone, makes the
   *  document again under the same number. */
  readonly document: number;
  /** The document that sent the window to the entry's document, as the
   *  host's `navigate` was handed it (`HtmlScripts.sentBy`), where one did:
   *  a step back to the entry is asked for as from that document again
   *  (Fetch Metadata's `Sec-Fetch-Site`, HTML 7.4.1.2's initiator origin),
   *  with no user activation behind it. A reload is not: it is the
   *  document's own, and asked for as from another site it carries none of
   *  the document's strict cookies. Absent where the host itself sent the
   *  window there. */
  readonly source?: HtmlNavigationSource;
}

/** How a session keeps the documents it shows. */
export interface HtmlSessionOptions {
  /**
   * How many documents a step back or forward may show again as they were
   * left — a back-forward cache (HTML 7.4.1, "bfcache"): their scripts'
   * state, their DOM, what was typed into them. Default 0: none, and each
   * document left unloads. A document goes into it where its scripts run,
   * it has loaded, nothing in it listens for `unload` and it holds no
   * connection open; there it is hidden (`pagehide` with `persisted` true)
   * and nothing of its runs until a step shows it again (`pageshow` with
   * `persisted` true). A host that keeps any keeps the `<Html>` of each
   * document in `kept` mounted, hidden, and shows the one the current entry
   * is of (`current.document`).
   */
  backForwardCache?: number;
}

/** What a session is made from where a host restores one: a tab whose
 *  history the host kept while what showed its documents started again. */
export interface HtmlSessionRestore {
  /** The entries, oldest first: each its URL and, where the host kept
   *  them, its key, its id and its document. Entries with the same
   *  `document` are one document's, numbered anew. */
  entries: readonly (Partial<HtmlSessionEntry> & { url: string })[];
  /** Which of them is current: the last where it is left out. */
  index?: number;
}

/** What the engine keeps of an entry: its address, its place, its
 *  document, and what a page stored in it, serialized. */
export interface SessionRecord {
  url: string;
  key: string;
  id: string;
  doc: number;
  /** `history.state`, serialized, or null. */
  state: string | null;
  /** The Navigation API's state, serialized, or null for none. */
  navState: string | null;
  /** Where its document was scrolled to as it left the entry. */
  scroll: [number, number] | null;
  /** Its scroll restoration mode is `manual` (HTML 7.4.1). */
  manual?: boolean;
  /** What its document's controls held that their markup did not as the
   *  document left it, serialized (HTML 7.4.1, "persisted user state"): a
   *  traversal back to the entry, which makes the document again, puts it
   *  back. Absent where they held nothing of their own. */
  form?: string;
  /** Whether the documents after its own read no URL of it (HTML 7.2.6.5,
   *  the `url` getter): its document's referrer policy was `no-referrer`
   *  or `origin` as the document was left (`leave`). */
  hidesUrl?: boolean;
  /** Its step in the window's joint history (HTML 7.4.1), which its frames'
   *  navigations take steps of as well. Absent where no document's scripts
   *  said. */
  step?: number;
  /** The steps the frames of its document took, which `history.length`
   *  counts and a push past them clears. */
  steps?: number[];
  /** What each frame of its document showed as the document was left, as
   *  JSON (HTML 7.4.1, "nested histories"): a step back to the entry, which
   *  makes the document again, puts each where it was. */
  frames?: string;
}

/** What a navigation's initiator was as it planned it (HTML 7.4.2.2,
 *  "navigate": the initiator origin snapshot and the about base URL), which
 *  an `about:blank` it makes takes, and which its entry keeps for a step
 *  back to it or a reload of it (HTML 7.4.1.2, its document state): the
 *  initiator's address, which its origin is read from where it is a tuple
 *  one, its opaque origin where it is one, its base URL, which a `<base>`
 *  can take to another origin, the document its origin is had from,
 *  `document.domain` and all, and its policies. Opaque here. */
export interface SessionInitiator {
  readonly creator: string;
  readonly creatorBase: string;
  readonly creatorOrigin: object | null;
  readonly creatorDocument: object | null;
  readonly csp: unknown;
  readonly embedderPolicy: unknown;
  readonly referrerPolicy: string;
}

/** A navigation the page started to another document, which the next
 *  document shown with the session takes. */
export interface SessionPlan {
  type: HtmlNavigationType;
  /** Who asked for a push or a replace (`SessionInitiator`). */
  initiator?: SessionInitiator;
  /** The entry a traversal goes to. */
  key?: string;
  /** The step of the joint history it goes to, which may be a frame's. */
  step?: number;
  /** The Navigation API state the new entry is given, where the page gave
   *  one (`navigate(url, { state })`, `reload({ state })`). */
  navState?: string | null;
  /** What the document that planned it hands the next one for its text
   *  directive (`TextDirectiveSent`). */
  textDirective?: TextDirectiveSent;
}

/** What a document hands the next one it sends its window to, for a text
 *  directive in that one's URL (URL Fragment Text Directives, 3.5.4): its
 *  origin, which a scroll to the directive in a window with an opener has
 *  to share, and whether a user's activation is behind it — its own, or
 *  the one it arrived with and spent nothing of, on a directive of its own
 *  ("text directive user activation"), which is how a client-side redirect
 *  carries a gesture on once and no further. */
export interface TextDirectiveSent {
  user: boolean;
  initiator: string;
}

/** What a document shown with a session came to: the entry it is at, how
 *  it got there, the entry it left, and which number its document is. */
/** Why a document could not be shown again as it was left (HTML 7.4.1's
 *  "not restored reasons"), with those of its frames' documents. All but
 *  `src`, `id` and `name` are null for a frame's of another origin. */
export interface NotRestored {
  url: string | null;
  src: string | null;
  id: string | null;
  name: string | null;
  reasons: string[] | null;
  children: NotRestored[] | null;
}

export interface SessionArrival {
  session: HtmlSessionHistory;
  type: HtmlNavigationType;
  entry: SessionRecord;
  from: SessionRecord | null;
  doc: number;
  /** The step of the joint history the window is at. */
  step?: number;
  /** The document's referrer policy, read as it is left: its response's
   *  `Referrer-Policy`, or a `<meta name="referrer">` since. Absent, the
   *  default, which hides nothing. */
  referrerPolicy?: () => string;
  /** What the document that planned the navigation here handed it, where
   *  one did (`SessionPlan.textDirective`). */
  textDirective?: TextDirectiveSent;
  /** What first sent the window to the entry's document, for a step back to
   *  it or a reload of it, where something did: the document made again is
   *  referred by that one, as its entry's document state has it (HTML
   *  7.4.1.2, "request referrer"), and by neither what stepped nor itself. */
  sentBy?: HtmlNavigationSource;
  /** Who made the entry's document, where a navigation said so: the one
   *  that asked for it, or for a step back to the entry or a reload of it,
   *  the one that first did (`SessionInitiator`). */
  initiator?: SessionInitiator;
  /** What the document that goes hands this one of its sticky activation,
   *  where the entry lets it (`carriesActivation`): whose the document and
   *  the entry's initiator are, which the runner holds its own origin to. */
  activation?: ActivationSent;
  /** What kept the entry's document from being shown again as it was left,
   *  for a step back to it that loaded it again. */
  notRestored?: NotRestored;
  /** When the document shown before unloaded, on this thread's clock, where
   *  it did and the way here let its successor know (Navigation Timing 2,
   *  `unloadEventStart`). */
  unloaded?: { start: number; end: number };
}

/** What a document that goes had, and how its successor came, by which its
 *  sticky activation goes over (HTML 7.4.6.1, "apply the history step").
 *  Each origin serialized, `null` for an opaque one or for none. */
export interface ActivationSent {
  /** The origin of the document that goes, which has sticky activation. */
  left: string;
  reload: boolean;
  /** Whether a redirect took the next document's response across origins. */
  redirected: boolean;
  /** What first sent the navigable to the entry, and whether a redirect
   *  took it across origins then or at any fetch of it since: the entry's
   *  document state's, which nothing clears. */
  initiator: string;
  latched: boolean;
}

/** Whether a document of the origin `next` takes over the sticky activation
 *  of the one it is shown in place of (HTML 7.4.6.1). Two opaque origins are
 *  never one. */
export function carriesActivation(
  sent: ActivationSent & { next: string },
): boolean {
  const { next } = sent;
  if (next === 'null' || sent.left !== next || sent.redirected) return false;
  return sent.reload || (sent.initiator === next && !sent.latched);
}

/** The entries of a session as the page's realm reads them: each with
 *  whether it is the document's own. */
export interface SessionView {
  entries: (SessionRecord & { mine: boolean })[];
  index: number;
  type: HtmlNavigationType;
  /** Where in `entries` the entry the document came from is, or -1, and
   *  the entry itself where it is not there any more (a replace). */
  fromIndex: number;
  from: SessionRecord | null;
  /** The step of the joint history the window is at (`SessionArrival`). */
  step?: number;
}

/** Where a document that goes is told what is shown in its place
 *  (`pageswap`): the entry, and how it was gone to. */
export interface SessionSwap {
  type: HtmlNavigationType;
  url?: string;
  key?: string;
  id?: string;
  navState?: string | null;
}

/** What a document whose scripts run is told by its session
 *  (`liveSession`). */
export interface LiveHandlers {
  /** A traversal the host starts among its own entries. */
  traverse(key: string): void;
  /** Another document is shown in its place: where it goes, and whether
   *  the session would keep it to show again. Answers whether it was kept
   *  — frozen, where it may be — or went. */
  swap(to: SessionSwap, keep: boolean): boolean | void;
  /** A step the host takes is about to take the window to another
   *  document, while this one is still the one shown: it writes what it
   *  keeps of itself into its entries, its controls' state (HTML 7.4.1,
   *  "persisted user state"), which a step back to it puts back. */
  leaving?(): void;
  /** The document's origin, serialized, where its window has sticky
   *  activation, and null where it has none. */
  activation?(): string | null;
  /** What the document it is shown again in place of hands it. */
  carry?(sent: ActivationSent): void;
  /** Shown again from the cache: the session as it is now
   *  (`sessionView`), as JSON. */
  reactivate?(view: string): void;
  /** What would keep the document out of the cache as it stands. */
  notRestored?(): NotRestored;
  /** Let go from the cache, as it is. */
  destroy?(): void;
}

/** The document shown now, where its scripts run, or one the session keeps
 *  to show again: how a traversal the host starts among its own entries
 *  reaches it, and how it hears it is replaced, shown again or let go. */
interface Live extends LiveHandlers {
  arrival: SessionArrival;
}

interface SessionState {
  entries: SessionRecord[];
  index: number;
  /** The step of the joint history the document shown is at, as it last
   *  said: undefined where none has. */
  step?: number;
  plan: SessionPlan | null;
  docs: number;
  /** The document shown last (`arriveAt`): the only one whose writes and
   *  plans are taken. */
  shown: SessionArrival | null;
  live: Live | null;
  /** The document shown last where the host showed it with no scripts
   *  (`show`), whose entries are the host's to keep. */
  hosted: SessionArrival | null;
  /** Who hears of a change (`onChange`), and whether one is owed them. */
  listeners: Set<() => void>;
  owed: boolean;
  /** How many documents it keeps to show again (`backForwardCache`). */
  cache: number;
  /** Those it keeps, by number, the one left longest ago first. */
  kept: Map<number, Live>;
  /** What the document that went captured for a cross-document view
   *  transition into the one shown in its place (CSS View Transitions 2,
   *  "inbound view transition params"), by that one's number: its snapshot
   *  containing block's size, the number its pictures are taken by
   *  (`HtmlViewNode.transitionOutbound`), and when. */
  inbound: {
    doc: number;
    size: string;
    token: number | null;
    at: number;
  } | null;
  /** Who made each document, by its number, where a navigation said so
   *  (`SessionInitiator`): by the document and not its entry, since a
   *  document writes its entries anew as they change (`writeSession`), and
   *  beside them, which a host may write out, never in them. */
  initiators: Map<number, SessionInitiator>;
  /** The document that sent the window to each document, by its number
   *  (`HtmlSessionEntry.source`), beside the entries for the same reason. */
  sources: Map<number, HtmlNavigationSource>;
  /** Who sent the window to each document and whether it came across
   *  origins (`ActivationSent`), by its number. */
  opened: Map<number, { initiator: string; latched: boolean }>;
  /** What kept each document it did not keep from being kept, by its
   *  number, as it was last left. */
  notRestored: Map<number, NotRestored>;
}

const STATES = new WeakMap<HtmlSessionHistory, SessionState>();

function stateOf(session: HtmlSessionHistory): SessionState {
  let state = STATES.get(session);
  if (!state) {
    state = {
      entries: [],
      index: -1,
      plan: null,
      docs: 0,
      shown: null,
      live: null,
      hosted: null,
      listeners: new Set(),
      owed: false,
      cache: 0,
      kept: new Map(),
      inbound: null,
      initiators: new Map(),
      sources: new Map(),
      opened: new Map(),
      notRestored: new Map(),
    };
    STATES.set(session, state);
  }
  return state;
}

/** The entries or the current one changed: those listening hear of it a
 *  microtask later, once for every change made in between. Never at once,
 *  since a change is made inside a page's script, or as `<Html>` reads a
 *  new document. A document kept to show again that no entry is of any
 *  more, or one past what the cache holds, is let go first. */
function changed(state: SessionState): void {
  for (const [doc, live] of [...state.kept]) {
    if (
      state.kept.size > state.cache ||
      !state.entries.some((e) => e.doc === doc)
    ) {
      state.kept.delete(doc);
      live.destroy?.();
    }
  }
  if (state.owed || !state.listeners.size) return;
  state.owed = true;
  queueMicrotask(() => {
    state.owed = false;
    for (const listener of [...state.listeners]) listener();
  });
}

/** The window left its browsing context group (`WindowSlot.arrives`), and
 *  what the session keeps to show again has a slot in the one it left, which
 *  nothing can come back to: each goes, and is loaded again if it is asked
 *  for. */
export function forgetKept(session: HtmlSessionHistory): void {
  const state = stateOf(session);
  for (const [doc, live] of [...state.kept]) {
    state.kept.delete(doc);
    live.destroy?.();
  }
  changed(state);
}

/** A key or an id: a random UUID, as a browser's are. */
function uuid(): string {
  const random =
    typeof crypto === 'undefined' ? undefined : crypto?.randomUUID?.();
  if (random) return random;
  const hex = (n: number) =>
    Array.from({ length: n }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

/** An entry as a host is handed it. */
function publicOf(
  record: SessionRecord,
  state?: SessionState,
): HtmlSessionEntry {
  const source = state?.sources.get(record.doc);
  return {
    url: record.url,
    key: record.key,
    id: record.id,
    document: record.doc,
    ...(source && { source }),
  };
}

/**
 * A tab's session history, across the documents shown in it (HTML 7.4.1).
 * Make one for each place a host shows pages — a tab, a pane — and hand it
 * to every document shown there as `scripts.session`; each document the
 * host shows with it is the next of its history. A page's `history.length`,
 * `navigation.entries()`, `back()`, `forward()` and `traverseTo()` then
 * reach the entries of the documents before it and after it, a document
 * shown hears how it came to be shown (`navigation.activation`), and the
 * one it replaces where it goes (`pageswap`).
 *
 * What a host does with it is what it already did: load what `navigate`,
 * `reload` and `go` ask for into the same `<Html>`, or into a new one with
 * the same session. The next document is a push, unless the page planned
 * otherwise or the host says so here first: `go()` for its own Back and
 * Forward, `reload()`, `replace()` and `push()`. A document the host shows
 * with no scripts running in it is one the engine never sees, so the host
 * says it was shown (`show()`), and what the host draws from the history
 * follows it through `onChange()`.
 */
export class HtmlSessionHistory {
  /** A new history, empty; or one a host kept, restored (`restore`). */
  constructor(restore?: HtmlSessionRestore, options?: HtmlSessionOptions) {
    const state = stateOf(this);
    state.cache = Math.max(0, Math.trunc(options?.backForwardCache ?? 0) || 0);
    if (!restore?.entries.length) return;
    // the host's numbers for its documents, each made one of this session's
    const docs = new Map<number, number>();
    state.entries = restore.entries.map((e) => {
      let doc = e.document === undefined ? undefined : docs.get(e.document);
      if (doc === undefined) {
        doc = ++state.docs;
        if (e.document !== undefined) docs.set(e.document, doc);
      }
      return {
        url: withoutFragmentDirective(String(e.url)),
        key: e.key ?? uuid(),
        id: e.id ?? uuid(),
        doc,
        state: null,
        navState: null,
        scroll: null,
      };
    });
    const last = state.entries.length - 1;
    state.index = Math.max(0, Math.min(last, restore.index ?? last));
  }

  /**
   * Hear each change of the history: a document shown with it, and what
   * the documents' own navigations write — a push, a replace, a traversal
   * among their entries, a state set. Told a microtask after the change,
   * once for the changes made in between; `entries`, `index` and `current`
   * are what it came to. What a host draws from the history, an address
   * bar or a Back button, follows it from here. Answers the way to stop.
   */
  onChange(listener: () => void): () => void {
    const { listeners } = stateOf(this);
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  /** The entries, oldest first. */
  get entries(): readonly HtmlSessionEntry[] {
    const state = stateOf(this);
    return state.entries.map((record) => publicOf(record, state));
  }

  /** Where the current entry is in `entries`: -1 before any document. */
  get index(): number {
    return stateOf(this).index;
  }

  /** The entry shown now, or null before any document. */
  get current(): HtmlSessionEntry | null {
    const state = stateOf(this);
    const record = state.entries[state.index];
    return record ? publicOf(record, state) : null;
  }

  /** The documents the session keeps to show again (`backForwardCache`),
   *  by number (`HtmlSessionEntry.document`): those whose `<Html>` a host
   *  keeps mounted, hidden. One that is let go leaves the list, and the
   *  host hears of it (`onChange`). */
  get kept(): readonly number[] {
    return [...stateOf(this).kept.keys()];
  }

  /**
   * Go `delta` entries back or forward, as a browser's Back and Forward do:
   * the entry to show, whose `url` the host loads with this session — the
   * next document shown is at that entry — or null where there is no entry
   * there, or where it is one of the document shown now, which goes there
   * itself, as `history.go` would, and nothing is loaded: its engine
   * traverses as a task, and one the host showed (`show()`) is at the
   * entry when this returns, for the host to scroll. Null too where the
   * entry is of a document the session keeps (`kept`), which is shown
   * again as it was left, once the code that asked is done: the current
   * entry is its, and the host shows its `<Html>` as it hears of the
   * change. A page's own `history.back()` planned its step before it asked
   * the host's `go`, so a `go` seam that asks this for the entry is
   * answered the same entry.
   */
  go(delta: number): HtmlSessionEntry | null {
    const state = stateOf(this);
    const target = state.entries[state.index + Math.trunc(delta)];
    if (!target || !delta) return null;
    if (state.live && target.doc === state.live.arrival.doc) {
      state.live.traverse(target.key);
      return null;
    }
    // another document: the one shown keeps what it holds first, while its
    // writes are still taken
    state.live?.leaving?.();
    if (state.kept.has(target.doc)) {
      state.plan = null;
      queueMicrotask(() => reactivate(this, target.key));
      return null;
    }
    // the step the page planned, where this is its own
    const step =
      state.plan?.type === 'traverse' && state.plan.key === target.key
        ? state.plan.step
        : undefined;
    state.plan = { type: 'traverse', key: target.key, step };
    return publicOf(target, state);
  }

  /** The next document shown with this session is the current entry's
   *  again, as a reload's: its key and its states are kept. */
  reload(): void {
    const state = stateOf(this);
    // the document shown keeps what its controls hold, for the one made
    // again in its place (`leaving`)
    state.live?.leaving?.();
    state.plan = { type: 'reload' };
  }

  /** The next document shown with this session takes the current entry's
   *  place, as `location.replace` would put it. */
  replace(): void {
    stateOf(this).plan = { type: 'replace' };
  }

  /** The next document shown with this session is a new entry after the
   *  current one, whatever the page planned and did not go through with:
   *  an address the host goes to itself, typed or chosen. */
  push(): void {
    stateOf(this).plan = null;
  }

  /**
   * A document the host shows with this session and no scripts running in
   * it — JavaScript off for its site, say — which no engine tells the
   * session of: it takes its place in the history as a document whose
   * scripts run does as they start, by the navigation planned for it, or
   * as a push where none was, and the document shown before it goes.
   * Answers its entry. The host keeps its entries from then on: `go()` to
   * one of them moves there and answers null, and `fragment()` adds one.
   * `referrerPolicy` reads the document's referrer policy as it is left
   * — its response's `Referrer-Policy`, or a `<meta name="referrer">` in
   * it — which no engine is there to read: where it is `no-referrer` or
   * `origin`, the documents after it read no URL of its entries.
   */
  show(url: string, referrerPolicy?: () => string): HtmlSessionEntry {
    const arrival = arriveAt(this, url);
    if (referrerPolicy) arrival.referrerPolicy = referrerPolicy;
    const state = stateOf(this);
    state.hosted = arrival;
    state.live = {
      arrival,
      traverse: (key) => {
        const at = state.entries.findIndex((e) => e.key === key);
        if (at < 0 || state.shown !== arrival) return;
        state.step = stepAt(state.entries, at, at < state.index);
        state.index = at;
        changed(state);
      },
      swap: () => false,
    };
    return publicOf(arrival.entry, stateOf(this));
  }

  /**
   * The document the host showed (`show()`) went to a fragment of its own,
   * with no scripts to write it — a link to one followed, or one typed: an
   * entry of the same document after the current one, the entries ahead
   * dropped, as a fragment navigation makes one. Answers it, or null where
   * the document shown is not one the host showed itself, whose engine
   * writes its own.
   */
  fragment(url: string): HtmlSessionEntry | null {
    const state = stateOf(this);
    const from = state.entries[state.index];
    if (!state.hosted || state.shown !== state.hosted || !from) return null;
    const record: SessionRecord = {
      url: withoutFragmentDirective(url),
      key: uuid(),
      id: uuid(),
      doc: state.hosted.doc,
      state: null,
      // a fragment's entry keeps the Navigation API's state (HTML 7.4.2.3.3)
      navState: from.navState,
      scroll: null,
    };
    state.entries.splice(state.index + 1);
    if (state.step !== undefined) record.step = state.step += 1;
    state.entries.push(record);
    state.index = state.entries.length - 1;
    changed(state);
    return publicOf(record, state);
  }
}

/**
 * A document is shown with the session at `url`: it takes the navigation
 * planned for it, or is a push where none was, and its entry is the
 * current one. The document shown before it, where its scripts still run,
 * is told and goes (`pageswap`, then its unload), whichever `<Html>` it
 * was in; the new one reads where it is (`sessionView`).
 */
/**
 * A frame's history, empty, given the entries the page's realm kept for it
 * while its documents ran in that realm: the frame is going on to a document
 * that runs in a realm of its own, whose history is this one, and its entries
 * from before are still the frame's (HTML 7.4.1). Each is another document's
 * there; `index` is the one the frame was at, whose place the next document
 * takes where `replace` says so.
 */
export function seedSession(
  session: HtmlSessionHistory,
  records: readonly Omit<SessionRecord, 'scroll'>[],
  index: number,
  replace: boolean,
): void {
  const state = stateOf(session);
  if (state.entries.length || !records.length) return;
  const docs = new Map<number, number>();
  state.entries = records.map((r) => {
    let doc = docs.get(r.doc);
    if (doc === undefined) docs.set(r.doc, (doc = ++state.docs));
    return { ...r, doc, scroll: null };
  });
  state.index = index;
  if (replace) state.plan = { type: 'replace' };
}

export function arriveAt(
  session: HtmlSessionHistory,
  url: string,
  /** Where the responses that redirected the document here came from,
   *  first first (`HtmlScripts.redirects`). */
  redirects: readonly { url: string }[] = [],
  /** The document that sent the window here (`HtmlScripts.sentBy`), which
   *  a new entry keeps (`HtmlSessionEntry.source`). */
  sentBy?: HtmlNavigationSource,
): SessionArrival {
  const state = stateOf(session);
  const plan = state.plan;
  state.plan = null;
  // what a navigation this one overtook captured is none of its own
  state.inbound = null;
  const address = withoutFragmentDirective(url);
  const from = state.entries[state.index] ?? null;
  const left = state.shown;
  const wasAt = state.step;
  let type: HtmlNavigationType = plan?.type ?? 'push';
  let entry: SessionRecord | null = null;
  if (type === 'traverse') {
    const at = state.entries.findIndex((e) => e.key === plan?.key);
    if (at >= 0) {
      state.step = plan?.step ?? stepAt(state.entries, at, at < state.index);
      state.index = at;
      entry = state.entries[at];
      entry.url = address;
    } else type = 'push';
  }
  if (type === 'reload') {
    if (from) {
      entry = from;
      entry.url = address;
      if (plan?.navState !== undefined) entry.navState = plan.navState;
    } else type = 'push';
  }
  if (type === 'replace' && !from) type = 'push';
  if (!entry) {
    const record: SessionRecord = {
      url: address,
      key: type === 'replace' ? from!.key : uuid(),
      id: uuid(),
      doc: ++state.docs,
      state: null,
      navState: plan?.navState ?? null,
      scroll: null,
    };
    if (type === 'replace') {
      if (from!.step !== undefined) record.step = from!.step;
      state.entries[state.index] = record;
    } else {
      state.entries.splice(state.index + 1);
      // the step after the one the window was at, past which every
      // navigable's entries are cleared, its frames' among them (HTML
      // 7.4.2.3.3, "clear the forward session history")
      if (wasAt !== undefined) {
        record.step = wasAt + 1;
        for (const e of state.entries) {
          if (e.steps) e.steps = e.steps.filter((step) => step <= wasAt);
        }
      }
      state.step = record.step;
      state.entries.push(record);
      state.index = state.entries.length - 1;
    }
    entry = record;
    if (plan?.initiator) state.initiators.set(record.doc, plan.initiator);
    // what asked for it, kept for a step back to it; what it had prefetched
    // and the user's press behind it are that navigation's alone
    if (sentBy) {
      const { prefetched: _, ...kept } = sentBy;
      state.sources.set(record.doc, { ...kept, user: false });
    }
  }
  leave(state, left, from, entry);
  const crossed = crossedOrigins(redirects, address);
  const opened = state.opened.get(entry.doc);
  if (opened) opened.latched ||= crossed;
  else {
    const by = plan?.initiator;
    state.opened.set(entry.doc, {
      initiator: by
        ? by.creatorOrigin
          ? 'null'
          : originOf(by.creator)
        : type === 'push' || type === 'replace'
          ? (sentBy?.origin ?? 'null')
          : 'null',
      latched: crossed,
    });
  }
  const activation = activationSent(state, entry, type, crossed);
  const initiator = state.initiators.get(entry.doc);
  const again =
    type === 'traverse' || type === 'reload'
      ? state.sources.get(entry.doc)
      : undefined;
  const arrival: SessionArrival = {
    session,
    type,
    entry,
    from,
    doc: entry.doc,
    ...(state.step !== undefined && { step: state.step }),
    ...(plan?.textDirective && { textDirective: plan.textDirective }),
    ...(initiator && { initiator }),
    ...(again && { sentBy: again }),
    ...(activation && { activation }),
  };
  state.shown = arrival;
  // a document kept under the number this one takes — a host that loaded
  // an entry's document again rather than show the one kept — goes
  const stale = state.kept.get(entry.doc);
  if (stale) {
    state.kept.delete(entry.doc);
    stale.destroy?.();
  }
  const leaving = state.live;
  state.live = null;
  // read before the one shown goes, which may be of this very entry
  const why =
    type === 'traverse' && !redirects.length
      ? state.notRestored.get(entry.doc)
      : undefined;
  if (why) arrival.notRestored = why;
  const start = performance.now();
  if (
    swapOut(state, leaving, entry, type, crossed) &&
    !redirects.some((hop) => originOf(hop.url) !== originOf(address)) &&
    originOf(leaving!.arrival.entry.url) === originOf(address) &&
    originOf(address) !== 'null'
  ) {
    arrival.unloaded = { start, end: performance.now() };
  }
  changed(state);
  return arrival;
}

/** What the document shown now hands the one of `entry`, read before it
 *  goes. */
function activationSent(
  state: SessionState,
  entry: SessionRecord,
  type: HtmlNavigationType,
  redirected = false,
): ActivationSent | null {
  const left = state.live?.activation?.();
  const opened = state.opened.get(entry.doc);
  return left && opened
    ? { left, reload: type === 'reload', redirected, ...opened }
    : null;
}

/**
 * The step a traversal to an entry goes to where only the entry was said, by
 * a host's Back or Forward: going forward the entry's own, and going back the
 * last before the entry after it, at which its document's frames are where
 * they were left (HTML 7.4.1, "get the target history entry").
 */
function stepAt(
  entries: readonly SessionRecord[],
  at: number,
  back: boolean,
): number | undefined {
  const entry = entries[at];
  if (entry.step === undefined || !back) return entry.step;
  const next = entries[at + 1]?.step ?? Number.POSITIVE_INFINITY;
  return (entry.steps ?? [])
    .filter((step) => step < next)
    .reduce((most, step) => Math.max(most, step), entry.step);
}

/**
 * Whether a navigation went from one origin to another on its way, at any
 * redirect (HTML's navigation params, "has cross-origin redirects"): the
 * document it leaves is then told only that it goes, as for another
 * origin's, with no activation and no view transition (CSS View
 * Transitions 2, "can navigation trigger a cross-document
 * view-transition?"), whatever origin it lands at.
 */
function crossedOrigins(
  redirects: readonly { url: string }[],
  final: string,
): boolean {
  const urls = [...redirects.map((hop) => hop.url), final];
  for (let i = 1; i < urls.length; i += 1) {
    if (originOf(urls[i]) !== originOf(urls[i - 1])) return true;
  }
  return false;
}

/**
 * The document shown before is left for another: its entries hide their
 * URLs from the documents after it where its referrer policy, as it stands
 * as it goes, sends no path (HTML 7.2.6.5) — a `<meta>` written after it
 * loaded counts, and it is read again each time the document is left. The
 * entry it left is marked too, which a replace takes out of the list and
 * the next document's `activation.from` still reads.
 */
function leave(
  state: SessionState,
  left: SessionArrival | null,
  from: SessionRecord | null,
  to: SessionRecord,
): void {
  if (!left || left.doc === to.doc) return;
  let policy = '';
  try {
    policy = left.referrerPolicy?.() ?? '';
  } catch {
    // a document that cannot say has the default, which hides nothing
  }
  const hides = policy === 'no-referrer' || policy === 'origin';
  for (const e of state.entries) if (e.doc === left.doc) e.hidesUrl = hides;
  if (from?.doc === left.doc) from.hidesUrl = hides;
}

/**
 * The document shown before tells where it goes, and goes — or, where the
 * session would keep it and it may be kept, is frozen and kept: one an
 * entry is still of, and not one a reload makes again under its number.
 * Answers whether it unloaded.
 */
function swapOut(
  state: SessionState,
  leaving: Live | null,
  entry: SessionRecord,
  type: HtmlNavigationType,
  crossed = false,
): boolean {
  if (!leaving) return false;
  // what the document that goes is told of the one shown in its place: the
  // entry, where it is of its origin and came by no other on its way, and
  // else only that it goes
  const near =
    !crossed && originOf(leaving.arrival.entry.url) === originOf(entry.url);
  const doc = leaving.arrival.doc;
  const keep =
    state.cache > 0 &&
    doc !== entry.doc &&
    state.entries.some((e) => e.doc === doc);
  const why = leaving.notRestored?.();
  const kept = leaving.swap(
    near
      ? {
          url: entry.url,
          type,
          key: entry.key,
          id: entry.id,
          navState: entry.navState,
        }
      : { type },
    keep,
  );
  if (why) state.notRestored.set(doc, why);
  if (keep && kept === true) {
    state.kept.delete(doc);
    state.kept.set(doc, leaving);
    return false;
  }
  return true;
}

/**
 * A step went to an entry of a document the session keeps (`go`): it is
 * the document shown again, at that entry, by a traversal from the entry
 * shown before (HTML 7.4.6.3, "reactivate a document"). The document shown
 * before goes, or is kept in its turn; then the kept one hears the session
 * as it is now. Nothing where it was let go meanwhile.
 */
function reactivate(session: HtmlSessionHistory, key: string): void {
  const state = stateOf(session);
  const at = state.entries.findIndex((e) => e.key === key);
  const entry = state.entries[at];
  const live = entry && state.kept.get(entry.doc);
  if (!live) return;
  state.kept.delete(entry.doc);
  const from = state.entries[state.index] ?? null;
  leave(state, state.shown, from, entry);
  state.index = at;
  state.plan = null;
  // the arrival its realm writes through, as it was shown now
  const arrival = live.arrival;
  arrival.type = 'traverse';
  arrival.entry = entry;
  arrival.from = from;
  state.shown = arrival;
  const sent = activationSent(state, entry, 'traverse');
  const leaving = state.live;
  state.live = live;
  swapOut(state, leaving, entry, 'traverse');
  if (sent) live.carry?.(sent);
  live.reactivate?.(JSON.stringify(sessionView(arrival)));
  changed(state);
}

/** An address's origin, as a session tells documents apart by: `'null'`
 *  for one it cannot read. */
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return 'null';
  }
}

/** An entry of another origin's document, as a document's realm is handed
 *  it: where it is and its key, and nothing a page stored there, nor its
 *  path — which no API of the page's reads, and no page's realm holds. */
function opaqueOf(record: SessionRecord): SessionRecord {
  return {
    url: originOf(record.url),
    key: record.key,
    id: record.id,
    doc: record.doc,
    state: null,
    navState: null,
    scroll: null,
    ...(record.step !== undefined && { step: record.step }),
    ...(record.steps && { steps: record.steps }),
  };
}

/** The session as the arriving document's realm reads it. */
export function sessionView(arrival: SessionArrival): SessionView {
  const state = stateOf(arrival.session);
  const origin = originOf(arrival.entry.url);
  const seen = (e: SessionRecord): SessionRecord =>
    originOf(e.url) === origin ? e : opaqueOf(e);
  const fromIndex = arrival.from ? state.entries.indexOf(arrival.from) : -1;
  return {
    entries: state.entries.map((e) => ({
      ...seen(e),
      mine: e.doc === arrival.doc,
    })),
    index: state.index,
    type: arrival.type,
    fromIndex,
    from: fromIndex < 0 && arrival.from ? seen(arrival.from) : null,
    ...(arrival.step !== undefined && { step: arrival.step }),
  };
}

/** Whether the document an arrival made is still the one shown: what a
 *  document that is going may no longer write. */
function shown(arrival: SessionArrival): boolean {
  return stateOf(arrival.session).shown === arrival;
}

const stepsOf = (steps: readonly unknown[]): number[] =>
  steps.map(Number).filter(Number.isInteger);

/**
 * The document's own entries changed — a push, a replace, a traversal
 * among them, a state set, where it was scrolled to — and the list is the
 * one its realm holds now: its own entries as it has them, and the others'
 * as they were.
 */
export function writeSession(
  arrival: SessionArrival,
  entries: (SessionRecord & { mine: boolean })[],
  index: number,
  /** The step of the joint history the document's window is at. */
  step?: number,
): void {
  if (!shown(arrival)) return;
  const state = stateOf(arrival.session);
  if (step !== undefined && Number.isInteger(step)) state.step = step;
  const others = new Map(
    state.entries.filter((e) => e.doc !== arrival.doc).map((e) => [e.id, e]),
  );
  // a document's own entries are of its origin, whatever its realm says
  const origin = originOf(arrival.entry.url);
  const next: SessionRecord[] = [];
  for (const e of entries) {
    if (!e.mine) {
      const kept = others.get(String(e.id));
      if (kept) {
        if (kept.steps && Array.isArray(e.steps)) kept.steps = stepsOf(e.steps);
        next.push(kept);
      }
      continue;
    }
    const url = String(e.url);
    if (originOf(url) !== origin) continue;
    const scroll = Array.isArray(e.scroll)
      ? ([Number(e.scroll[0]) || 0, Number(e.scroll[1]) || 0] as [
          number,
          number,
        ])
      : null;
    next.push({
      url,
      key: String(e.key),
      id: String(e.id),
      doc: arrival.doc,
      state: typeof e.state === 'string' ? e.state : null,
      navState: typeof e.navState === 'string' ? e.navState : null,
      scroll,
      ...(e.manual === true ? { manual: true } : {}),
      ...(typeof e.form === 'string' ? { form: e.form } : {}),
      ...(Number.isInteger(e.step) ? { step: e.step } : {}),
      ...(Array.isArray(e.steps) ? { steps: stepsOf(e.steps) } : {}),
      ...(typeof e.frames === 'string' ? { frames: e.frames } : {}),
    });
  }
  if (!next.length) return;
  state.entries = next;
  state.index = Math.max(0, Math.min(next.length - 1, index));
  changed(state);
}

/** The document that goes captured its old state for a cross-document view
 *  transition (CSS View Transitions 2, "outbound post-capture steps"): what
 *  the document shown in its place finds as it is revealed, or, given
 *  null, nothing. Only a document no longer the one shown is going. */
export function outboundParams(
  arrival: SessionArrival,
  size: string | null,
  /** The number the view of the document shown in its place takes the
   *  pictures by (`HtmlViewNode.transitionOutbound`), or null for none. */
  token: number | null = null,
): void {
  const state = stateOf(arrival.session);
  const to = state.shown;
  if (!to || to === arrival) return;
  state.inbound =
    size === null ? null : { doc: to.doc, size, token, at: now() };
}

/** How long the document shown in its place may take to be revealed and
 *  still run the transition (CSS View Transitions 2, the "implementation-
 *  defined duration"): Chromium's four seconds. */
const INBOUND_TIMEOUT = 4000;

/** What the document that went before this one captured for it, taken
 *  once (CSS View Transitions 2, "resolve inbound cross-document
 *  view-transition"): its snapshot containing block's size, or null where
 *  it captured nothing, nothing in time, or for another document. */
export function inboundParams(
  arrival: SessionArrival,
): { size: string; token: number | null } | null {
  const state = stateOf(arrival.session);
  const inbound = state.inbound;
  if (!inbound || inbound.doc !== arrival.doc) return null;
  state.inbound = null;
  return now() - inbound.at > INBOUND_TIMEOUT ? null : inbound;
}

const now = (): number => Date.now();

/** The page planned a navigation to another document, which the next one
 *  shown with the session takes. */
export function planSession(arrival: SessionArrival, plan: SessionPlan): void {
  if (!shown(arrival)) return;
  stateOf(arrival.session).plan = plan;
}

/** The document shown hears the host's traversals among its own entries
 *  (`HtmlSessionHistory.go`), the document shown in its place, and, where
 *  the session keeps it, that it is shown again or let go; the way to stop,
 *  which a document that goes calls, kept or not. */
export function liveSession(
  arrival: SessionArrival,
  handlers: LiveHandlers,
): () => void {
  const state = stateOf(arrival.session);
  if (state.shown !== arrival) return () => {};
  const live: Live = { arrival, ...handlers };
  state.live = live;
  return () => {
    if (state.live === live) state.live = null;
    if (state.kept.get(arrival.doc) === live) {
      state.kept.delete(arrival.doc);
      changed(state);
    }
  };
}

/** Each frame's session history across the documents it shows, kept on
 *  the frame so every view of it — drawn or held — and the host that loads
 *  its documents share one history. */
const FRAME_SESSIONS = new WeakMap<object, HtmlSessionHistory>();

export function frameSessionOf(frame: object): HtmlSessionHistory {
  let session = FRAME_SESSIONS.get(frame);
  if (!session) {
    session = new HtmlSessionHistory();
    FRAME_SESSIONS.set(frame, session);
  }
  return session;
}

/** The documents of each frame's session that were its `srcdoc`, by their
 *  numbers, and what it held: at their parent's address, which their entries
 *  have, and loaded again from what the attribute said then (`srcdocAgain`;
 *  HTML 7.4.1.2, the entry's document state's resource). */
const SRCDOCS = new WeakMap<HtmlSessionHistory, Map<number, string>>();

export function noteSrcdoc(
  session: HtmlSessionHistory,
  doc: number,
  text: string,
): void {
  const kept = SRCDOCS.get(session) ?? new Map<number, string>();
  SRCDOCS.set(session, kept.set(doc, text));
}

/** What an entry of a frame's session is loaded again from: its address, or
 *  `about:srcdoc` for one of a `srcdoc` document. Sent to its address, the
 *  frame showed the page it is in. */
export function entryAddress(
  session: HtmlSessionHistory,
  entry: HtmlSessionEntry,
): string {
  return SRCDOCS.get(session)?.has(entry.document) ? 'about:srcdoc' : entry.url;
}

/** What the attribute said of the `srcdoc` document a frame's session is
 *  going to by the step planned, or loads again: undefined where it is none
 *  the session knows. */
export function srcdocAgain(session: HtmlSessionHistory): string | undefined {
  const entry = goingTo(session);
  return entry && SRCDOCS.get(session)?.get(entry.doc);
}

/** The fragment of the entry the session steps to or loads again, which a
 *  `srcdoc` document is loaded without; '' for any other navigation. */
export function fragmentAgain(session: HtmlSessionHistory): string {
  const type = stateOf(session).plan?.type;
  if (type !== 'traverse' && type !== 'reload') return '';
  const url = goingTo(session)?.url ?? '';
  return url.includes('#') ? url.slice(url.indexOf('#')) : '';
}

/** The entry a step planned goes to, else the current one. */
function goingTo(session: HtmlSessionHistory): SessionRecord | undefined {
  const { plan, entries, index } = stateOf(session);
  return plan?.type === 'traverse'
    ? entries.find((e) => e.key === plan.key)
    : entries[index];
}

/** The documents with no realm of their own — a navigated `about:blank`, a
 *  `srcdoc` — that a frame's session has taken as its next entry. */
const BARE_SHOWN = new WeakSet<object>();

/**
 * A document with no realm of its own, which nothing calls `arriveAt` for,
 * is the next entry of its frame's session, once: as the host puts it in the
 * frame, before anything the page does next can navigate the frame on from
 * it, and else as its view first shows it. The frame's first `about:blank`
 * is skipped, since it is not an entry the Navigation API shows (HTML
 * 7.4.1): its session has no entries yet.
 */
export function showBare(
  frame: object,
  doc: object,
  url: string,
  referrerPolicy: () => string,
): void {
  if (BARE_SHOWN.has(doc)) return;
  const session = frameSessionOf(frame);
  if (session.entries.length === 0) return;
  BARE_SHOWN.add(doc);
  session.show(url, referrerPolicy);
}
