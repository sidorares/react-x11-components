// A page's windows, on the host's side: each a slot that outlives the
// documents it shows, and what opens one (docs/prd-popups.md).
//
// **One group, one process.** A window with an opener runs in its opener's
// process, as a realm of its own, whatever its origin, as frames do: a
// same-origin page reads `popup.document` in the call that opened it, and
// whether a window stays same-origin is not known until it has gone
// somewhere. So every window of a browsing context group is a `ScriptRunner`
// here, and a window with no opener, `noopener`, is the host's to put anywhere.
//
// **Another origin is a number.** `WindowSlot.adopt` hands a realm the global
// of a window of its own origin, which the host decides, and of no other: what
// a realm is handed its page has, since a page can replace all the facade
// calls. What crosses origins goes through the ops here, by the window's number.
//
// **A window is born with a realm.** `window.open` answers at once, and what
// it answers has a document, so its initial `about:blank` is made here, inside
// the op, before any `<Html>` exists for it. The `<Html>` the host mounts for
// it binds to that runner as a frame's view does (`bindFrame`), and lends it
// its seams. The documents after it are ordinary top-level `<Html scripts>`:
// each comes into the window as its runner is made (`WindowSlot.adopt`).
//
// **A slot outlives its documents, in both directions.** An opener that
// navigates keeps its popups, which then reach its next document: a slot is
// found again by what a window's documents share (`windowKey`) — the host's
// session, or the element of a frame.
//
// **A window leaves its group by being a new one.** A document whose
// `Cross-Origin-Opener-Policy` says so (`./coop.ts`) goes on in a slot of a
// group of its own, over a tree of its own (`WindowSlot.arrives`), and the slot
// it leaves behind is discarded to every window that had it. That keeps a group
// and its tree one to one, which `adopt`, `slotById`, `find` and `follow` stand
// on, and it asks nothing of a tree: a window leaves as a document comes in,
// which has no node of the old one and has yet to be handed anything.
import type { PageCsp } from './csp-host.js';
import type { Document, Element } from 'domhandler';

import type {
  HtmlNavigationSource,
  HtmlPopup,
  HtmlPopupFeatures,
  HtmlPopups,
} from '../popups.js';
import type { HtmlServiceWorkers } from '../service-workers.js';
import type { ServiceClient } from './sw-registry.js';
import { makeHtmlHandle } from '../index.js';
import type { HtmlHandle } from '../index.js';
import { reportEndpointsOf, runningScriptAt } from './csp-host.js';
import {
  determineReferrer,
  referredUnder,
  type ReferrerPolicy,
} from '../referrer.js';
import {
  groupSwitchReports,
  leavesGroup,
  openerPolicyOf,
  openerReportingOf,
  accessReports,
  type AccessSide,
  type CoopReport,
  reportOnlyRequiresSwitch,
  refusedAt,
  type DocumentHop,
  type EmbedderPolicy,
  type OpenerPolicy,
  type PolicyOf,
} from './coop.js';
import {
  DEEP_REALM,
  DomShared,
  SIBLING,
  TOP_REALM,
  blankDocument,
  trustworthy,
} from './host.js';
import type { FramePost, HandleInternals } from './host.js';
import type { RunnerSeams, ScriptRunner } from './runner.js';
import { ScriptEngine } from './engine.js';
import { SB_DOWNLOADS, SB_ORIGIN, sandboxOfPolicy } from './sandbox.js';
import type { SetTimeout, UrlClass } from './platform.js';
import type { HtmlStorageArea } from '../storage.js';

declare const setTimeout: SetTimeout;
declare const URL: UrlClass;
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

/** The first of the realms `runner` shares a tree or a group with that
 *  `is` what is looked for. */
function findRealm(
  runner: ScriptRunner,
  is: (at: ScriptRunner) => boolean,
): ScriptRunner | null {
  const tops = new Set<ScriptRunner>([runner.topmost]);
  for (const slot of runner.host.shared.windows?.slots ?? []) {
    if (slot.runner) tops.add(slot.runner.topmost);
  }
  const under = (at: ScriptRunner): ScriptRunner | null => {
    if (is(at)) return at;
    for (const child of at.frameRealms()) {
      const found = under(child);
      if (found) return found;
    }
    return null;
  };
  for (const top of tops) {
    const found = under(top);
    if (found) return found;
  }
  return null;
}

/** The realm of the page whose code is running (`ScriptEngine.incumbent`),
 *  among the realms `runner` shares a tree or a group with, else null. */
function incumbentRunner(runner: ScriptRunner): ScriptRunner | null {
  const engine = ScriptEngine.incumbent;
  if (!engine || engine === runner.engine) return null;
  return findRealm(runner, (at) => at.engine === engine);
}

/**
 * A window of the group handed to a frame's realm that comes to it by its
 * number: a frame's realm is no window of the group, so nothing linked the
 * two as windows are linked (`_linkWith`). It is handed the window's global
 * where they are of one origin-domain, and the link is taken away where they
 * are not, as each reach finds them.
 */
function linkFrameTo(runner: ScriptRunner, slot: WindowSlot): void {
  const there = slot.runner;
  if (runner.slot || !there) return;
  if (sameOriginDomain(runner, there)) {
    runner.engine.linkWindow(slot.id, there.engine);
  } else runner.engine.unlinkWindow(slot.id, false);
}

/** What `viewer` calls `target` (the facade's numbers, `tellMessage`), or
 *  null where it has no name for it. */
function nameFor(viewer: ScriptRunner, target: ScriptRunner): number | null {
  const up = viewer.parentRealm;
  const theirs = target.parentRealm;
  if (up?.runner === target) return 0;
  if (theirs?.runner === viewer) return theirs.from;
  if (up && theirs && up.runner === theirs.runner) return SIBLING + theirs.from;
  if (viewer.topmost === target) return TOP_REALM;
  // a window, to another of the group and to a frame of another alike: with
  // none for a frame, a message from its window's opener said it was from its
  // parent, and the answer went there
  if (!theirs && target.slot && viewer.topmost.slot) {
    linkFrameTo(viewer, target.slot);
    return -target.slot.id;
  }
  // any other frame, however deep and in whichever window of the group
  if (theirs) return DEEP_REALM + target.frameNumber;
  return null;
}

/** What the host's ops ask of a page's windows (`DomHost.windows`). */
export interface WindowOps {
  /** A new window with an opener, and its number, or 0 where the host
   *  showed none. */
  open(ask: PopupAsk): number;
  /** A new window with no opener, for a document with flags to hand on, which
   *  no tab could carry (`openApart`). */
  apart(ask: PopupAsk): void;
  /** The same for a document at `url` this realm runs with `flags` of its
   *  own, a frame's sandbox. */
  apartFor(url: string, flags: number, ask: PopupAsk): void;
  /** The window of the group a name finds, or 0. */
  find(name: string): number;
  /** Close a window, or this one for 0. */
  close(id: number): void;
  focus(id: number): void;
  navigate(id: number, url: string, replace: boolean): void;
  /** The host of the document that opened this window, else null. */
  openedBy(): object | null;
  /** The next document of this one's window takes the place of its entry:
   *  a `location.replace()` of it from a frame of another origin's in it,
   *  whose realm plans nothing in this one's session (`navigateTop`). */
  planReplace(): void;
  /** What the page set `window.name` to. */
  named(name: string): void;
  /** This window's opener is none from now on (`opener = null`). */
  disown(): void;
  /** A page wrote into this document, which ends its being the `about:blank`
   *  the window opened with (HTML, "is initial about:blank"). */
  wrote(): void;
  /** This document sends a window somewhere by a path the host sees none of,
   *  a same-origin window's `location`, or the top of its own frames for 0:
   *  what a local document there takes from it (`WindowSlot.initiator`). */
  initiates(id: number): void;
  /** A script of this document reached a window's document. */
  reached(id: number): void;
  /** A message to another realm, by what this one calls it: `name` is 0 for
   *  a frame's parent, a frame's id here, or a window's number made negative.
   *  Who it is from is the host's to say, and it goes only where the origin
   *  it is meant for is that realm's. `nested` for the parent of a frame in
   *  a frame's document with no realm of its own: that document's window. */
  post(
    name: number,
    text: string,
    targetOrigin: string,
    nested?: boolean,
  ): void;
  /** What the next message there says besides: that the window may go
   *  fullscreen, and this one's user activation. */
  delegate(
    name: number,
    targetOrigin: string,
    fullscreen: boolean,
    activation: string,
  ): void;
  /** Who a message this realm's window posts to a realm of its origin-domain,
   *  by what it calls that one, is from (HTML 9.3.3, the incumbent settings
   *  object), where that is another realm's code: the origin, and what the
   *  receiver calls it. Null for this realm's own. With no name, of one it
   *  posts to itself. */
  postsAs(name: number | null): { origin: string; from: number } | null;
  /** A port's message to another realm. */
  wire(name: number, text: string): void;
  /**
   * A frame of this document, by its id here, sent to an address by this
   * document where the frame's own runs in a realm of its own: told to that
   * realm as a navigation from this document's origin. 'done' where the
   * realm kept it — a fragment, or one its page canceled — 'load' where the
   * address is the host's to load, and undefined where no realm has it.
   */
  navigateFrame(
    id: number,
    url: string,
    post: boolean,
  ): 'done' | 'load' | undefined;
  /** A window's opener's number. */
  openerOf(id: number): number;
  /** The opener's number of the window this document's frames are in, which
   *  a frame reaches through a `top` of another origin (HTML 7.2.3.1). */
  topOpener(): number;
  /** The document a window of the group shows, by its number, and the
   *  number of the window that shows a document, or 0. */
  documentOf(id: number): Document | null;
  numberOf(document: Document): number;
  /** The global of a window's document handed to this realm, by what this
   *  one calls it (`DomHost._calls`): false where it has no realm, or is of
   *  another origin-domain. */
  hand(name: number): boolean;
  /** The same, of the realm a host is of. */
  handHost(host: object): boolean;
  /** A script of this document reached a property of a window whose
   *  top-level window is in another virtual browsing context group (HTML
   *  7.1.3.3): its reports are sent, and the body this document's observers
   *  are handed, as JSON, is answered, or '' where there is none. */
  access(id: number, key: string, set: boolean): string;
  /** A document of the page set `document.domain`: every realm of it is
   *  linked again with those it is now of one origin-domain with, and
   *  unlinked from those it is no longer (`relinkFrames`). */
  domainChanged(): void;
}

/** What a page asked for (`windowOpen`). */
export interface PopupAsk {
  url: string;
  name: string;
  features: HtmlPopupFeatures & { noreferrer?: boolean };
  post?: FramePost | null;
  /** Whether a user's activation was behind it, as the page had it before
   *  the window spent it: absent, as the host has it now. */
  user?: boolean;
  /** The referrer policy of the link that opened it, where it has one of its
   *  own, which its first document is asked for under. */
  policy?: ReferrerPolicy;
  /** Whether a Picture-in-Picture window is to be at its first size and not
   *  the one the last was left at (`preferInitialWindowPlacement`). */
  initialSize?: boolean;
}

/** The size each page's last Picture-in-Picture window was left at. */
const PIP_SIZES = new WeakMap<object, { width: number; height: number }>();

/** A runner made for a document the host asked for. */
export type MakeRunner = (
  document: Document,
  url: string,
  seams: RunnerSeams,
) => ScriptRunner;

/** What a window's documents share, and is found again by. */
const SLOTS = new WeakMap<object, WindowSlot>();

/** The next window's number: of the process and not of a group, since a host
 *  mounts its windows by it, and a window that left its group is still one of
 *  the host's. No realm can reach anything by it outside its own group. */
let nextWindow = 1;
/** The next virtual browsing context group's number (HTML, "virtual
 *  browsing context group ID"). */
let nextVirtualGroup = 1;

/** A browsing context group: the windows that can reach each other, over
 *  one tree of nodes. */
export class WindowGroup {
  readonly slots = new Set<WindowSlot>();
  /** A document of the group has a report-only opener policy: every realm
   *  of it tells the host of what it reaches of another window
   *  (`WindowSlot.access`), and none does until then. */
  coopWatched = false;

  constructor(readonly shared: DomShared) {
    shared.windows = this;
  }

  /** The next window's number. */
  number(): number {
    return nextWindow++;
  }
}

/** A top-level window, or a frame that opened one: its number in the group,
 *  and the document it shows now. */
export class WindowSlot {
  readonly id: number;
  name = '';
  opener: WindowSlot | null;
  /** The document it shows, while it has one. */
  runner: ScriptRunner | null = null;
  /** `close()` was called: `closed` reads true from then on, and no name
   *  finds it. */
  closing = false;
  /** The next document to come in is the one it opened at. */
  blank = false;
  /** A page opened it, and it has stayed in that group: `about:blank` here is
   *  of what made it, and a service worker's clients say `auxiliary`. */
  readonly auxiliary: boolean;
  /** It shows the `about:blank` it opened with, as a page left it (HTML, "is
   *  initial about:blank"). */
  initial = false;
  /** What the document it shows asks of the windows around it, and its
   *  origin: kept here, since a host may let one document go before it shows
   *  the next. None until its first document is in. */
  active: PolicyOf | null = null;
  /** Who is sending it somewhere, where that is not the document it shows:
   *  what a local document there has its policy from. */
  initiator: PolicyOf | null = null;
  /** The window left its group through this slot, and goes on in another:
   *  what the document it showed asks of the group reaches nothing. */
  severed = false;
  /** The group switch reports the last `arrives` made, which the document
   *  that came sends (`takeReports`). */
  reports: CoopReport[] = [];
  /** Its virtual browsing context group: its opener's as it is made, and a
   *  new one where its report-only policy would have taken it out of the
   *  group (HTML 7.1.3.3). An access between two windows of two is
   *  reported. */
  virtualGroup: number;
  /** The address its first navigation from its initial `about:blank` asked
   *  for (HTML, "initial URL"), before any redirect. */
  initialUrl: string | null = null;
  /** Its opener's document's origin as it was made (HTML, "opener origin
   *  at creation"). */
  readonly openerOrigin: string | null;

  /** The referrer the first request of a navigation of the window went
   *  with: its opener's, under its opener's policy, for its first
   *  document, and else the document it shows now, under that one's. */
  private _referrerFor(target: string): string {
    if (this.initial) {
      const from = this.popup?.referrer;
      return from
        ? (determineReferrer(from, target, this.popup!.creatorReferrerPolicy) ??
            '')
        : '';
    }
    // the document it shows, as its policy says where its runner is still
    // the one shown, and under the default policy where it is not
    const from = this.active?.reporting?.url ?? this.runner?.host.url;
    if (!from) return '';
    const host = this.runner?.host;
    const policy: ReferrerPolicy =
      host?.url === from && typeof host.documentReferrerPolicy === 'function'
        ? host.documentReferrerPolicy()
        : 'strict-origin-when-cross-origin';
    return determineReferrer(from, target, policy) ?? '';
  }

  /** The reports the last navigation made, given up to be sent. */
  takeReports(): CoopReport[] {
    const out = this.reports;
    this.reports = [];
    return out;
  }
  /** Its `sessionStorage` areas by origin, where it has its own: a window a
   *  page opened with an opener is given a copy of its opener's as it opens
   *  (`DomHost.copySessionShed`). Null where the storage's are its. */
  session: Map<string, HtmlStorageArea> | null = null;
  /** A document of this window has been shown. */
  private _shown = false;
  /** The windows whose realms this one's is linked with, holding each
   *  other's globals (`_linkWith`). */
  private readonly _linked = new Set<WindowSlot>();

  constructor(
    readonly group: WindowGroup,
    opener: WindowSlot | null,
    readonly popup: Popup | null,
    id = group.number(),
  ) {
    this.id = id;
    this.opener = opener;
    this.auxiliary = !!opener;
    this.virtualGroup = opener?.virtualGroup ?? nextVirtualGroup++;
    this.openerOrigin =
      opener?.runner?.host.origin ?? opener?.active?.origin ?? null;
    group.slots.add(this);
  }

  /** The sandboxing flags of each document this window shows (HTML, "popup
   *  sandboxing flag set"). */
  sandbox = 0;

  /** A document of this window's: it is the one shown from now on, and
   *  every other window of the group reaches it. */
  adopt(runner: ScriptRunner): void {
    const was = this.runner;
    const opened = !this._shown && !!this.opener;
    this.runner = runner;
    runner.slot = this;
    runner.host.sessionShed = this.session;
    this.name =
      String(
        runner.engine.call('__windowSelf', [
          this.id,
          this.opener?.id ?? 0,
          // a document with a name of its own, and none yet in the window,
          // keeps it: a window comes to have a slot as it is named
          this.name || null,
          this.popup?.features.popup ?? false,
          this.blank && !was,
          this.popup?.features.left ?? 0,
          this.popup?.features.top ?? 0,
          this.popup?.features.pictureInPicture ?? false,
        ]) ?? this.name,
      ) || this.name;
    if (this.popup && this._shown && !this.popup.referred) {
      // its opener's address under its opener's policy, as the request
      // for it went: an origin alone across origins. A document after its
      // first is referred by what sent the window to it, as any window's is
      // (`ScriptRunner`)
      const from = this.popup.takeReferrer();
      runner.host.referrer = from
        ? (determineReferrer(
            from,
            runner.host.url,
            this.popup.creatorReferrerPolicy,
          ) ?? '')
        : '';
    } else if (this.popup && !this._shown && this.popup.referrer) {
      // its initial `about:blank`, whose referrer is its creator's URL,
      // unredacted by any policy (HTML 7.3.1.2, "create a new browsing
      // context", step 13), and leaves the first document it goes to its own
      runner.host.referrer = this.popup.referrer;
    }
    this._shown = true;
    // and what it reports, which an `about:blank` has of its opener
    const reporting =
      runner.openerReporting ??
      (this.active?.value === runner.openerPolicy
        ? this.active.reporting
        : undefined);
    this.active = {
      value: runner.openerPolicy,
      origin: runner.host.origin,
      ...(reporting ? { reporting } : {}),
    };
    for (const other of this.group.slots) this._linkWith(other, false);
    // a report-only policy makes every realm of the group tell what it
    // reaches of another window, from now on
    const group = this.group;
    if (
      !group.coopWatched &&
      reporting &&
      reporting.reportOnly !== 'unsafe-none'
    ) {
      group.coopWatched = true;
      for (const slot of group.slots) {
        if (slot !== this) slot.runner?.engine.call('__coopWatch', []);
      }
    }
    if (group.coopWatched) runner.engine.call('__coopWatch', []);
    if (was !== runner) {
      runner.host.windowCame(
        was?.host ?? null,
        opened ? (this.opener?.runner?.host ?? null) : null,
      );
    }
    if (this.blank && was && was !== runner) {
      this.blank = false;
      if (this.popup) this.popup.initial = null;
      // HTML's "initialize the document object": the document that takes
      // the place of the one it was opened at, where it was opened at an
      // address, is that window. One opened at `about:blank` has finished
      // opening, and whatever it goes to next is
      // another window, whose page hears it go.
      const finished = /^about:blank(?:[?#]|$)/i.test(
        this.popup?.openedAt ?? '',
      );
      // and is of its agent cluster, which another isolation policy is not
      if (
        !finished &&
        sameOrigin(was, runner) &&
        was.host.isolationPolicy === runner.host.isolationPolicy
      ) {
        runner.engine.reuseWindow(was.engine);
      }
      was.dispose(null, !finished);
    }
  }

  /**
   * Hand this window's realm and another's each other's globals where the
   * host knows the two are of one origin-domain (`sameOriginDomain`), and
   * else take the link away. What a realm is handed its page has, however
   * the facade means to keep it, so another origin-domain's window is a
   * number there. `changed` relinks only where that answer differs from
   * what the two were linked as: a `document.domain` set
   * (`relinkGroup`), where a new document is linked whatever was before.
   */
  private _linkWith(other: WindowSlot, changed: boolean): void {
    const runner = this.runner;
    const there = other.runner;
    if (other === this || !runner || !there) return;
    const same = sameOriginDomain(runner, there);
    if (changed && same === this._linked.has(other)) return;
    if (same) {
      runner.engine.linkWindow(other.id, there.engine);
      there.engine.linkWindow(this.id, runner.engine);
      this._linked.add(other);
      other._linked.add(this);
    } else {
      runner.engine.unlinkWindow(other.id, false);
      there.engine.unlinkWindow(this.id, false);
      this._linked.delete(other);
      other._linked.delete(this);
    }
  }

  /** Link every two windows of the group again where whether they are of
   *  one origin-domain changed (`_linkWith`). */
  relinkGroup(): void {
    for (const slot of this.group.slots) {
      for (const other of this.group.slots) slot._linkWith(other, true);
    }
  }

  /** It is linked with no window any more. */
  private _unlinked(): void {
    for (const other of this._linked) other._linked.delete(this);
    this._linked.clear();
  }

  /** A document of this window's has gone. */
  left(runner: ScriptRunner): void {
    if (this.runner !== runner) return;
    this.runner = null;
    // the other windows go on reaching the window it had, as a WindowProxy
    // does until the next document's window takes its place (HTML 7.2.3,
    // [[Window]]), which `_linkWith` does as that document comes: a window
    // a COOP switch takes to another group never has one, and its opener
    // still reads the document it left (WPT's coop-csp-sandbox-navigate)
    this._unlinked();
  }

  /** The realm the window's `closed` is read in, and every other, is told
   *  at once; it goes in a task of its own (HTML 7.2.2.3, "close a
   *  browsing context"). */
  close(): void {
    if (this.closing) return;
    this.closing = true;
    for (const slot of this.group.slots) {
      slot.runner?.engine.call('__windowClosing', [this.id]);
    }
    setTimeout(() => this.discard(), 0);
  }

  /** It goes: its document unloads, and nothing reaches it from then on. */
  discard(): void {
    this.closing = true;
    const runner = this.runner;
    this.runner = null;
    this._unlinked();
    // the focus goes back to the window that opened it, as the window goes
    runner?.host.windowGoes(this.opener?.runner?.host ?? null);
    runner?.dispose();
    this.group.slots.delete(this);
    for (const slot of this.group.slots) {
      if (slot.opener === this) slot.opener = null;
      slot.runner?.engine.unlinkWindow(this.id, true);
    }
    this.popup?.discarded();
  }

  /** What a navigation's responses say of themselves, in the order they
   *  came. A local document has no response to say anything: it goes by who
   *  sent the window there, as WPT and every browser have it, where HTML's
   *  text gives one no policy and enforces none. */
  responses(
    url: string,
    headers: [string, string][],
    redirects: readonly DocumentHop[],
  ): PolicyOf[] {
    if (LOCAL.test(url)) {
      const from = this.initiator ?? this.active;
      return from
        ? [{ value: from.value, origin: originOfUrl(url, from.origin) }]
        : [];
    }
    return [...redirects, { url, headers }].map((hop) => ({
      value: openerPolicyOf(hop.headers, trustworthy(hop.url)),
      origin:
        (this.sandbox | sandboxOfPolicy(hop.headers)) & SB_ORIGIN
          ? 'null'
          : originOfUrl(hop.url),
      reporting: openerReportingOf(
        hop.headers,
        hop.url,
        trustworthy(hop.url),
        reportEndpointsOf(hop.headers),
      ),
    }));
  }

  /**
   * A top-level document comes to this window, and this is the slot it comes
   * into: this one, or one of a group of its own, where its responses take
   * the window out of this one (HTML, "obtain a browsing context to use for a
   * navigation response"). `key` is what a tab's slot is found by.
   */
  arrives(
    url: string,
    headers: [string, string][],
    redirects: readonly DocumentHop[],
    key: object,
  ): WindowSlot {
    const active = this.active;
    // its first document, which `open` says the policy of, or a window on its
    // way out, which a new slot would bring back
    if (!active || this.closing) return this;
    const responses = this.responses(url, headers, redirects);
    const refused = refusedAt(this.sandbox, responses);
    const read = refused === null ? responses : responses.slice(0, refused + 1);
    const leaves = leavesGroup(this.initial, active, read);
    // what it reports of a switch, where its group has more than this window
    // (HTML 7.1.3.4), sent by the document that comes (`takeReports`)
    if (this.group.slots.size > 1 && !LOCAL.test(url)) {
      this.reports.push(
        ...groupSwitchReports(
          this.initial,
          active,
          read,
          this.initiator?.origin ?? active.origin,
          this._referrerFor(redirects[0]?.url ?? url),
        ),
      );
    }
    const last = read.at(-1) ?? active;
    // its first navigation's address (HTML, "enforce a response's opener
    // policy", step 3), and a virtual group of its own where its report-only
    // policies would have switched groups (HTML, "obtain a browsing context
    // to use for a navigation response", step 9.1)
    if (this.initial && this.initialUrl === null && !LOCAL.test(url)) {
      this.initialUrl = redirects[0]?.url ?? url;
    }
    if (!leaves) {
      let current = active;
      for (const response of read) {
        if (reportOnlyRequiresSwitch(this.initial, current, response)) {
          this.virtualGroup = nextVirtualGroup++;
          break;
        }
        current = response;
      }
    }
    // a top-level window with no opener and that opened none it is still
    // the opener of, going from a document to one of another origin, comes
    // to it with no name (HTML 7.4.2.3, the browsing context name cleared as
    // a cross-origin navigation commits), but for one leaving its initial
    // `about:blank`, whose name was given as it was opened
    if (
      !leaves &&
      !this.initial &&
      !this.opener &&
      ![...this.group.slots].some((slot) => slot.opener === this) &&
      !LOCAL.test(url) &&
      last.origin !== active.origin
    ) {
      this.name = '';
    }
    this.initial = false;
    this.initiator = null;
    const slot = leaves ? this._sever(key) : this;
    slot.active = last;
    return slot;
  }

  /** The window goes on in a slot of a new group, over a tree of its own, with
   *  no opener and no name (`arrives`). To everything of this group this slot
   *  is a window that was discarded, and what it had is nobody's. */
  private _sever(key: object): WindowSlot {
    const next = new WindowSlot(
      new WindowGroup(new DomShared()),
      null,
      this.popup,
    );
    next.sandbox = this.sandbox;
    next._shown = this._shown;
    if (this.popup) this.popup.slot = next;
    else SLOTS.set(key, next);
    this.severed = true;
    this.closing = true;
    const was = this.runner;
    this.runner = null;
    this.group.slots.delete(this);
    for (const slot of this.group.slots) {
      if (slot.opener === this) slot.opener = null;
      slot.runner?.engine.unlinkWindow(this.id, true);
      was?.engine.unlinkWindow(slot.id, true);
    }
    // nothing else lets the document it opened with go: a view only binds it
    if (this.blank) {
      if (this.popup) this.popup.initial = null;
      was?.dispose(null, true);
    }
    return next;
  }

  /** It goes somewhere: its document's own navigation, which that document
   *  hears of first. */
  navigate(
    url: string,
    how: 'here' | 'replace',
    post: FramePost | null,
    source?: HtmlNavigationSource,
  ): void {
    const seams = this.runner?.seams;
    if (!seams) return;
    // a replace, which the document asked of may be another origin's that
    // plans nothing: the next document takes the place of the entry
    if (how === 'replace') seams.session?.replace();
    seams.navigate(url, how, post, undefined, source);
  }
}

/** The cross-origin accessible window property names (HTML 7.2.3.1,
 *  CrossOriginProperties of a Window). */
const CROSS_ORIGIN_NAMES = new Set([
  'window',
  'self',
  'location',
  'close',
  'closed',
  'focus',
  'blur',
  'frames',
  'length',
  'top',
  'opener',
  'parent',
  'postMessage',
]);

/** Whether two documents are of one origin-domain (HTML 7.1.1), as the
 *  host says (`DomHost.sameOriginDomainWith`): what one realm reaches of
 *  another, and what `document.domain` relaxes. */
export function sameOriginDomain(a: ScriptRunner, b: ScriptRunner): boolean {
  return a.host.sameOriginDomainWith(b.host);
}

/**
 * Link each of a document's frames' realms with it again where whether the
 * two are of one origin-domain changed since they were linked, and theirs
 * with their frames' in turn: a frame's host knows what it was linked as
 * (`foreignParent`), and a realm is handed the other's global only where the
 * host says so (`ScriptEngine.link`).
 */
function relinkFrames(parent: ScriptRunner): void {
  for (const child of parent.frameRealms()) {
    const from = child.parentRealm?.from;
    if (from === undefined) continue;
    const same = sameOriginDomain(parent, child);
    if (same !== !child.host.foreignParent) {
      child.host.foreignParent = !same;
      parent.engine.link(child.engine, from, !same, true, child.nestedFrame);
      child.linkTop();
    }
    relinkFrames(child);
  }
}

/** Whether two documents are of one origin, one of `about:blank` being the
 *  origin of what made it, and an opaque origin being no other's. */
function sameOrigin(a: ScriptRunner, b: ScriptRunner): boolean {
  if (a.host.origin !== b.host.origin) return false;
  // an opaque origin is one document's, and those that document made
  return (
    a.host.origin !== 'null' || a.host.opaqueOrigin === b.host.opaqueOrigin
  );
}

/** Whether a document may send a window to an address: a `javascript:` URL
 *  runs in the document it is sent to, so it is only that origin's to send
 *  (HTML 7.4.2.3.2, which ends the navigation there), and a host hears of
 *  none. Asked here, of the address as `URL` left it, and not of what the
 *  page's realm says it is. */
function maySend(from: ScriptRunner, to: WindowSlot, url: string): boolean {
  return (
    !/^javascript:/i.test(url) ||
    (!!to.runner && sameOriginDomain(from, to.runner))
  );
}

/**
 * A window opened at a `javascript:` URL: its script runs in the window's
 * `about:blank` a task later, where the document that opened it lets it
 * (CSP 3, 4.2.4, "Should navigation request of type be blocked by Content
 * Security Policy?", of the navigation's initiator), and a violation is the
 * opener's to hear. The window opens whatever its policies say, as in every
 * browser.
 */
function runOpenedAt(popup: Popup, url: string, from: ScriptRunner): void {
  from.host.cspScan();
  const source = `javascript:${javascriptSourceOf(url)}`;
  if (!from.host.csp.inline('navigation', source, '', null)) return;
  setTimeout(() => {
    const there = popup.initial;
    if (!there || popup.closed) return;
    there.engine.call('__javascriptOpened', [url]);
  }, 0);
}

/** The script a `javascript:` URL holds: what follows its scheme,
 *  percent-decoded and read as UTF-8 (HTML, "evaluate a `javascript:` URL"). */
function javascriptSourceOf(url: string): string {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (const piece of url
    .replace(/^javascript:/i, '')
    .split(/(%[0-9a-f]{2})/i)) {
    if (/^%[0-9a-f]{2}$/i.test(piece)) bytes.push(parseInt(piece.slice(1), 16));
    else bytes.push(...encoder.encode(piece));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** The slot of a document, which is made for it the first time something
 *  asks: a window nothing opened and that opens nothing has none. */
function slotOf(runner: ScriptRunner): WindowSlot {
  if (runner.slot) return runner.slot;
  const shared = runner.host.shared;
  const group = shared.windows ?? new WindowGroup(shared);
  const slot = new WindowSlot(group, null, null);
  // a frame's window is in its top-level window's virtual group
  const top = runner.topmost.slot;
  if (top && top !== slot) slot.virtualGroup = top.virtualGroup;
  SLOTS.set(runner.windowKey, slot);
  slot.adopt(runner);
  return slot;
}

/** The slot a window's next document comes into, where it has one. */
export function slotFor(key: object): WindowSlot | null {
  return SLOTS.get(key) ?? null;
}

/** A document with no response of its own: `about:blank`, whatever comes
 *  after it, and what a page made and named by a URL. */
const LOCAL = /^(about:blank([?#]|$)|blob:)/i;

/** An address that matches `about:blank` (HTML 2.4.2). */
const ABOUT_BLANK = /^about:blank(?:[?#]|$)/i;

/** The origin of an address, or `fallback` for none: `about:blank` has one
 *  only by who sent the window there. */
function originOfUrl(url: string, fallback = 'null'): string {
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? fallback : origin;
  } catch {
    return fallback;
  }
}

/** What a local document takes from a document that sends a window to it:
 *  the policy of the top of its frames, where it is of that origin (HTML,
 *  "creating a new browsing context"). */
function policyFrom(runner: ScriptRunner): PolicyOf {
  const top = runner.topmost;
  return {
    value: sameOrigin(runner, top) ? top.openerPolicy : 'unsafe-none',
    origin: runner.host.origin,
  };
}

/** What a handle answers from where its boxes are, and changes nothing. */
const MEASURES: ReadonlySet<PropertyKey> = new Set([
  'elementRect',
  'elementRects',
  'elementAt',
  'pageElementAt',
  'elementsAt',
  'offsetRect',
  'clientBox',
  'checkVisibility',
  'innerText',
  'textRects',
  // and a frame's document in it, in the same way
  'viewless',
]);

/** A handle on no `<Html>`, which answers nothing: a window's until the host
 *  mounts one. */
const idleHandle = () => makeHtmlHandle({ current: null }, () => {});

/** A window a page opened, as its host is handed it, and the seat its first
 *  document runs in. */
export class Popup implements HtmlPopup {
  readonly id: number;
  readonly name: string;
  readonly features: HtmlPopupFeatures;
  readonly referrer: string | null;
  /** What it is sent there with, which moves with `url`. */
  post: FramePost | null;
  /** What opened it, which its `about:blank` is the origin and the base of. */
  readonly creator: string;
  /** The host of the document that opened it, its one permitted sandboxed
   *  navigator where that is sandboxed (HTML 7.4.2.1). */
  readonly openedBy: object | null;
  slot!: WindowSlot;
  /** The document it opened with, until the first it navigates to. */
  initial: ScriptRunner | null = null;
  /** The address the page opened it at. */
  readonly openedAt: string;
  /** What keeps the service workers of the document that opened it, and that
   *  document as a client of them: its `about:blank` is under the same. */
  readonly serviceKeeper: HtmlServiceWorkers | null;
  readonly creatorClient: ServiceClient | null;
  private _url: string;
  private _width: number;
  private _height: number;
  private _closes = new Set<() => void>();
  private _focuses = new Set<() => void>();
  private _resizes = new Set<
    (size: { width: number; height: number }) => void
  >();
  private _views: RunnerSeams[] = [];
  /** A Picture-in-Picture window's greatest size, and who keeps the size it
   *  is left at. */
  private readonly _most?: { width: number; height: number };
  private readonly _left?: (size: { width: number; height: number }) => void;
  private _sheets: string[] = [];
  private _idle = idleHandle();
  private _referred = false;
  private _source: HtmlNavigationSource | undefined;

  constructor(
    ask: PopupAsk,
    creator: string,
    id: number,
    /** What made it, where that has a runner: a document with no script of
     *  its own has no service workers to hand on. */
    opener: ScriptRunner | null,
  ) {
    this.id = id;
    this.openedBy = opener?.host ?? null;
    const sent = opener?.host.navigationSource(ask.url);
    const source =
      sent &&
      referredUnder(
        sent,
        ask.features.noreferrer ? 'no-referrer' : (ask.policy ?? ''),
      );
    this._source =
      source && typeof ask.user === 'boolean'
        ? { ...source, user: ask.user }
        : source;
    this.serviceKeeper = opener?.serviceKeeper ?? null;
    this.creatorClient = opener?.host.serviceClient ?? null;
    this._url = ask.url;
    this.openedAt = ask.url;
    this.name = ask.name;
    this.features = ask.features;
    this._width = Math.max(0, Math.floor(ask.features.width ?? 0));
    this._height = Math.max(0, Math.floor(ask.features.height ?? 0));
    if (opener && ask.features.pictureInPicture) {
      // smaller than the screen, whatever it asks or is resized to, and two
      // fifths of it where nothing says (Document Picture-in-Picture, 2.1,
      // step 11): a page cannot cover the screen with a window kept over all
      const page = opener.host;
      const { width, height } = page.screenSize();
      this._most = {
        width: Math.floor(width * 0.8),
        height: Math.floor(height * 0.8),
      };
      const last = ask.initialSize ? undefined : PIP_SIZES.get(page);
      this._width = last?.width ?? (this._width || Math.floor(width * 0.4));
      this._height = last?.height ?? (this._height || Math.floor(height * 0.4));
      this._width = Math.min(this._width, this._most.width);
      this._height = Math.min(this._height, this._most.height);
      this._left = (size) => void PIP_SIZES.set(page, size);
      this._left({ width: this._width, height: this._height });
    }
    this.creator = creator;
    this.referrer = ask.features.noreferrer ? null : creator;
    this.post = ask.post ?? null;
  }

  /** The document that sent it to where it goes first. */
  get source(): HtmlNavigationSource | undefined {
    return this._source;
  }

  get url(): string {
    return this._url;
  }

  get closed(): boolean {
    return this.slot?.closing ?? false;
  }

  get width(): number {
    return this._width;
  }

  get height(): number {
    return this._height;
  }

  resizeTo(width: number, height: number): void {
    const { _most: most } = this;
    const w = Math.min(
      Math.max(0, Math.floor(Number(width) || 0)),
      most?.width ?? Infinity,
    );
    const h = Math.min(
      Math.max(0, Math.floor(Number(height) || 0)),
      most?.height ?? Infinity,
    );
    if (w === this._width && h === this._height) return;
    this._width = w;
    this._height = h;
    const size = { width: w, height: h };
    this._left?.(size);
    for (const listener of [...this._resizes]) listener(size);
  }

  /** The opaque origin that opened it, where one did: what its first
   *  document is of, which `creator`, an address, does not say. */
  creatorOrigin: object | null = null;
  /** The document that made it, which its `about:blank` shares an origin
   *  with, `document.domain` and all (`DomHost.creatorDocument`). */
  creatorDocument: Document | null = null;
  /** The base URL of the document whose code opened it, which its
   *  `about:blank` has for its own (HTML 7.3.1.2, "about base URL"), where
   *  that need not be its opener's. */
  creatorBase: string | null = null;
  /** The policies of the document that made it, which its first
   *  `about:blank` has (CSP 3, 4.2.1). */
  creatorCsp: PageCsp<unknown> | null = null;
  /** The embedder policy of the document that opened it, which its
   *  `about:blank` takes (HTML 7.1.4). */
  creatorEmbedder: EmbedderPolicy = 'unsafe-none';
  /** And its isolation policy (`DomHost.isolationPolicy`). */
  creatorIsolation: EmbedderPolicy = 'unsafe-none';
  /** The referrer policy of the document that opened it, which the request
   *  for its first document went under (`groupSwitchReports`). */
  creatorReferrerPolicy: ReferrerPolicy = 'strict-origin-when-cross-origin';

  /** The sandboxing flags each document it shows has. */
  get sandbox(): number {
    return this.slot?.sandbox ?? 0;
  }

  get downloads(): boolean {
    return !(this.sandbox & SB_DOWNLOADS);
  }

  /** Whether its flags turn a document down (`refusedAt`): a network error,
   *  so nothing of it is run or drawn. */
  refuses(
    url: string,
    headers: [string, string][],
    redirects: readonly DocumentHop[],
  ): boolean {
    if (!this.slot?.sandbox || LOCAL.test(url)) return false;
    const read = this.slot.responses(url, headers, redirects);
    return refusedAt(this.slot.sandbox, read) !== null;
  }

  /** A document it shows runs nothing, so no runner brings it in: it may
   *  take the window out of its group all the same. */
  arrivedBare(
    url: string,
    headers: [string, string][],
    redirects: readonly DocumentHop[],
  ): void {
    this.slot?.arrives(url, headers, redirects, this);
  }

  /** What the document it opened with is, for the `<Html>` that draws it:
   *  null once another has taken its place. */
  get initialDocument(): Document | null {
    return this.initial?.host.document ?? null;
  }

  /** Whether its first document has come, which its opener refers. */
  get referred(): boolean {
    return this._referred;
  }

  /** `document.referrer` of the first document it shows, and of no other. */
  takeReferrer(): string {
    this._referred = true;
    return this.referrer ?? '';
  }

  close(): void {
    if (!this.slot.closing) this.slot.discard();
  }

  onClose(listener: () => void): () => void {
    this._closes.add(listener);
    return () => this._closes.delete(listener);
  }

  onFocus(listener: () => void): () => void {
    this._focuses.add(listener);
    return () => this._focuses.delete(listener);
  }

  onResize(
    listener: (size: { width: number; height: number }) => void,
  ): () => void {
    this._resizes.add(listener);
    return () => this._resizes.delete(listener);
  }

  focused(): void {
    for (const listener of [...this._focuses]) listener();
  }

  discarded(): void {
    for (const listener of [...this._closes]) listener();
    this._closes.clear();
  }

  /** The seams its first document runs with: the opener's until a view is
   *  mounted, and that view's after, as a frame's do (`bindFrame`). */
  seams(opener: RunnerSeams): RunnerSeams {
    const current = (): RunnerSeams => this._views.at(-1) ?? opener;
    // what is measured in it before then is read in a view no window draws,
    // as a frame's is (`DomHost._viewless`): a page that opens a window,
    // writes into it and measures, in one task, finds it laid out
    let standIn: { view: HtmlHandle; width: number; height: number } | null =
      null;
    const measured = (): HtmlHandle | null => {
      const host = this.initial?.host;
      if (!host) return null;
      const { width, height } = viewport();
      if (standIn?.width === width && standIn.height === height) {
        return standIn.view;
      }
      const view = (
        opener.handle as HtmlHandle & Partial<HandleInternals>
      ).viewless?.(
        host.document,
        { width, height },
        host.documentBaseUrl(),
        'UTF-8',
        undefined,
        false,
        () => host.viewOriginOf(host.document),
      );
      standIn = view ? { view, width, height } : null;
      return view ?? null;
    };
    /** Whether a view is mounted and its pane has a size. */
    const laidOut = (): boolean => !!this._views.at(-1)?.viewport().width;
    const viewport: RunnerSeams['viewport'] = () => {
      const v = current().viewport();
      return laidOut()
        ? v
        : {
            ...v,
            width: this._width || v.width,
            height: this._height || v.height,
            scrollX: 0,
            scrollY: 0,
          };
    };
    const handle = new Proxy({} as RunnerSeams['handle'], {
      get: (_, key) => {
        if (key === 'refresh') standIn = null;
        return Reflect.get(
          (MEASURES.has(key) && !laidOut() && measured()) ||
            (this._views.at(-1)?.handle ?? this._idle),
          key,
        );
      },
    });
    const adopt = (sheets: string[]): void => {
      this._sheets = sheets;
      for (const view of this._views) view.adopt?.(sheets);
    };
    // what the document asks before a view is mounted waits for the host,
    // which reads where to go from `url` as it mounts one
    /** The base of the document whose code sent it to `about:blank`, where
     *  that is of its origin. */
    const senderBase = (): string | null => {
      const by = this.initial && incumbentRunner(this.initial);
      return by?.host.sameOriginDomainWith(this.initial!.host)
        ? by.host.documentBaseUrl()
        : null;
    };
    const navigate: RunnerSeams['navigate'] = (to, how, post, name, source) => {
      if (this._views.length || how === 'tab') {
        // opened at `about:blank` and sent to it again: another document,
        // which a host mounts as it does any, and not the first one again
        if (
          how !== 'tab' &&
          ABOUT_BLANK.test(to) &&
          ABOUT_BLANK.test(this.openedAt || 'about:blank')
        ) {
          this.creatorBase = senderBase() ?? this.creatorBase;
          this.initial = null;
        }
        current().navigate(to, how, post, name, source);
      } else {
        this._url = to;
        this.post = post ?? null;
        if (source) this._source = source;
        // to `about:blank`, which no host loads where the window shows it
        if (ABOUT_BLANK.test(to)) {
          this.initial?.blankLoaded(() => this._url === to, senderBase());
        }
      }
    };
    // `window.stop()` aborts the navigation the window was opened with (HTML
    // 7.2.6.10), and it keeps its `about:blank`, with what its opener put
    // there. A host that shows it already has asked for the document
    const stopWindow = (): void => {
      if (this._views.length || ABOUT_BLANK.test(this._url)) return;
      this._url = 'about:blank';
      this.post = null;
    };
    return new Proxy({} as RunnerSeams, {
      get: (_, key) => {
        if (key === 'handle') return handle;
        if (key === 'viewport') return viewport;
        if (key === 'adopt') return adopt;
        if (key === 'navigate') return navigate;
        if (key === 'stopWindow') return stopWindow;
        if (key === 'popup') return this;
        if (key === 'session') return null;
        if (key === 'unshown') return !this._views.length;
        return Reflect.get(current(), key);
      },
    });
  }

  /** The `<Html>` that draws its first document (`useScripts`). */
  bindFrame(
    _document: Document,
    _url: string,
    _frame: Element | null,
    view: RunnerSeams,
  ): ScriptRunner | null {
    if (!this.initial) return null;
    this._views.push(view);
    if (this._sheets.length) view.adopt?.(this._sheets);
    return this.initial;
  }

  /** That `<Html>` has gone. */
  releaseFrame(_document: Document, view: RunnerSeams): void {
    const at = this._views.indexOf(view);
    if (at >= 0) this._views.splice(at, 1);
  }
}

/** The `about:blank` a window opened in a group opens with, whose first
 *  document `arrives` holds the next to: HTML, "creating a new browsing
 *  context". */
function startWindow(
  popup: Popup,
  slot: WindowSlot,
  flags: number,
  policy: OpenerPolicy,
  document: Document,
  seams: RunnerSeams,
  make: MakeRunner,
  reporting?: PolicyOf['reporting'],
): void {
  slot.name = popup.name;
  popup.slot = slot;
  slot.blank = true;
  // what the window's every document starts with, unless the page that
  // opened it lets it out (`allow-popups-to-escape-sandbox`)
  slot.sandbox = flags;
  slot.group.shared.documents.add(document);
  // at the address it was opened at where that is `about:blank` with a
  // query or a fragment, which no navigation goes to: the URL and history
  // update steps give the document that address (HTML, "window open steps")
  const at = ABOUT_BLANK.test(popup.openedAt) ? popup.openedAt : 'about:blank';
  const blank = make(document, at, popup.seams(seams));
  popup.initial = blank;
  blank.openerPolicy = policy;
  slot.active = {
    value: policy,
    origin: blank.host.origin,
    // what it reports of a switch is its opener's, whose policy it has
    ...(reporting ? { reporting } : {}),
  };
  slot.initial = true;
  // nothing to wait for: `window.open` hands it back complete
  void blank.parsed();
  blank.loaded();
}

/**
 * A window with no opener, from a document with sandboxing flags to hand on. A
 * tab is the host's and carries no flags, so such a window never is one: it is
 * a window of this process, shown as any is, in a group of its own, where its
 * every document keeps them. A host that shows no windows has nothing to keep
 * them in, so nothing opens, which `document` has no way to tell from a blocked
 * popup. `from` is what the host was handed for a document that has no runner:
 * a sandbox with no `allow-scripts`.
 */
export function openApart(
  ask: PopupAsk,
  from: {
    url: string;
    flags: number;
    seams: RunnerSeams;
    runner: ScriptRunner | null;
  },
  make: MakeRunner,
): void {
  const popups = from.seams.popups;
  if (!popups) {
    from.seams.log(
      'warn',
      `A window of a sandboxed document has nowhere to keep its flags: ${ask.url} was not opened.`,
    );
    return;
  }
  const popup = new Popup(ask, from.url, nextWindow++, from.runner);
  if (!popups.open(popup)) return;
  const group = new WindowGroup(new DomShared());
  startWindow(
    popup,
    new WindowSlot(group, null, popup, popup.id),
    from.flags,
    'unsafe-none',
    blankDocument(),
    from.seams,
    make,
  );
}

/** Whether a window this document opens has no opener: one of another origin
 *  than the top of its frames, under a `same-origin` policy there (HTML, "the
 *  rules for choosing a navigable"). HTML says the document's own policy, which
 *  a frame has none of, and notes the rule as nested documents' "in the
 *  presence of an opener policy": WPT and browsers read the top's. */
function opensNoOpener(runner: ScriptRunner): boolean {
  // a credentialless document's windows are none of its page's
  if (runner.host.credentialless) return true;
  const top = runner.topmost;
  return (
    (top.openerPolicy === 'same-origin' ||
      top.openerPolicy === 'same-origin-plus-coep') &&
    !sameOrigin(runner, top)
  );
}

/** What opens and reaches a document's windows (`DomHost.windows`). */
export function windowOps(
  runner: ScriptRunner,
  make: MakeRunner,
): WindowOps & {
  follow(
    url: string,
    target: string,
    noopener: boolean,
    noreferrer: boolean,
    post: FramePost | null,
    policy?: ReferrerPolicy,
    /** What the link's `windowfeatures` ask of it. */
    features?: HtmlPopupFeatures | null,
  ): boolean;
} {
  /** The group this document can reach: none once its window has left it,
   *  whatever is left of it while the host lets it go. */
  const reachable = (): WindowGroup | null =>
    runner.slot?.severed ? null : runner.host.shared.windows;
  const slotById = (id: number): WindowSlot | null => {
    if (!id) return slotOf(runner);
    for (const slot of reachable()?.slots ?? []) {
      if (slot.id === id) return slot;
    }
    return null;
  };
  /** The realm a name is, and what that one calls this one. */
  const realmAt = (
    name: number,
  ): { runner: ScriptRunner; from: number } | null => {
    if (name < 0) {
      const there = slotById(-name)?.runner;
      if (!there) return null;
      return { runner: there, from: nameFor(there, runner) ?? 0 };
    }
    // a frame of the parent's document, which a frame reaches through a
    // parent of another origin's (`SIBLING` in the facade's `farWindowOf`):
    // each calls the other by its frame's number there
    if (name >= SIBLING) {
      const parent = runner.parentRealm;
      const there = parent?.runner.frameRealm(name - SIBLING);
      return there && parent
        ? { runner: there, from: SIBLING + parent.from }
        : null;
    }
    // the top of this one's frames, and any other frame of the page's
    if (name === TOP_REALM) {
      const top = runner.topmost;
      return top === runner
        ? null
        : { runner: top, from: DEEP_REALM + runner.frameNumber };
    }
    if (name >= DEEP_REALM) {
      const frame = runner.host.frameNumbered(name - DEEP_REALM);
      const shown = frame && runner.host.shared.frames.get(frame);
      const there =
        shown && findRealm(runner, (at) => at.host.document === shown);
      return there
        ? { runner: there, from: nameFor(there, runner) ?? 0 }
        : null;
    }
    if (name > 0) {
      const there = runner.frameRealm(name);
      return there && { runner: there, from: 0 };
    }
    return runner.parentRealm;
  };
  const find = (name: string): WindowSlot | null => {
    const group = reachable();
    if (!name || !group) return null;
    for (const slot of group.slots) {
      if (!slot.closing && slot.runner && slot.name === name) return slot;
    }
    return null;
  };
  /** Whether a press or a key is behind what opens a window, spending it,
   *  and `blocked` told where none is. */
  const allowed = (popups: HtmlPopups, url: string): boolean => {
    if (!runner.host.mayConnect(url)) return false;
    if (
      popups.unblocked ||
      runner.engine.call('__windowActivation', null) === true
    ) {
      return true;
    }
    popups.blocked?.(url);
    return false;
  };
  const apart = (ask: PopupAsk): void => {
    openApart(
      ask,
      {
        url: runner.host.url,
        flags: runner.host.popupSandbox,
        seams: runner.seams,
        runner,
      },
      make,
    );
  };
  const open = (asked: PopupAsk): number => {
    const popups = runner.seams.popups;
    if (!popups || !runner.host.mayConnect(asked.url)) return 0;
    // a window sent to a `javascript:` URL is opened at `about:blank`, and
    // the URL's script runs there (HTML, "window open steps": a navigation
    // of the new window, whose `javascript:` URL no host loads)
    const javascript = /^javascript:/i.test(asked.url) ? asked.url : null;
    const ask = javascript ? { ...asked, url: 'about:blank' } : asked;
    const alone = opensNoOpener(runner);
    // a tab is the host's, and carries no sandboxing flags, so a window that
    // has to keep them stays here, in a group of its own
    if (alone) {
      if (runner.host.popupSandbox) apart({ ...ask, name: '' });
      else {
        runner.seams.navigate(
          ask.url,
          'tab',
          ask.post ?? null,
          '',
          runner.host.tabSource(ask.user, ask.url),
        );
      }
      return 0;
    }
    const from = slotOf(runner);
    const popup = new Popup(ask, runner.host.url, from.group.number(), runner);
    popup.creatorOrigin = runner.host.opaqueOrigin;
    popup.creatorDocument = runner.host.document;
    // a base alone, which a page's `<base>` may name any site in: what goes
    // by the document's origin reads `creator` and `creatorOrigin`
    const by = incumbentRunner(runner);
    popup.creatorBase = (
      by?.host.sameOriginDomainWith(runner.host) ? by : runner
    ).host.documentBaseUrl();
    popup.creatorCsp = runner.host.csp as PageCsp<unknown>;
    popup.creatorEmbedder = runner.host.embedderPolicy;
    popup.creatorIsolation = runner.host.isolationPolicy;
    popup.creatorReferrerPolicy = runner.host.documentReferrerPolicy();
    if (!popups.open(popup)) return 0;
    // a document its session keeps from before is of another tree, whose
    // windows this one's are not: it is loaded again where it is gone back
    // to, and finds them (WPT's rel-opener-prevents-browsing-context-group-
    // change)
    runner.forgetKept();
    const slot = new WindowSlot(from.group, from, popup, popup.id);
    slot.session = runner.host.copySessionShed();
    startWindow(
      popup,
      slot,
      runner.host.popupSandbox,
      policyFrom(runner).value,
      blankDocument(),
      runner.seams,
      make,
      sameOrigin(runner, runner.topmost)
        ? (runner.topmost.openerReporting ?? undefined)
        : undefined,
    );
    if (javascript) runOpenedAt(popup, javascript, runner);
    return slot.id;
  };
  /** Another realm's global handed to this one, where the two are of one
   *  origin-domain. */
  const handTo = (there: ScriptRunner | null | undefined): boolean =>
    !!there &&
    there !== runner &&
    sameOriginDomain(runner, there) &&
    runner.engine.handOver(there.engine);
  return {
    open,
    openedBy: () => runner.slot?.popup?.openedBy ?? null,
    apart(ask) {
      const popups = runner.seams.popups;
      if (!popups || allowed(popups, ask.url)) apart(ask);
    },
    apartFor(url, flags, ask) {
      const popups = runner.seams.popups;
      if (!popups || allowed(popups, ask.url)) runner.openFor(url, flags, ask);
    },
    find: (name) => {
      const slot = find(name);
      if (!slot) return 0;
      // (WPT's duplicate-name-order)
      linkFrameTo(runner, slot);
      return slot.id;
    },
    close(id) {
      const slot = slotById(id);
      if (!slot || slot.closing) return;
      if (slot.popup || slot.runner?.closeTab()) slot.close();
    },
    focus(id) {
      slotById(id)?.popup?.focused();
    },
    navigate(id, url, replace) {
      const slot = slotById(id);
      if (slot && maySend(runner, slot, url) && runner.host.mayConnect(url)) {
        slot.initiator = policyFrom(runner);
        slot.navigate(
          url,
          replace ? 'replace' : 'here',
          null,
          runner.host.navigationSource(url),
        );
      }
    },
    planReplace() {
      runner.seams.session?.replace();
    },
    named(name) {
      // a tab's name outlives its document, and a frame's too: the next
      // document either shows is named so (HTML 7.3.1, target name)
      if (!runner.frame) slotOf(runner).name = name;
      else runner.host.shared.frameNames.set(runner.frame, name);
    },
    disown() {
      if (runner.slot) runner.slot.opener = null;
    },
    wrote() {
      if (runner.slot) runner.slot.initial = false;
    },
    initiates(id) {
      const slot = id ? slotById(id) : runner.topmost.slot;
      if (slot) slot.initiator = policyFrom(runner);
    },
    reached(id) {
      const there = slotById(id)?.runner;
      if (there && sameOriginDomain(runner, there)) {
        runner.engine.reached(there.engine);
      }
    },
    post(name, text, targetOrigin, nested = false) {
      const to = realmAt(name);
      if (!to) return;
      const origin =
        nested && runner.frame
          ? to.runner.host.originAround(runner.frame)
          : to.runner.host.origin;
      // the message is from the realm whose code posts it (HTML 9.3.3, the
      // incumbent settings object), which may be another realm of this one's
      // origin-domain that reached this one's window for the target
      const there = incumbentRunner(runner);
      const named = there && nameFor(to.runner, there);
      const by = named === null || !there ? runner : there;
      const from = by === runner ? to.from : named!;
      // `/` is this realm's own origin, which that one is not, or this would
      // have its global; a message for another origin goes nowhere
      if (targetOrigin !== '*') {
        const meant =
          targetOrigin === '/' ? by.host.origin : originOfUrl(targetOrigin);
        if (meant === 'null' || meant !== origin) return;
      }
      to.runner.engine.call('__messageAcross', [
        text,
        by.host.origin,
        from,
        by.host.opaqueKey ?? '',
        nested,
      ]);
    },
    delegate(name, targetOrigin, fullscreen, activation) {
      const to = realmAt(name);
      const meant =
        targetOrigin === '/' ? runner.host.origin : originOfUrl(targetOrigin);
      if (!to || (targetOrigin !== '*' && meant !== to.runner.host.origin)) {
        return;
      }
      to.runner.engine.call('__delegated', [fullscreen, activation]);
    },
    postsAs(name) {
      const there = incumbentRunner(runner);
      const to =
        there && (name === null ? runner : (realmAt(name)?.runner ?? null));
      const from = to && nameFor(to, there);
      return from === null ? null : { origin: there!.host.origin, from };
    },
    wire(name, text) {
      const to = realmAt(name);
      to?.runner.engine.call('__wireAcross', [text, to.from]);
    },
    navigateFrame(id, url, post) {
      const there = runner.frameRealm(id);
      if (!there) return undefined;
      // who asks is the host's to say, not this realm's
      // a document of another origin-domain tells it nothing of another
      // document (HTML 7.4.2.2, "navigate")
      const said = there.engine.call('__navigatedFrom', [
        url,
        sameOriginDomain(runner, there),
        post,
      ]);
      return said === 'done' ? 'done' : 'load';
    },
    domainChanged() {
      // every realm of the page's: the documents its windows show, their
      // frames, and the windows to each other
      const top = runner.topmost;
      const slot = top.slot;
      if (!slot) {
        relinkFrames(top);
        return;
      }
      for (const other of slot.group.slots) {
        if (other.runner) relinkFrames(other.runner);
      }
      slot.relinkGroup();
    },
    openerOf: (id) => slotById(id)?.opener?.id ?? 0,
    topOpener: () => {
      const slot = runner.topmost.slot;
      const opener = slot && !slot.severed ? slot.opener : null;
      if (!opener) return 0;
      linkFrameTo(runner, opener);
      return opener.id;
    },
    documentOf: (id) => slotById(id)?.runner?.host.document ?? null,
    numberOf(document) {
      for (const slot of reachable()?.slots ?? []) {
        if (slot.runner?.host.document === document) return slot.id;
      }
      return 0;
    },
    hand: (name) => handTo(realmAt(name)?.runner),
    handHost: (host) => handTo(findRealm(runner, (at) => at.host === host)),
    access(id, key, set) {
      // the accessor is the realm whose code is running, which reached the
      // window through this realm's proxy of it: `openee.other` is the
      // openee's proxy of a window the opener's script reaches
      const accessor = incumbentRunner(runner) ?? runner;
      const top = accessor.topmost;
      // HTML 7.1.3.3, step 7: nothing of a frame whose ancestors are of
      // another origin than its top-level document
      for (let at: ScriptRunner | null = accessor; at && at !== top;) {
        if (at.host.origin !== top.host.origin) return '';
        at = at.parentRealm?.runner ?? null;
      }
      const from = top.slot;
      const to = slotById(id);
      const there = to?.runner;
      if (!from || !to || !there || to === from) return '';
      if (from.virtualGroup === to.virtualGroup) return '';
      // the cross-origin accessible window property names (HTML 7.2.3.1),
      // a frame by its index or its name, and of a set, `location` alone
      let property = '';
      if (set) property = key === 'location' ? key : '';
      else if (CROSS_ORIGIN_NAMES.has(key)) property = key;
      else if (/^(?:0|[1-9]\d*)$/.test(key)) {
        if (Number(key) < there.host.frames().length) property = 'indexed';
      } else if (
        there.host
          .frames()
          .some((f) => f.frame.attribs.name === key && key !== '')
      ) {
        property = 'named';
      } else if (
        sameOriginDomain(accessor, there) &&
        there.host.hasNamedElement(key)
      ) {
        // of the window's own origin-domain, an element its named
        // properties find, which another origin's reaches nothing of
        property = 'named';
      }
      if (!property) return '';
      const topOf = (slot: WindowSlot | null): ScriptRunner | null =>
        slot?.runner?.topmost ?? null;
      // an opener a frame of a top-level window is, is that window
      const relation =
        topOf(from.opener) === there.topmost
          ? 'openee'
          : topOf(to.opener) === top
            ? 'opener'
            : 'other';
      const sideOf = (
        doc: ScriptRunner,
        topDoc: ScriptRunner,
        slot: WindowSlot,
      ): AccessSide => ({
        url: doc.host.url,
        origin: doc.host.origin,
        reporting: slot.active?.reporting ?? null,
        referrer: topDoc.host.referrer ?? '',
        initialUrl: slot.initialUrl,
        openerOrigin: slot.openerOrigin,
      });
      const where = runningScriptAt() ?? {};
      const made = accessReports(
        relation,
        property,
        sideOf(accessor, top, from),
        sideOf(there, there, to),
        where,
      );
      const send = (doc: ScriptRunner, report: typeof made.from): void => {
        if (!report?.endpoint) return;
        doc.host.sendReport(
          report.endpoint,
          JSON.stringify([
            {
              type: 'coop',
              age: 0,
              url: report.url,
              user_agent: '',
              body: report.body,
            },
          ]),
          'application/reports+json',
        );
      };
      send(top, made.from);
      send(there, made.to);
      // the accessed document's observers hear of it in a task of their
      // own, and so do the accessor's where it is not this realm, which
      // queues its own as the access is made
      const later = (doc: ScriptRunner, report: typeof made.from): void => {
        if (!report) return;
        void Promise.resolve().then(() =>
          doc.engine.call('__queueReport', [
            'coop-access-violation',
            report.url,
            JSON.stringify(report.body),
          ]),
        );
      };
      later(there, made.to);
      // a report from a top-level document's frame is that document's, as
      // Chromium has it
      if (accessor !== runner || accessor !== top) {
        later(top, made.from);
        return '';
      }
      return made.from
        ? JSON.stringify({ url: made.from.url, body: made.from.body })
        : '';
    },
    follow(url, target, noopener, noreferrer, post, policy = '', features) {
      // what comes of it may be no window at all, and is never a tab
      const flags = runner.host.popupSandbox;
      const popups = runner.seams.popups;
      if (!popups && !flags) return false;
      const there = find(target);
      if (there) {
        if (maySend(runner, there, url) && runner.host.mayConnect(url)) {
          there.initiator = policyFrom(runner);
          there.navigate(
            url,
            'here',
            post,
            referredUnder(
              runner.host.navigationSource(url),
              noreferrer ? 'no-referrer' : policy,
            ),
          );
        }
        return true;
      }
      if (noopener && !flags) return false;
      if (popups && !allowed(popups, url)) return true;
      const name = target.toLowerCase() === '_blank' ? '' : target;
      const ask = {
        url,
        name,
        features: { popup: false, ...features, noreferrer },
        post,
        policy,
      };
      if (noopener) {
        apart(ask);
        return true;
      }
      const opened = open(ask);
      // one with no opener has no number, and it has been seen to all the same
      return !!opened || !!flags || opensNoOpener(runner);
    },
  };
}
