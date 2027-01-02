// `<Html scripts>`: what turns a document's scripts on with one prop. The
// engine is the example browser's — a `node:vm` context a document over the
// DOM `<Html>` draws (`./runner.ts`) — and this is the wiring the browser
// did by hand, with a default for every seam it filled in:
//
//   - **What is fetched stays the host's.** A `<script src>` and the modules
//     a script imports are asked for through `onResource`, as `kind:
//     'script'`, beside the document's images and sheets; a page's own
//     `fetch`, `XMLHttpRequest`, a frame's document and a worker's script go
//     through `scripts.fetch`, and with none they fail as a request with no
//     network does. `useHtmlNetwork` is both, from one line.
//   - **Where the page is shown is read from where it is.** The viewport a
//     page measures, scrolls and hears `scroll` from is the scroll pane
//     around the element — the host's — and its zoom is the `scale` between
//     the two, as the browser's was its own pane and its own zoom.
//   - **What leaves the document is handed back.** `location`, `open`,
//     `history.go`, the title and the console go to seams that do nothing
//     by default, since a component navigates nowhere by itself; a link or
//     a form whose target names one of the page's frames loads it there,
//     and every other one still goes to `onLink` and `onSubmit`.
//   - **Frames and workers are on**, each a seam's flag away from off.
//
// Light on purpose: `<Html>` imports it whether or not a document turns
// scripts on, and the engine is loaded only once one does (`./hook.ts`).
import { documentReferrerPolicy, linkReferrerPolicy } from '../referrer.js';
import { EARLY_HINT_LINKS } from '../link-header.js';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { HtmlPrefetchRequest, HtmlSyncNetwork } from '../network.js';
import type { ReactNode } from 'react';
import type { DrawnNode, MouseEvent as X11MouseEvent } from 'react-x11';

import type {
  Document,
  Element,
  EmbeddedRect,
  FormSubmission,
  HtmlDomEvent,
  HtmlHandle,
  HtmlProps,
  ResourceRequest,
  ResourceResult,
  ScriptRequest,
} from '../index.js';
import { isOwnAddress, originAt, serializedOrigin } from '../url.js';
import type { DocumentOrigin } from '../url.js';
import type { ResourceAsker, ResourceCors } from '../resources.js';
import type { ValueModule } from './script-origin.js';
import { decodeInEncoding, readyFor } from '../encoding.js';
import { answeredBytes, sriMatches } from '../sri.js';
import { fireDomEvent } from '../dom-events.js';
import { preloadCors, scriptTypeOf, tagOf } from '../dom.js';
import type { ParserCustom } from '../dom.js';
import { ELEMENT_INITIATORS } from '../resource-timing.js';
import type { ResourceClock, ResourceContext } from '../resource-timing.js';
import { HTML_USER_AGENT } from '../network.js';
import type { HtmlServiceWorkers } from '../service-workers.js';
import { NO_MEDIA_DEVICES } from '../media-devices.js';
import type { HtmlMediaDevices } from '../media-devices.js';
import type { HtmlWebGL } from '../webgl.js';
import type { HtmlWebGPU } from '../webgpu.js';
import type { HtmlWebNN } from '../webnn.js';
import { NO_WEBRTC } from '../rtc.js';
import type { HtmlWebRTC } from '../rtc.js';
import { NO_WEBTRANSPORT } from '../transport.js';
import type { LoadedScript } from './script-origin.js';
import {
  SB_ORIGIN,
  SB_FORMS,
  SB_POPUPS,
  SB_PROPAGATES,
  SB_SCRIPTS,
  sandboxOfPolicy,
} from './sandbox.js';
import type { HtmlWebTransport } from '../transport.js';
import { NO_WEBSOCKET } from '../socket.js';
import type { HtmlProtocolHandlers } from '../protocol-handlers.js';
import type { HtmlWebSocket } from '../socket.js';
import type { HtmlClipboard, HtmlClipboardData } from '../clipboard.js';
import type { HtmlNotifications } from '../notifications.js';
import type { HtmlWakeLock } from '../wake-lock.js';
import type { BounceTracking } from '../bounce-tracking.js';
import type { HtmlClientHints } from '../client-hints.js';
import type { HtmlDevices } from '../devices.js';
import type { HtmlPictureInPicture } from '../picture-in-picture.js';
import type { HtmlNavigationSource, HtmlPopup, HtmlPopups } from '../popups.js';
import type { HtmlPermissions } from '../permissions.js';
import type { HtmlDocumentCookies } from '../cookies.js';
import type { HtmlStorage } from '../storage.js';
import type { MediaEventHandler } from '../media.js';
import type { MediaAction } from '../media-controls.js';
import type { ImageOutcome } from '../parsed.js';
import { expectsNoLinkedResources } from '../speculate.js';
import { speculationRefused, throughWorker, useScripts } from './hook.js';
import type { ScriptProps } from './hook.js';
import type { DocumentHop } from './coop.js';
import { resourcePolicyOf } from './coop.js';
import { trustworthy } from '../fetch-metadata.js';
import type {
  DomHost,
  FetchRequest,
  FetchResponse,
  FramePost,
  HtmlVisibility,
} from './host.js';
import type { AbortSignalLike } from './platform.js';
import type { ScriptsOptions, ViewLink } from './runner.js';
import type { FrameContext } from './frames.js';
import type { HtmlSessionHistory } from './session.js';
import { linkClicked, linkOpener, linkTarget, navigableFor } from './target.js';

declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };
declare const performance: { now(): number };

/** What a resource the document asked for was asked for by, as its resource
 *  timing entry says it (Resource Timing 2, `initiatorType`): the element
 *  that names it, or `css` where a style does. */
function initiatorOf(request: ResourceRequest): string {
  const tag = request.element ? tagOf(request.element) : '';
  // an Early Hints response's preload (HTML 7.4.6)
  if (request.element && EARLY_HINT_LINKS.has(request.element)) {
    return 'early-hints';
  }
  if (tag === 'link') {
    // a module preload's module is a script's fetch, and no link's (Resource
    // Timing 2; WPT's initiator-type/link)
    if (request.kind === 'script' && !isPreloadRequest(request)) return 'other';
    // what a `<link>` names itself, and not what the sheet it names
    // imports or draws with, an `@import`, a font, an image
    const href = (request.element.attribs.href ?? '').trim();
    const own =
      !!href &&
      (request.url === href ||
        request.url.split('#')[0].endsWith(href.replace(/^\.?\//, '')));
    return own ? 'link' : 'css';
  }
  switch (request.kind) {
    case 'image':
      // the document a `<use>` names an element of
      if (request.markup) return 'other';
      // a body's own attribute, and not a style's cursor or background
      if (tag === 'body' && !namesBackground(request)) return 'css';
      return [
        'img',
        'input',
        'image',
        'video',
        'object',
        'embed',
        'body',
      ].includes(tag)
        ? tag
        : 'css';
    case 'script':
      return 'script';
    default:
      return 'css';
  }
}

/** Whether a `<body>`'s `background` attribute names what is asked for. */
function namesBackground({ element, url }: ResourceRequest): boolean {
  const own = (element.attribs.background ?? '').trim();
  return !!own && url.endsWith(own.replace(/^(?:\.*\/)+/, ''));
}

/** Whether a request is a preload's: a `<link rel=preload>`'s, or what the
 *  speculative parse found (`ResourceRequest.speculative`). */
function isPreloadRequest(request: ResourceRequest): boolean {
  if (request.speculative) return true;
  const el = request.element;
  return (
    !!el &&
    tagOf(el) === 'link' &&
    /(?:^|[\t\n\f\r ])preload(?:[\t\n\f\r ]|$)/i.test(el.attribs.rel ?? '')
  );
}

/**
 * A script's or a font's preload key (HTML 4.6.7.12): its destination, its
 * URL and its mode, which says its credentials mode as well. A preload's is
 * what its `crossorigin` says, `no-cors` where it says nothing, whatever
 * mode its host was asked in, since every font of another origin is asked
 * for in CORS (`fontAllowed`); and a font is `anonymous` CORS whatever asks
 * for it (CSS Fonts 4, 4.8.2), so a font preload with no `crossorigin` is
 * taken by nothing. Null for anything else, which the store keeps by its
 * URL (`ResourceStore`).
 */
function preloadKeyOf(request: ResourceRequest): string | null {
  const { kind, element } = request;
  if (kind !== 'script' && kind !== 'font') return null;
  let mode: string;
  if (isPreloadRequest(request) && element && tagOf(element) === 'link') {
    mode = preloadCors(element) ?? 'no-cors';
  } else {
    mode = request.cors?.mode ?? (kind === 'font' ? 'anonymous' : 'no-cors');
  }
  return `${kind} ${request.url.split('#')[0]} ${mode}`;
}

/** The integrity metadata a request is to be held to: its element's
 *  `integrity`, a preload's link's or a script's; none for a font. */
function integrityOf(request: ResourceRequest): string {
  const { element } = request;
  if (!element || (request.kind === 'font' && !isPreloadRequest(request))) {
    return '';
  }
  return (element.attribs.integrity ?? '').trim();
}

/**
 * A resource the document asks its host for, timed for the resource timing
 * entry its page reads: a clock on the request (`ResourceRequest.timing`),
 * which the host stamps as it fetches, and the page told once it is in. A
 * request the host declined without asking anything is no fetch, and makes
 * none; a `<video>`'s and an `<audio>`'s are the player's.
 */
async function timedResource<T>(
  /** Where the page is told, asked once the fetch is over: a document's
   *  first resources may be asked for before its engine is up. */
  reporter: () =>
    | ((clock: ResourceClock, context: Omit<ResourceContext, 'origin'>) => void)
    | null,
  request: ResourceRequest,
  ask: (request: ResourceRequest) => T | Promise<T>,
  /** Whether the element's fetch blocks rendering, asked as it starts. */
  blocking: (element: Element) => boolean = () => false,
): Promise<T> {
  const report = (
    clock: ResourceClock,
    context: Omit<ResourceContext, 'origin'>,
  ): void => {
    try {
      reporter()?.(clock, context);
    } catch {
      // the page's record of the fetch, which the fetch does not wait on
    }
  };
  if (
    request.opaqueSheet ||
    request.kind === 'video' ||
    request.kind === 'audio' ||
    !/^https?:/i.test(request.url)
  ) {
    return ask(request);
  }
  const clock: ResourceClock = { start: performance.now(), hops: [] };
  const initiatorType = initiatorOf(request);
  const context: Omit<ResourceContext, 'origin'> = {
    name: request.url,
    initiatorType,
    // an import's importer, what a sheet names the sheet's, and what a
    // script put in or named the script's
    initiatorUrl:
      request.referrer && /^https?:/i.test(request.referrer)
        ? request.referrer
        : initiatorType !== 'css' && request.element
          ? ELEMENT_INITIATORS.get(request.element)
          : null,
    mode: request.cors ? 'cors' : 'no-cors',
    // a script's own fetch, or a sheet's, and what a sheet imports
    renderBlocking:
      !!request.element &&
      (request.kind === 'stylesheet' ||
        (request.kind === 'script' && tagOf(request.element) === 'script')) &&
      blocking(request.element),
  };
  // a speculative fetch that came to nothing is forgotten, and the element
  // it stood in for asks again (`ResourceStore._fail`), whose fetch is the
  // one the page is told of; but one an element took while it was on its
  // way is that element's, which asks no second time
  const askedAgain = () => !!request.speculative && !request.taken?.by;
  let result: T;
  try {
    result = await ask({ ...request, timing: clock });
  } catch (error) {
    clock.end ??= performance.now();
    clock.failed = true;
    if (!askedAgain()) report(clock, context);
    throw error;
  }
  clock.end ??= performance.now();
  if (result === null || result === undefined) {
    // declined, or a host that says nothing of how it went. A speculative
    // fetch that came to nothing is forgotten, and the element it stood in
    // for asks again (`ResourceStore._fail`): that fetch is the one the
    // page is told of, or a failed sheet the scan read ahead to is two
    // entries (WPT's resource-timing-failed-fetch)
    if ((clock.hops.length || clock.cache) && !askedAgain()) {
      report(clock, context);
    }
    return result;
  }
  if (!clock.hops.length && !clock.cache) {
    clock.hops.push({
      url: request.url,
      sent: clock.start,
      answered: clock.end,
      status: 200,
      headers: [],
    });
  }
  report(clock, context);
  return result;
}

/** What a document's own fetches are made with (`DocumentFetches`). */
export interface DocumentFetchSeams {
  /** The document, null until its handle has one. */
  document(): object | null;
  /** Its realm's host, null until its engine is up, or what tells the page's
   *  realm, which runs a document with none of its own. */
  host(): Pick<DomHost, 'resourceTimed' | 'rendersBlockedBy'> | null;
  /** The document's origin, `null` where it is opaque or not known. */
  origin(): DocumentOrigin;
  /** What a blob URL a realm of the page made holds. */
  blobBytes(url: string): Uint8Array | null;
}

/**
 * What a document fetches, as its page reads it: each fetch a resource timing
 * entry of the document's, and a preload its preloaded resource, which the
 * request it is for takes. One for each document, a frame's as much as the
 * page's: handed the page's, a frame's scripts were entries of the page's,
 * what else it asked for none at all, and its preloads were fetched twice.
 */
export class DocumentFetches {
  seams: DocumentFetchSeams;

  /** The document's map of preloaded resources (HTML 4.6.7.12), of the
   *  scripts and the fonts `<Html>` asks for itself: each by its preload key
   *  until a request of the same key takes it (`_preloaded`), with the
   *  integrity metadata its link named. Its document is null until the
   *  handle has one, which a speculative parse is ahead of: the map is that
   *  document's once it does, and a new document's is a new map. */
  private _preloads: {
    doc: object | null;
    map: Map<
      string,
      { made: Promise<unknown>; integrity: string; speculative: boolean }
    >;
  } | null = null;

  /** What each view of the document asked for, by the element it is for, or
   *  the document's own, and then its kind and URL. A frame's document can
   *  have a second view — the page mounts one over a frame a holder ran, or
   *  shows one again it had hidden — whose own store has nothing in it, and
   *  what that asks for the document has already: the same answer, and never
   *  an entry of its own. An image's is kept only while it is on its way,
   *  its bytes being the store's. */
  private _asked = new WeakMap<
    object,
    Map<string, { view: object; made: Promise<ResourceResult | null> | null }>
  >();

  constructor(seams: DocumentFetchSeams) {
    this.seams = seams;
  }

  /** A request of the document's, made with `ask` where no preload answers
   *  it, and told to its page. */
  load<T>(
    request: ResourceRequest,
    ask: (request: ResourceRequest) => T | Promise<T>,
  ): Promise<T> {
    return this._preloaded(request, () =>
      timedResource(
        // where it is told, once the engine is up
        () => {
          const host = this.seams.host();
          return host
            ? (clock, context) => host.resourceTimed(clock, context)
            : null;
        },
        request,
        ask,
        (element) => this.seams.host()?.rendersBlockedBy(element) ?? false,
      ),
    );
  }

  /**
   * What `<Html>` asks its host for, but for a blob URL: that is the page's
   * own, and no host could fetch it, so what a page draws of a `File` it was
   * given, before it uploads it, is answered here.
   */
  async resource(
    request: ResourceRequest,
    ask: (request: ResourceRequest) => unknown,
    /** The view that asks, where the document can have another. */
    view: object = this,
  ): Promise<ResourceResult | null> {
    if (!request.url.startsWith('blob:')) {
      const answer = (asked: ResourceRequest) =>
        ask(asked) as Promise<ResourceResult | null>;
      const on = request.element ?? this;
      const key = `${request.kind} ${request.url}`;
      const before = this._asked.get(on)?.get(key);
      if (before && before.view !== view) {
        return before.made ?? answer(request);
      }
      const made = this.load(request, answer);
      const entry: {
        view: object;
        made: Promise<ResourceResult | null> | null;
      } = { view, made };
      let of = this._asked.get(on);
      if (!of) this._asked.set(on, (of = new Map()));
      of.set(key, entry);
      const settled = () => {
        if (request.kind === 'image') entry.made = null;
      };
      made.then(settled, settled);
      return made;
    }
    // a turn on, since this is asked from inside the page's own ops
    await Promise.resolve();
    const bytes = this.seams.blobBytes(request.url);
    if (!bytes) throw new Error(`${request.url} holds nothing.`);
    const { kind } = request;
    return kind === 'image' || kind === 'font' || kind === 'stylesheet'
      ? ({ kind, bytes } as ResourceResult)
      : null;
  }

  /**
   * A script's or a font's request, answered by a preload of its key the
   * document made, which it takes, once (HTML 4.6.7.12, "consume a preloaded
   * resource"): no fetch and no resource timing entry of its own, the
   * preload's being the one. Only a request that names no integrity, or the
   * preload's, takes it. A preload is kept for the request that takes it,
   * and a second preload of the same key, the speculative parse's and then
   * the element's, finds the first and leaves it there. One that came to
   * nothing hands the request that takes it nothing, a network error as it
   * is in HTML; one that threw leaves the request its own fetch.
   */
  private async _preloaded<T>(
    request: ResourceRequest,
    fetch: () => Promise<T>,
  ): Promise<T> {
    const key = preloadKeyOf(request);
    if (!key) return fetch();
    const doc = this.seams.document();
    let kept = this._preloads;
    if (kept?.doc && doc && kept.doc !== doc) kept = this._preloads = null;
    if (kept && !kept.doc && doc) kept.doc = doc;
    const preload = isPreloadRequest(request);
    if (!kept) {
      if (!preload) return fetch();
      kept = this._preloads = { doc, map: new Map() };
    }
    const { map } = kept;
    const held = map.get(key);
    if (held) {
      // what the speculative parse asked for and came to nothing — refused
      // until the realm is up, or by a policy — is no preload: the element,
      // or what takes it, asks for its own
      const own = async (): Promise<T> => {
        if (map.get(key) === held) map.delete(key);
        return preload ? this._preloaded(request, fetch) : fetch();
      };
      if (preload) {
        if (!held.speculative) return held.made as Promise<T>;
        return held.made.then((result) => (result ?? own()) as T, own);
      }
      const integrity = integrityOf(request);
      if (integrity && integrity !== held.integrity) return fetch();
      map.delete(key);
      let result: T;
      try {
        result = (await held.made) as T;
      } catch {
        return fetch();
      }
      return result || !held.speculative ? result : fetch();
    }
    if (!preload) return fetch();
    const integrity = integrityOf(request);
    // what fails the link's `integrity` is a network error, to the link and
    // to what takes it (SRI 3.3.5), and an opaque body fails any metadata
    // that names a hash: a link of another origin with no `crossorigin`
    const made = integrity
      ? fetch().then(async (result) => {
          const own =
            !!preloadCors(request.element!) ||
            isOwnAddress(request.url, this.seams.origin());
          return result &&
            (await sriMatches(integrity, answeredBytes(result), own))
            ? result
            : (null as T);
        })
      : fetch();
    const speculative = !!request.speculative;
    const entry = { made, integrity, speculative };
    map.set(key, entry);
    made.then(
      (result) => {
        if (!result && speculative && map.get(key) === entry) map.delete(key);
      },
      () => {
        if (map.get(key) === entry) map.delete(key);
      },
    );
    return made;
  }
}

const h = React.createElement;

const NO_HEADERS: [string, string][] = [];
const NO_HOPS: DocumentHop[] = [];

/** A window opened by a page, as an `<Html>` that draws its first document
 *  reads it (`./popups.ts`). */
type OpenedWindow = HtmlPopup &
  ViewLink['parent'] & {
    initialDocument: Document | null;
    creator: string;
    creatorBase: string | null;
    sandbox: number;
    refuses(
      url: string,
      headers: [string, string][],
      redirects: readonly DocumentHop[],
    ): boolean;
    arrivedBare(
      url: string,
      headers: [string, string][],
      redirects: readonly DocumentHop[],
    ): void;
  };

/** The pane a document is shown in, as its scripts measure it: its size
 *  and its scroll in CSS pixels, the zoom between those and the window's
 *  logical pixels, the device's pixels to a CSS pixel, and where its top
 *  left is in the window, in logical pixels. */
export interface ScriptViewport {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  /** Where `scrollX` counts from, in the same pixels: the viewport's scroll
   *  origin, past 0 where it is at the right of a document that spills past
   *  its left — an `rtl` page's — and `scrollX` is what is scrolled from
   *  the left of all of it. 0 where it is left out. */
  originX?: number;
  /** Where `scrollY` counts from, the same way: past 0 where the origin is
   *  at the bottom of a document that spills past its top. */
  originY?: number;
  /** Whether `height` is the document's own, as it is where no scroll pane
   *  is around the element: a change of it is the document's, and no
   *  resize of a window (`snapshotSize`). */
  fits?: boolean;
  zoom: number;
  dpr: number;
  left: number;
  top: number;
}

/**
 * What a document's scripts may reach outside it, for `<Html scripts>`.
 * Every field has a default; the ones left out are the reasonable thing
 * for a component that shows a page, and an application that is a browser
 * fills them in.
 */
export interface HtmlScripts {
  /**
   * A page's `fetch` and `XMLHttpRequest`, a frame's document, a worker's
   * script — a request, any method, and the response whatever its status.
   * The engine keeps a page to what its origin and CORS let it read before
   * it asks. Default: none, and every such request fails as one with no
   * network does. `useHtmlNetwork(url).fetch` is one.
   */
  fetch?: (
    request: FetchRequest,
    signal: AbortSignalLike,
  ) => Promise<FetchResponse>;
  /**
   * The headers of the response the document came in, for what it says of
   * itself to the engine: its `Content-Security-Policy`'s `sandbox`, which a
   * frame's response is read for as it arrives, and its
   * `Cross-Origin-Opener-Policy`. Default: none. `HtmlNetwork`'s `document`
   * and `html` answer them.
   */
  headers?: [string, string][];
  /**
   * The responses that redirected the document here, first first, with where
   * each came from: a redirect's own `Cross-Origin-Opener-Policy` counts,
   * whatever the document's says. Default: none. `HtmlNetwork`'s `document`
   * and `html` answer them.
   */
  redirects?: DocumentHop[];
  /**
   * The headers of the Early Hints response its navigation kept
   * (`HtmlProps.earlyHints`). Default: none. `HtmlNetwork`'s `document` and
   * `html` answer them.
   */
  earlyHints?: [string, string][];
  /**
   * Whether the document came from a prefetch its referrer's speculation
   * rules made (`HtmlDocument.prefetched`), which its navigation entry says
   * as `deliveryType: "navigational-prefetch"`. Default: no.
   */
  prefetched?: boolean;
  /**
   * What the fetch that brought the document was timed at, on the clock a
   * page reads, for its navigation entry: when each request on the way was
   * sent and answered and when the body ended (`HtmlNetwork`'s `document`
   * and `html` answer it as `timing`). Default: none, and the entry says 0
   * of the fetch.
   */
  navigationTiming?: ResourceClock;
  /**
   * The document that sent the window to this one, as `navigate` handed it,
   * where the host loads the document for a page (`HtmlNavigationSource`): a
   * text directive in its URL is scrolled into view as it loads only behind
   * a user's activation there (URL Fragment Text Directives, 3.5.4). A window
   * a page opened goes by its `popup.source`, and a navigation a document
   * plans in its `session` carries what it had. Default: none, a navigation
   * of the host's own — its address bar, a bookmark — which may.
   */
  sentBy?: HtmlNavigationSource;
  /**
   * What watches where each window goes for sites that only pass it on, and
   * lets go of their cookies as the host has it (`BounceTracking`). The same
   * one goes to every document of a browser. Default none: nothing is noted
   * of where a window has been.
   */
  bounceTracking?: BounceTracking;
  /**
   * What servers may be told of the browser and its machine where they ask
   * (`Accept-CH`): the `HtmlClientHints` the host's `HtmlNetwork` was made
   * with. The document says which of what its site asked for each request
   * carries, by its Permissions Policy. Default none: nothing is said.
   */
  clientHints?: HtmlClientHints;
  /**
   * A script's source by its URL: a `<script src>`'s, with its element, and
   * a module's an import names, with `type` where the import's attributes
   * name it a JSON or a text module (`with { type: 'json' }`). Default: asked
   * of `onResource` as `kind: 'script'`, with the `type`, the text or the
   * bytes it answers decoded — a JSON or a text module's as UTF-8, whatever
   * the response says, as HTML decodes one.
   */
  load?: (
    url: string,
    element: Element | null,
    cors?: ResourceCors,
    type?: ValueModule,
    /** Who asked, where that is a frame's document or one of no origin
     *  (`ResourceRequest.client`, `opaqueOrigin`). */
    asker?: ResourceAsker,
    /** The encoding of the document `element` is in, which a classic
     *  script its response names none for is decoded in: a frame's
     *  document's own, which may not be the page's. */
    encoding?: string,
  ) => Promise<LoadedScript | null>;
  /** The page asked to go somewhere: an address assigned to `location`,
   *  `location.replace`, or `window.open` with no opener (`'tab'`). `post` is
   *  the form it goes with, where a form's `target` named this window,
   *  `name` what a tab was asked for under, and `source` the document that
   *  sent it, whose origin the request is reckoned from (`Sec-Fetch-Site`).
   *  Default: nowhere. */
  navigate?: (
    url: string,
    how: 'here' | 'replace' | 'tab',
    post?: FramePost | null,
    name?: string,
    source?: HtmlNavigationSource,
  ) => void;
  /**
   * A document a page's `<script type="speculationrules">` asks to have
   * prefetched (Speculation Rules), handed to the host's network, which asks
   * for it with `Sec-Purpose: prefetch` and keeps it: the number it answers
   * goes with every navigation the document starts after
   * (`HtmlNavigationSource.prefetched`), so that one to the URL is answered
   * from it. `HtmlNetwork.prefetch` is one. Default: none — a page still
   * finds `HTMLScriptElement.supports('speculationrules')` true, and its
   * rules prefetch nothing, as nothing here fetches by itself.
   */
  prefetch?: (request: HtmlPrefetchRequest) => number | null | void;
  /**
   * What a page's windows reach: `window.open`, `opener`, and a link or a form
   * whose `target` is a name (`HtmlPopups`). Default: none, and `window.open`
   * answers null and hands its address to `navigate` as a tab — but from a
   * sandbox whose windows keep its flags, which open here or not at all.
   */
  popups?: HtmlPopups;
  /**
   * The window this document is shown in, where a page opened it: what the
   * host was handed by `popups.open`, on every `<Html>` it shows there.
   */
  popup?: HtmlPopup;
  /**
   * What the window goes by, where the host opened it under a name that
   * `navigate` was handed: `window.name`, and what a later target finds. A
   * name is kept across the documents of a `session`.
   */
  windowName?: string;
  /**
   * A page closed the window it is in, with `window.close()`, where that is
   * no window a page opened. HTML lets it where a script opened the window, or
   * its history has one entry (7.2.2.3, script-closable), which `alone` says
   * and the host knows the rest of. True where it closes, which `closed` then
   * reads. Default: nothing.
   */
  close?: (alone: boolean) => boolean | void;
  /** `location.reload()`, and the document that first sent the window here,
   *  which the document is asked for again as from
   *  (`HtmlNetwork.document`): null where none did. Default: nothing. */
  reload?: (source: HtmlNavigationSource | null) => void;
  /** `history.go`, `back` and `forward`, past the page's own
   *  `pushState` steps — or, with a `session`, to an entry of another
   *  document's, `delta` entries from the current one, which the host
   *  shows: `session.go(delta)` answers which. Default: nothing. */
  go?: (delta: number) => void;
  /**
   * The session history the document is shown in, across the documents
   * the host shows here (HTML 7.4.1): one `HtmlSessionHistory` for each
   * place the host shows pages — a tab — handed to every document shown
   * there. With it, each document the host shows is the next of the
   * history — a push, or what the page asked for: a replace, a reload, a
   * step back or forward — and a page's `history.length`,
   * `navigation.entries()`, `back()`, `forward()` and `traverseTo()`
   * reach the documents' entries before and after it; it hears how it was
   * shown (`navigation.activation`), and the document it replaces hears
   * where it goes (`pageswap`). The host draws its address bar and its
   * Back and Forward from it as it changes (`session.onChange`), and shows
   * it the documents it runs no scripts in (`session.show`). Default:
   * none, and each document's history is its own.
   */
  session?: HtmlSessionHistory;
  /**
   * A page being left — a link, a form, `location`, `history`, or the
   * handle's `beforeUnload` — asked to be confirmed first: its
   * `beforeunload` was canceled or given a `returnValue`, after the user
   * pressed or typed in it (HTML 7.4.2.4, "prompt to unload"). Answers
   * whether to leave it. Default: it is left, as a browser with no one to
   * ask leaves it.
   */
  promptToUnload?: () => boolean;
  /** `document.title` was set. Default: nothing. */
  title?: (title: string | null) => void;
  /** What the page writes to its console, and what the engine says went
   *  wrong — an uncaught error, a script that failed to load. Default:
   *  nowhere. */
  log?: (level: string, text: string) => void;
  /** How long a script's own code may run in a task — a script, a
   *  listener, a timer — in milliseconds, the time `<Html>` takes over a
   *  style or a layout it asks for not counted: what it asks after that
   *  throws a `TimeoutError`, and the task is stopped outright at five
   *  times it, whatever it asks. Default 2000. */
  timeout?: number;
  /** A script ran past `timeout` and was stopped. Default: nothing. */
  onTimeout?: () => void;
  /** `navigator.userAgent`. Default `HTML_USER_AGENT`, which
   *  `HtmlNetwork` sends. `navigator.platform` is the one it names, as a
   *  browser's two agree: `MacIntel` for a Mac's, `Win32` for Windows',
   *  and `Linux x86_64` where it names neither. */
  userAgent?: string;
  /** `navigator.globalPrivacyControl` (Global Privacy Control): whether
   *  the user asks sites not to sell or share what they learn of them.
   *  Default false. A network that sends the page's requests says so with
   *  `Sec-GPC` where it is told the same (`HtmlNetwork`'s
   *  `globalPrivacyControl`). */
  globalPrivacyControl?: boolean;
  /**
   * What a page's `navigator.registerProtocolHandler()` is told to, and where
   * a link or a navigation to a scheme a site handles goes
   * (`HtmlProtocolHandlers`). Default: none, and a registration is checked
   * and does nothing.
   */
  protocolHandlers?: HtmlProtocolHandlers;
  /** `navigator.language`. Default the runtime's locale. */
  language?: string;
  /** What a media element's `canPlayType` answers for a MIME type: whether
   *  what plays a `<video>` — `onResource`'s `kind: 'video'` — can play
   *  it. Default none, `''` for every type, as the page has no player
   *  until its host gives it one. `canPlayMedia` answers for the
   *  platform's player, where `useSupports('mediaPlayback')` says there is
   *  one. */
  canPlayType?: (type: string) => '' | 'maybe' | 'probably';
  /**
   * Whether a frame's document is loaded, drawn over its box and run in a
   * realm of its own, linked to the page's — `parent`, `contentWindow`,
   * `postMessage`. Default true. Off, a frame is a box `renderEmbedded`
   * fills, as it is with scripts off.
   */
  frames?: boolean;
  /** Whether the page may start dedicated workers, each a thread of its
   *  own. Default true. */
  workers?: boolean;
  /**
   * `'concrete'` says this process may give a page the cross-origin isolated
   * capability: `crossOriginIsolated` true, and a `SharedArrayBuffer` or a
   * shared `WebAssembly.Memory` that crosses to a worker or a frame, for a
   * page whose response asks for it (`Cross-Origin-Opener-Policy:
   * same-origin` with a `Cross-Origin-Embedder-Policy`, over a secure
   * context). Default: none, and such a page has the `SharedArrayBuffer`
   * constructor and `crossOriginIsolated` false.
   *
   * Two threads that share memory are a clock fine enough to read what is in
   * the process's memory by (Spectre), so this is a statement about the
   * process and not about the page: that it holds nothing — no cookie, no
   * key, no other site's document, none of the application's own secrets —
   * of anyone who has not agreed to be read. An application that shows a
   * page in its own process should not say it, and nor does the example
   * browser (docs/prd-cross-origin-isolation.md). On Bun it does nothing.
   */
  crossOriginIsolation?: 'concrete';
  /**
   * How much memory the page's process uses, in bytes, which a cross-origin
   * isolated page's `performance.measureUserAgentSpecificMemory()` answers,
   * as one sum with nothing said of whose it is. Default: none, and
   * `performance` has no such method, as in a browser without it.
   */
  measureMemory?: () => number | Promise<number>;
  /**
   * Whether a page's scripts may draw what a `<canvas content="drawable">`
   * holds into it (HTML in canvas: `drawElementImage`, the canvas's `paint`
   * event). Default: true. A picture so drawn is the page's to read, and
   * holds nothing its scripts could not: no image of another origin, no
   * visited link's colour, none of the palette's. `false` leaves all of it
   * out, and a page finds none of it.
   */
  htmlInCanvas?: boolean;
  /**
   * `'allowed'` lets every document play with sound by itself, whatever its
   * Permissions Policy says and before the user has used it, as Chrome's
   * `--autoplay-policy=no-user-gesture-required` does. Default: a document
   * its policy denies `autoplay` waits for the user.
   */
  autoplay?: 'allowed';
  /**
   * What a page's `WebTransport` sessions are carried over: a session's
   * QUIC connection and HTTP/3 CONNECT, its datagrams and its streams'
   * bytes (`HtmlWebTransport`). Default: none, and every session fails,
   * as one a browser with no network opens. `useHtmlNetwork(url)` hands
   * one, over the optional peer `quico` where it is installed.
   */
  webTransport?: HtmlWebTransport;
  /**
   * What a page's `WebSocket`s are carried over: a connection's opening
   * handshake, its messages and how it closed (`HtmlWebSocket`). Default:
   * none, and every socket fails, as one a browser with no network opens.
   * `useHtmlNetwork(url)` hands one, over the runtime's own `WebSocket`
   * (Node 22 and later, and Bun). A socket is held to the document's
   * `connect-src`, and a secure page's `ws:` one is refused, before this
   * is asked.
   */
  webSocket?: HtmlWebSocket;
  /**
   * What a page's synchronous `XMLHttpRequest`s are made through, on a thread
   * that stays awake while the page's sleeps (`HtmlNetwork.syncNetwork`, which
   * `useHtmlNetwork(url)` hands). Default: none, and a page has only
   * asynchronous ones: `open` with `async` false throws, as it always did. A
   * web worker's are the page's `fetch`'s, and need none of this.
   */
  syncNetwork?: HtmlSyncNetwork | null;
  /**
   * The clipboard a page's `copy`, `cut`, `paste` and `navigator.clipboard`
   * reach (`HtmlClipboard`). Default: none, so a `copy` a page cancels puts
   * nothing anywhere, a `paste` is told empty, and `navigator.clipboard` is
   * not there; the user's own copy and paste, in a field and of a selection,
   * are core's and work either way. `useHtmlClipboard()` is the machine's.
   */
  clipboard?: HtmlClipboard;
  /**
   * What a page's `Notification`s reach (`HtmlNotifications`). Default: none,
   * so `Notification.permission` is `denied` and one a page makes fires
   * `error`. `useHtmlNotifications()` is the desktop's. A host that hands one
   * and no `permissions` has decided, and a page is `granted`.
   */
  notifications?: HtmlNotifications;
  /**
   * What keeps the screen on for a page that holds a screen wake lock
   * (`HtmlWakeLock`). Default: none, so `navigator.wakeLock.request()` is
   * refused, as where a platform has none. `useHtmlWakeLock()` is the
   * machine's, over core's `keepAwake()`. A request also needs the
   * `screen-wake-lock` permission, which `permissions` answers: a host that
   * hands one and no `permissions` has decided, and a page is `granted`.
   */
  wakeLock?: HtmlWakeLock;
  /**
   * What a page's small navigator interfaces ask of the machine
   * (`HtmlDevices`): a foldable screen's posture, the battery's status, the
   * keyboard's layout and a share target. Default: none, so a page is told
   * what a machine with none of them answers — a screen that does not fold,
   * a battery that cannot be told, an empty layout, and no share target.
   */
  devices?: HtmlDevices;
  /**
   * What shows a page's video in a window of its own when it asks for
   * Picture-in-Picture (`HtmlPictureInPicture`). Default: none, so
   * `document.pictureInPictureEnabled` is false and every request is
   * refused, as in a browser with no such window.
   */
  pictureInPicture?: HtmlPictureInPicture;
  /**
   * What a page has been allowed (`HtmlPermissions`): what
   * `navigator.permissions.query()` and `Notification.permission` answer,
   * and what guards a page's read of the clipboard. Default: nothing has,
   * and asking refuses.
   */
  permissions?: HtmlPermissions;
  /**
   * Whether the window the page is shown in is hidden, and when that changes
   * (`HtmlVisibility`): what `document.visibilityState` and `hidden` answer,
   * `visibilitychange` tells, and a view transition under way is skipped
   * for as it is hidden (HTML, "update the visibility state"). Default:
   * always shown.
   */
  visibility?: HtmlVisibility;
  /**
   * What a page's `RTCPeerConnection`s are carried over: an offer and an
   * answer made, a description applied, candidates, transports, data
   * channels and the media a receiver receives (`HtmlWebRTC`). Default:
   * none, and every operation that needs a stack rejects. The page's
   * `RTCPeerConnection` is not built yet, so nothing reads it until it is
   * (docs/prd-webrtc.md).
   */
  webRTC?: HtmlWebRTC;
  /**
   * The cameras, microphones and screens a page's `navigator.mediaDevices`
   * lists and opens (`HtmlMediaDevices`). Default: none, as on a machine
   * with no camera and no microphone. `fakeMediaDevices()` is a camera, a
   * microphone and a screen that draw a test pattern and play a tone.
   * Nothing in the page reads it until its `MediaStream` is built
   * (docs/prd-webrtc.md).
   */
  mediaDevices?: HtmlMediaDevices;
  /**
   * What a page's WebGL contexts draw through. Default none: a context keeps
   * the state a page sets and reads back, and draws nothing. `gpuWebGL()` is
   * one, x11-dri's GL with no window behind it. It hands a page's shaders to
   * the driver as they are written, with none of the validation a browser's
   * WebGL has: see `src/html/webgl.ts`.
   */
  webgl?: HtmlWebGL;
  /**
   * What a page's `navigator.gpu` runs on: an object shaped like WebGPU's
   * `GPU`, in the host's realm. Default none, and then a page has no
   * `navigator.gpu`, as Firefox on Linux has none. `dawnWebGPU()` is one,
   * Dawn's own `webgpu` package (an optional peer). A canvas's frames are
   * read back a frame late: see `src/html/webgpu.ts`.
   */
  webgpu?: HtmlWebGPU;
  /**
   * What a page's `navigator.ml` (WebNN) runs its graphs on. Default none, and
   * then a page has no `navigator.ml`, as in Firefox and Safari, and runs its
   * models in WebAssembly. An engine is handed graphs that are checked twice
   * and tensors as bytes, and is counted against its `maxMemory`: see
   * `src/html/webnn.ts`.
   */
  webnn?: HtmlWebNN;
  /**
   * Scripts the host runs in each document's realm as it is made, before
   * any of the document's own, at its global scope, in order — as a
   * browser's `Page.addScriptToEvaluateOnNewDocument` runs them: what a
   * test harness or an automation client installs before the page can see
   * anything. A top-level document's, and not its frames'. Read as each
   * document starts, so a change reaches the next one. Default none.
   */
  preludes?: readonly string[];
  /**
   * What keeps a page's service workers (`navigator.serviceWorker`, Service
   * Workers 1), where the page is a secure context: an `HtmlServiceWorkers`,
   * the one the host's `HtmlNetwork` was made with, so that a worker hears the
   * navigations of its scope as well as what its pages ask for, or `true` for
   * one of this `<Html>`'s own, which goes with it. A worker runs in a thread
   * of its own, answers `fetch` events, reaches its clients and keeps what it
   * caches in `caches` (`HtmlStorage.caches`). Push is there with no push
   * service behind it, so a subscription is refused; a one-off sync is
   * told while the application runs, and a periodic one is refused. Default false: a page has no
   * `navigator.serviceWorker`, which is what a site checks for.
   */
  serviceWorkers?: boolean | HtmlServiceWorkers;
  /**
   * What `document.cookie`, `navigator.cookieEnabled` and `cookieStore`
   * read and write: a `CookieJar`, the one a network sends its requests
   * through (`useHtmlNetwork(url).cookies`), so that a cookie a script sets
   * goes on the next request. Default: none, and a document has no cookies,
   * as with no network.
   */
  cookies?: HtmlDocumentCookies;
  /**
   * Where `localStorage`, `sessionStorage` and IndexedDB are kept
   * (`HtmlStorage`). Default: memory — an origin's items for as long as the
   * process, a database for as long as the document. `HtmlProfile`'s
   * `storage` keeps all three on disk, shared by every process that opens
   * the profile.
   */
  storage?: HtmlStorage;
  /** Where the page is shown, as its scripts measure it. Default: the
   *  scroll pane around `<Html>`, or `<Html>` itself where none is. */
  viewport?: () => ScriptViewport;
  /** `window.scrollTo`, in CSS pixels. Default: the scroll pane around
   *  `<Html>`. */
  scrollTo?: (x: number, y: number) => void;
  /** Whether a key the page hears is the host's own chord, which no
   *  listener of the page's may keep from it. Default: none is. */
  reserved?: (event: HtmlDomEvent) => boolean;
}

/** `<Html>`'s props as the element takes them: the public ones, and what
 *  `useScriptedHtml` adds that no application passes. */
/**
 * What a host's console got back for what it typed (`HtmlHandle.evaluate`):
 * the value it came to, or what it threw, written out in the page's realm
 * as its `console.log` writes a value — a string is quoted, an element is
 * its tag.
 */
export interface ConsoleResult {
  text: string;
  /** It threw, and `text` is the error. */
  threw: boolean;
  /** What it came to, where it did not throw: a description a console can
   *  draw an object as a tree from (`HtmlHandle.inspectValue`). */
  value?: ConsoleValue;
}

/**
 * A value of the page's as a console is handed it: its type —
 * `string`, `number`, `boolean`, `undefined`, `null`, `bigint`, `symbol`,
 * `function`, `object`, `array`, `node`, `error`, and for a property
 * `accessor` — and a line of text, written as `console.log` writes it. An
 * object, an array or a function also has the `id` the page's realm keeps
 * it by, which `inspectValue` reads a level of.
 */
export interface ConsoleValue {
  type: string;
  text: string;
  id?: number;
}

/**
 * What a remote debugging client asks a document's realm
 * (`HtmlHandle.evaluateScript`), in the Chrome DevTools Protocol's words:
 * `Runtime.evaluate`'s expression, `Runtime.callFunctionOn`'s function and
 * arguments, `Runtime.getProperties`' object, or `Runtime.releaseObject`'s —
 * all of them, with no `objectId`.
 */
export type RemoteAsk =
  | {
      kind: 'eval';
      expression: string;
      awaitPromise?: boolean;
      returnByValue?: boolean;
    }
  | {
      kind: 'call';
      functionDeclaration: string;
      objectId?: string;
      /** `CallArgument`s: `{ value }`, `{ unserializableValue }` or
       *  `{ objectId }`. */
      arguments?: unknown[];
      awaitPromise?: boolean;
      returnByValue?: boolean;
    }
  | { kind: 'properties'; objectId: string }
  | { kind: 'release'; objectId?: string };

/** One of an object's properties, as `inspectValue` hands them: a getter
 *  is not read, and is an `accessor`. */
export interface ConsoleProperty {
  name: string;
  value: ConsoleValue;
  enumerable: boolean;
}

export interface InternalHtmlProps extends HtmlProps {
  /** Mounted inside `<Html>`'s root, after the document: the frames the
   *  page lays out no box for (`FrameHolder`). */
  _frames?: ReactNode;
  /** What is on the clipboard, read for a `paste` where the host handed a
   *  clipboard: the paste is then the page's, and the widget's stopped. */
  _readClipboard?: () => Promise<HtmlClipboardData>;
  /** Whether anything listens for what a pointer's moves make, where that
   *  is known: a move nothing hears asks the document nothing. */
  _movesHeard?: () => boolean;
  /** The pane around the element scrolled (`HtmlViewProps`). */
  _onViewportScroll?: () => void;
  /** The element painted (`HtmlViewProps`). */
  _onPaint?: () => void;
  /** The colour scheme of the `<iframe>` a frame's document is drawn in. */
  _embedderScheme?: 'light' | 'dark' | 'any';
  /** The scheme a frame's document is told the reader prefers, its
   *  `<iframe>`'s (`RootLook.preferredScheme`). */
  _preferredScheme?: 'light' | 'dark';
  /** False where the viewport shows no classic scrollbars whatever its
   *  document says: an `<iframe scrolling="no">`'s. */
  _viewportBars?: false;
  /** The `<iframe>` a frame's document is drawn in (`Cascade.frameElement`). */
  _frameElement?: Element;
  /** The origin of the document the `<iframe>` is in, which a document's
   *  `<meta name=responsive-embedded-sizing>` names to give it its size
   *  (`HtmlViewProps.embedderOrigin`). */
  _embedderOrigin?: string;
  /** The document's origin, as what runs it says (`HtmlViewProps`). */
  _documentOrigin?: () => DocumentOrigin;
  /** The document owes CSS events (`HtmlViewProps.onCssEventsOwed`). */
  _onCssEventsOwed?: () => void;
  /** Whether the page hears CSS events (`HtmlViewProps.cssEventsHeard`). */
  _cssEventsHeard?: () => boolean;
  /** A snap container owes a `scrollsnapchange` no scroll tells
   *  (`HtmlViewProps.onSnapsOwed`). */
  _onSnapsOwed?: () => void;
  /** What an `<img>` came to (`HtmlViewProps`). */
  _onImage?: (element: Element, outcome: ImageOutcome) => void;
  /** A link of the response's `Link` header whose preload the realm fetches
   *  and keeps (`DomHost.preloadHeaderLink`). */
  _onHeaderLink?: (link: Element, document: Document) => void;
  /** What a player with no picture said, for the page that played it
   *  (`HtmlViewProps.onMediaEvent`). */
  _onMediaEvent?: MediaEventHandler;
  /** A press in a media element's bar (`HtmlViewProps.onMediaControl`). */
  _onMediaControl?: (element: Element, action: MediaAction) => boolean;
  /** A press on a number field's spin buttons (`FormsOptions.onStep`). */
  _onStep?: (element: Element, up: boolean) => boolean;
  /** Whether a video's bar offers picture-in-picture. */
  _mediaPictureInPicture?: boolean;
  /** Whether the document may be left, as its scripts answer: what the
   *  handle's `beforeUnload` asks. */
  _unloadCheck?: () => boolean;
  /** What a host's console typed, run in the document's realm: what the
   *  handle's `evaluate` asks. */
  _evaluate?: (code: string) => ConsoleResult | null;
  /** A level of a value it kept, and every value let go: the handle's
   *  `inspectValue` and `releaseValues`. */
  _inspectValue?: (id: number) => ConsoleProperty[] | null;
  _releaseValues?: () => void;
  /** And what a remote debugging client asks (`evaluateScript`). */
  _evaluateScript?: (ask: RemoteAsk) => Promise<string | null>;
  /** WebDriver's Generate Test Report, which the handle's
   *  `generateTestReport` asks. */
  _testReport?: (message: string) => boolean;
  /** The parse waits at a script that blocks it, which the engine runs
   *  (`HtmlViewProps.onParserBlocked`): given, the parse yields to the
   *  page's scripts. */
  _onParserBlocked?: (script: Element) => void;
  /** Host work that tells the page several things in a row, run under one
   *  watchdog (`HtmlViewProps.batched`). */
  _batched?: (fn: () => void) => void;
  /** Whether the document's policies let a request be answered by what a
   *  preload fetched (`HtmlViewProps.takesPreload`). */
  _takesPreload?: (request: ResourceRequest) => boolean;
  /** What constructs the page's custom elements as the parse meets their
   *  start tags (`HtmlViewProps.parserCustom`). */
  _parserCustom?: ParserCustom;
  /** The document's sandboxing flags (`./sandbox.ts`), which the host holds:
   *  what `<Html>` does itself that they take away — a form sent, a window a
   *  link opens, a download, `autofocus` — and that what it loads is asked for
   *  as of no origin. */
  _sandbox?: number;
  /** Whether a canvas's content is laid out for a script to draw (HTML in
   *  canvas). Off until a script has all of it to draw with. */
  _canvasContent?: boolean;
  /** No engine has the document's links, scripts off: where they would open
   *  a window or save a file, `<Html>` holds them to `_sandbox` itself. */
  _linksAlone?: boolean;
  /** Whether an `<object>` or an `<embed>` shows its document as it stands,
   *  over its box (`HtmlViewProps.framed`). */
  _framed?: ScriptProps['framed'];
  /** The page's `paint()` images (`DomHost.paintImage`). */
  _paintImage?: ScriptProps['paintImage'];
}

/** What the element `<Html>` draws with is, for the defaults: a node of
 *  core's, read through the members every node has. */
interface PaneNode {
  parent: PaneNode | null;
  scale: number;
  scrollX?: number;
  scrollY?: number;
  isScroller?: () => boolean;
  scrollTo?: (to: { x?: number; y?: number }) => void;
  oweScrollReach?: (x: number) => void;
  oweScrollDown?: (y: number) => void;
  scrollOriginX?: () => number;
  scrollOriginY?: () => number;
  pageScrollX?: () => number | null;
  pageScrollY?: () => number | null;
  getClientRects(): { x: number; y: number; width: number; height: number }[];
}

/** The scroll pane around a node, and the window it is in. */
function surroundings(node: PaneNode | null): {
  pane: PaneNode | null;
  top: PaneNode | null;
} {
  let pane: PaneNode | null = null;
  let top: PaneNode | null = node;
  for (let at = node?.parent ?? null; at; at = at.parent) {
    if (!pane && at.isScroller?.()) pane = at;
    top = at;
  }
  return { pane, top };
}

/** The default viewport: the scroll pane around the element, in the zoom
 *  the element is drawn at — core's `scale` between the two. A pane's
 *  offsets are device pixels, as core keeps them, where its client rect is
 *  logical, so they are the element's device pixels too and `dpr` of them
 *  are a CSS pixel: divided by the zoom alone, a page at 2x read a
 *  `scrollY` twice the pane's, and every `getBoundingClientRect` on a
 *  scrolled page was off by the scroll. */
function viewportOf(node: PaneNode | null): ScriptViewport {
  const { pane, top } = surroundings(node);
  const dpr = node?.scale || 1;
  const zoom = dpr / ((pane ?? top)?.scale || dpr);
  const box = (pane ?? node)?.getClientRects()[0];
  return {
    width: (box?.width ?? 0) / zoom,
    height: (box?.height ?? 0) / zoom,
    // where it is about to be, where it is held at the viewport's origin
    scrollX: (node?.pageScrollX?.() ?? pane?.scrollX ?? 0) / dpr,
    scrollY: (node?.pageScrollY?.() ?? pane?.scrollY ?? 0) / dpr,
    originX: (node?.scrollOriginX?.() ?? 0) / dpr,
    originY: (node?.scrollOriginY?.() ?? 0) / dpr,
    fits: !pane,
    zoom,
    dpr,
    left: box?.x ?? 0,
    top: box?.y ?? 0,
  };
}

/** The runtime's locale, as a language tag. */
function runtimeLanguage(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
  } catch {
    return 'en-US';
  }
}

/** A script's source from what `onResource` answered, with what the host
 *  said of where it came from. */
async function loadedScript(
  result: unknown,
  fallback: string | undefined,
  utf8: boolean,
): Promise<LoadedScript | null> {
  const r = result as ScriptAnswer | null | undefined;
  if (!r || r.kind !== 'script') return null;
  const text = await scriptText(r, fallback, utf8);
  return text === null
    ? null
    : {
        text,
        url: r.url,
        headers: r.headers,
        redirects: r.redirects,
        bytes: r.bytes,
      };
}

type ScriptAnswer = {
  kind?: string;
  text?: string;
  bytes?: Uint8Array;
  charset?: string;
  url?: string;
  headers?: [string, string][];
  redirects?: string[];
};

/** A script's text from what `onResource` answered: bytes in what the
 *  response names, then in what its element or its document does (HTML's
 *  "fetch a classic script"), or as UTF-8, its byte order mark taken off
 *  and no other heard (HTML's "UTF-8 decode"). */
async function scriptText(
  r: ScriptAnswer,
  fallback: string | undefined,
  utf8: boolean,
): Promise<string | null> {
  if (typeof r.text === 'string') return r.text;
  if (!r.bytes) return null;
  if (utf8) return new TextDecoder().decode(r.bytes);
  const charset = r.charset ?? fallback;
  await readyFor(charset);
  return decodeInEncoding(r.bytes, charset);
}

/** A request no network answers: the default `fetch`. */
const NO_NETWORK = (request: FetchRequest): Promise<FetchResponse> =>
  Promise.reject(
    new Error(
      `${request.url} was not fetched: this <Html> has no scripts.fetch.`,
    ),
  );

const nothing = (): void => {};

/**
 * `<Html>`'s props with its document's scripts running: the engine's
 * seams, with the application's own callbacks still called beside them,
 * and the frames to mount after the document.
 */
export function useScriptedHtml(
  props: HtmlProps,
  handle: HtmlHandle & { ref: React.Ref<unknown> },
): InternalHtmlProps {
  const config: HtmlScripts =
    typeof props.scripts === 'object' && props.scripts ? props.scripts : {};
  // what the document's own response and the window it is in take from it
  const sandbox =
    sandboxOfPolicy(config.headers ?? props.headers ?? []) |
    ((config.popup as OpenedWindow | undefined)?.sandbox ?? 0);
  const latest = useRef({ props, config, sandbox });
  latest.current = { props, config, sandbox };
  const node = (): PaneNode | null =>
    (handle.ref as React.RefObject<PaneNode | null>).current;

  const frames = config.frames ?? true;
  // the realm's once it is up, and until then its address's: the host's prop,
  // and never what a window's `about:blank` resolves against
  const documentOrigin = useCallback((): DocumentOrigin => {
    const host = scripts.runner?.()?.host;
    if (host) return host.viewOriginOf();
    const { props: now, sandbox: flags } = latest.current;
    return flags & SB_ORIGIN ? 'null' : originAt(now.baseUrl);
  }, []);
  const fetches = useRef<DocumentFetches | null>(null);
  const seamsOf: DocumentFetchSeams = {
    document: () => handle.document,
    host: () => scripts.runner?.()?.host ?? null,
    origin: () => documentOrigin(),
    blobBytes: (url) => scripts.runner?.()?.blobBytes(url) ?? null,
  };
  if (fetches.current) fetches.current.seams = seamsOf;
  else fetches.current = new DocumentFetches(seamsOf);
  const documentFetches = fetches.current;
  const options: ScriptsOptions = {
    userAgent: config.userAgent ?? HTML_USER_AGENT,
    language: config.language ?? runtimeLanguage(),
    globalPrivacyControl: config.globalPrivacyControl === true,
    crossOriginIsolation: config.crossOriginIsolation,
    measureMemory: config.measureMemory,
    htmlInCanvas: config.htmlInCanvas !== false,
    autoplay: config.autoplay,
    get charset() {
      return latest.current.props.charset;
    },
    canPlayType: config.canPlayType,
    viewport: config.viewport ?? (() => viewportOf(node())),
    scrollTo:
      config.scrollTo ??
      ((x, y) => {
        const { zoom } = viewportOf(node());
        // held for the pass that finds how far across the document reaches,
        // where the pane does not know yet (`oweScrollReach`)
        node()?.oweScrollReach?.(x * zoom);
        surroundings(node()).pane?.scrollTo?.({ x: x * zoom, y: y * zoom });
        // and what the pane holds for its next pass down, where it has no
        // extent for it yet, which a layout before that pass places what is
        // anchored across the pane's scroll against (`oweScrollDown`)
        node()?.oweScrollDown?.(y * zoom);
      }),
    navigate: config.navigate ?? nothing,
    prefetch: config.prefetch,
    headers: config.headers ?? props.headers,
    redirects: config.redirects,
    prefetched: config.prefetched,
    navigationTiming: config.navigationTiming,
    sentBy: config.sentBy,
    bounceTracking: config.bounceTracking,
    clientHints: config.clientHints,
    popups: config.popups,
    popup: config.popup ?? null,
    close: config.close,
    windowName: config.windowName,
    reload: config.reload ?? nothing,
    go: config.go ?? nothing,
    promptToUnload: config.promptToUnload,
    session: config.session ?? null,
    log: config.log ?? nothing,
    title: config.title ?? nothing,
    fetch: config.fetch ?? NO_NETWORK,
    network: config.fetch !== undefined,
    load:
      config.load ??
      (async (
        url,
        element,
        cors,
        type,
        asker,
        encoding,
        by = documentFetches,
      ) => {
        // a `no-cors` script is held to the document's embedder policy, as
        // what `<Html>` asks for itself is (`HtmlDocument`'s `onResource`,
        // HTML 7.1.4): asked for past that, a page under `require-corp`
        // ran another origin's script that named no
        // `Cross-Origin-Resource-Policy`
        const noCorsEmbedder = (
          mode: unknown,
        ): { requireCorp?: true; credentialless?: true } => {
          const base = latest.current.props.baseUrl;
          const headers = config.headers ?? latest.current.props.headers;
          if (mode || !base || !headers) return {};
          const coep = resourcePolicyOf(headers, trustworthy(base));
          return coep === 'require-corp'
            ? { requireCorp: true }
            : coep === 'credentialless'
              ? { credentialless: true }
              : {};
        };
        const ask = latest.current.props.onResource;
        const owner = element ?? rootElement(handle.document);
        if (!ask || !owner) return null;
        // the encoding its element named as it was prepared, else its
        // document's (HTML 4.12.1.1, "prepare the script element", step 21):
        // a frame's own, where a frame's script is asked for here
        const charset =
          encoding || owner.attribs.charset || latest.current.props.charset;
        // a module, imported or not, is UTF-8, whatever the response names
        // (HTML's "fetch a single module script")
        const utf8 = !!type || !element || scriptTypeOf(element) === 'module';
        const request: ResourceRequest = {
          url,
          kind: 'script',
          element: owner,
          ...(cors ? { cors } : {}),
          ...(type ? { type } : {}),
          ...asker,
          ...noCorsEmbedder(cors),
        };
        return loadedScript(await by.load(request, ask), charset, utf8);
      }),
    onTimeout: config.onTimeout ?? nothing,
    reserved: config.reserved,
    timeout: config.timeout,
    workers: config.workers ?? true,
    serviceWorkers: config.serviceWorkers ?? false,
    webTransport: config.webTransport ?? NO_WEBTRANSPORT,
    webSocket: config.webSocket ?? NO_WEBSOCKET,
    protocolHandlers: config.protocolHandlers,
    syncNetwork: config.syncNetwork ?? null,
    clipboard: config.clipboard,
    notifications: config.notifications,
    wakeLock: config.wakeLock,
    devices: config.devices,
    pictureInPicture: config.pictureInPicture,
    permissions: config.permissions,
    visibility: config.visibility,
    webRTC: config.webRTC ?? NO_WEBRTC,
    mediaDevices: config.mediaDevices ?? NO_MEDIA_DEVICES,
    webgl: config.webgl,
    webgpu: config.webgpu,
    webnn: config.webnn,
    preludes: config.preludes,
    cookies: config.cookies,
    storage: config.storage,
    drawsFrames: frames,
    // a host that mounts its own views over embedded elements draws its
    // frames' documents itself, and says nothing of what they asked for
    get framesFollowed() {
      return frames && !latest.current.props.renderEmbedded;
    },
  };
  const url = props.baseUrl ?? 'about:blank';
  // the document a window opened with is the one `window.open` made, which
  // this `<Html>` draws and binds to as a frame's view does (`Popup`)
  const popup = config.popup as OpenedWindow | undefined;
  const opening =
    url === 'about:blank' && popup?.initialDocument
      ? {
          document: popup.initialDocument,
          base: popup.creatorBase ?? popup.creator,
        }
      : null;
  const headers = config.headers ?? props.headers ?? NO_HEADERS;
  const redirects = config.redirects ?? NO_HOPS;
  // a response the window's flags turn down is a network error, so nothing of
  // it is run or drawn (`refusedAt`)
  const refused = !opening && !!popup?.refuses(url, headers, redirects);
  const scripting = !(sandbox & SB_SCRIPTS) && !refused;
  // no runner brings such a document in, and it may take its window out of
  // its group all the same
  useEffect(() => {
    if (popup && !scripting && !opening) {
      popup.arrivedBare(url, headers, redirects);
    }
  }, [popup, url, scripting]);
  const scripts = useScripts(
    scripting,
    handle,
    url,
    options,
    opening ? { parent: popup!, frame: null } : null,
  );
  // a turn of the screen is told to the page as it is rendered, not at a
  // paint, since nothing it draws moves for it
  const turned = props.screenOrientation
    ? `${props.screenOrientation.type} ${props.screenOrientation.natural ?? ''}`
    : '';
  const screenTurned = scripts.screenTurned;
  const firstTurn = useRef(true);
  useEffect(() => {
    if (firstTurn.current) {
      firstTurn.current = false;
      return;
    }
    screenTurned?.();
  }, [turned, screenTurned]);

  // What a frame of the page is drawn with: the page's look, and its
  // resources. Asked as each is mounted (`embeddedMounts`).
  const frameContext = (): FrameContext | null => {
    const runner = scripts.runner?.();
    if (!runner || !frames) return null;
    const p = latest.current.props;
    return {
      parent: runner,
      seams: options,
      look: {
        onResource: p.onResource,
        fontSize: p.fontSize,
        fontFamily: p.fontFamily,
        monoFamily: p.monoFamily,
        defaultColorScheme: p.defaultColorScheme,
        animate: p.animate,
        reducedMotion: p.reducedMotion,
        selectionColor: p.selectionColor,
        scrollbars: p.scrollbars,
        onPickFiles: p.onPickFiles,
      },
    };
  };
  const contextNow = useRef(frameContext);
  contextNow.current = frameContext;
  const engine = scripts.runtime ?? null;
  const holderContext = engine ? frameContext() : null;
  const mounts = useMemo(
    () => engine?.embeddedMounts(() => contextNow.current()) ?? null,
    [engine],
  );
  const renderEmbedded = useCallback(
    (rect: EmbeddedRect) =>
      latest.current.props.renderEmbedded?.(rect) ?? mounts?.(rect) ?? null,
    [mounts],
  );

  // whether the document may be left, which its runner asks it
  const unloadCheck = useCallback(
    () => scripts.runner?.()?.beforeUnload() ?? true,
    [scripts.runner],
  );
  // and what a host's console typed, run there
  const evaluate = useCallback(
    (code: string) => scripts.runner?.()?.evaluate(code) ?? null,
    [scripts.runner],
  );
  const inspectValue = useCallback(
    (id: number) => scripts.runner?.()?.inspectValue(id) ?? null,
    [scripts.runner],
  );
  const evaluateScript = useCallback(
    (ask: RemoteAsk) =>
      scripts.runner?.()?.evaluateScript(ask) ?? Promise.resolve(null),
    [scripts],
  );
  const releaseValues = useCallback(
    () => scripts.runner?.()?.releaseValues(),
    [scripts.runner],
  );
  const testReport = useCallback(
    (message: string) => scripts.runner?.()?.testReport(message) ?? false,
    [scripts.runner],
  );

  // a target that is no frame may be a window of the page's group, or a new
  // one with this one its opener
  const follow = (
    href: string,
    target: string,
    rel: string | undefined,
    post: FramePost | null,
  ): boolean => {
    const { noopener, noreferrer } = linkOpener(target, rel);
    return !!scripts
      .runner?.()
      ?.followTarget(href, target, noopener, noreferrer, post);
  };

  // What only a new window could be, from a document with flags: nothing, or
  // one that keeps them, which is never the host's to open as a tab. Answers
  // whether that has been seen to.
  const heldByFlags = (
    href: string,
    target: string,
    rel: string | undefined,
    post: FramePost | null,
  ): boolean => {
    const { sandbox } = latest.current;
    if (sandbox & SB_POPUPS) return true;
    if (!(sandbox & SB_PROPAGATES)) return false;
    if (follow(href, target, rel, post)) return true;
    // no runner has this document: a sandbox with no `allow-scripts`
    const { noreferrer } = linkOpener(target, rel);
    scripts.openApart(
      {
        url: href,
        name: target.toLowerCase() === '_blank' ? '' : target,
        features: { popup: false, noreferrer },
        post,
      },
      sandbox,
    );
    return true;
  };

  // a link or a form whose target names one of the page's frames loads it
  // there; anything else is the application's, as it is with scripts off
  const onLink = useCallback(
    (href: string, ev: X11MouseEvent<DrawnNode>) => {
      const document = handle.document;
      const link = linkClicked(ev, (x, y) => handle.elementAt(x, y));
      const target = linkTarget(link, document);
      const to = navigableFor(document, target);
      if (typeof to !== 'string' && scripts.navigateFrame) {
        // under the link's referrer policy, or the document it is in
        scripts.navigateFrame(
          to,
          href,
          null,
          linkReferrerPolicy(link) ||
            scripts.runner?.()?.host.documentReferrerPolicy() ||
            documentReferrerPolicy(link, latest.current.props.headers),
        );
        return;
      }
      if (to === 'tab' && heldByFlags(href, target, link?.attribs.rel, null)) {
        return;
      }
      latest.current.props.onLink?.(href, ev);
    },
    [scripts.navigateFrame],
  );
  const onSubmit = useCallback(
    (submission: FormSubmission) => {
      if (latest.current.sandbox & SB_FORMS) return;
      const to = navigableFor(handle.document, submission.target);
      const post =
        submission.method === 'post'
          ? {
              body: submission.body ?? '',
              contentType: submission.contentType ?? '',
            }
          : null;
      if (typeof to !== 'string' && scripts.navigateFrame) {
        scripts.navigateFrame(to, submission.url, post);
        return;
      }
      const rel = submission.form.attribs.rel;
      if (
        to === 'tab' &&
        (heldByFlags(submission.url, submission.target, rel, post) ||
          follow(submission.url, submission.target, rel, post))
      ) {
        return;
      }
      // a window of no opener is referred by the form's document, as a tab a
      // link opens is (`_openTab`), but where the form said `noreferrer`
      const host = to === 'tab' ? scripts.runner?.()?.host : null;
      if (host) {
        const source = host.tabSource(undefined, submission.url);
        const { noreferrer } = linkOpener(submission.target, rel);
        submission = {
          ...submission,
          source: noreferrer ? { ...source, referrer: null } : source,
        };
      }
      latest.current.props.onSubmit?.(submission);
    },
    [scripts.navigateFrame],
  );

  const onResource = useCallback(
    async (request: ResourceRequest) => {
      // what a speculative parse found is asked for nowhere where the
      // document's response says nothing it links to is worth reading
      // ahead for (`expectsNoLinkedResources`)
      if (
        request.speculative &&
        expectsNoLinkedResources(
          latest.current.config.headers ?? latest.current.props.headers,
        )
      ) {
        return null;
      }
      // a script one found is the engine's to fetch again as the parse
      // meets it, which a host's cache answers: asked as the engine asks
      // (`ScriptRunner._scriptFrom`), by this document, and untimed, since
      // the engine's fetch is the one a page's timing tells of. Not where
      // the document is under a policy (`speculationRefused`), nor where a
      // service worker would answer it, which would hear of it twice.
      if (request.speculative && request.kind === 'script') {
        const host = scripts.runner?.()?.host;
        if (speculationRefused(host, request) || scripts.controlled?.())
          return null;
        const asked: ResourceRequest = /^https?:/i.test(host!.url)
          ? {
              ...request,
              client: host!.url,
              ...(host!.saysHints && {
                clientHints: (to: string) => host!.clientHintsFor(to),
              }),
            }
          : request;
        return (latest.current.props.onResource?.(asked) ??
          null) as Promise<ResourceResult | null> | null;
      }
      return documentFetches.resource(request, (timed) =>
        throughWorker(
          scripts,
          // a window's `about:blank` is of what made it
          /^about:/i.test(latest.current.props.baseUrl ?? '')
            ? { ...timed, clientOrigin: serializedOrigin(documentOrigin()) }
            : timed,
          latest.current.props.onResource,
        ),
      );
    },
    [
      documentFetches,
      scripts.runner,
      scripts.workerResource,
      scripts.controlled,
    ],
  );

  // the application's own callbacks, called beside the engine's
  const onDocument = useCallback(
    (document: Document) => {
      scripts.onDocument?.(document);
      latest.current.props.onDocument?.(document);
    },
    [scripts.onDocument],
  );
  const onScript = useCallback(
    (request: ScriptRequest) => {
      scripts.onScript?.(request);
      latest.current.props.onScript?.(request);
    },
    [scripts.onScript],
  );
  // told once the element has been laid out, as a browser lays a page out
  // before its scripts read it (`../parsed.ts`)
  const onParsed = useCallback(() => {
    scripts.onParsed?.();
    latest.current.props.onParsed?.();
  }, [scripts.onParsed]);
  const onLoaded = useCallback(() => {
    scripts.onLoaded?.();
    latest.current.props.onLoaded?.();
  }, [scripts.onLoaded]);
  const onDomEvent = useCallback(
    (event: HtmlDomEvent) => {
      const page = scripts.onDomEvent?.(event);
      const own = latest.current.props.onDomEvent?.(event);
      return page === false || own === false ? false : undefined;
    },
    [scripts.onDomEvent],
  );
  const movesHeard = useCallback(
    () =>
      !!latest.current.props.onDomEvent || (scripts.movesHeard?.() ?? false),
    [scripts.movesHeard],
  );
  const onElementScroll = useCallback(
    (element: Element) => {
      scripts.onElementScroll?.(element);
      latest.current.props.onElementScroll?.(element);
    },
    [scripts.onElementScroll],
  );
  const onImage = useCallback(
    (element: Element, outcome: ImageOutcome) => {
      scripts.imageSettled?.(element, outcome);
      if (outcome === 'none') return;
      void fireDomEvent(latest.current.props.onDomEvent, outcome, element);
    },
    [scripts.imageSettled],
  );
  const canvasImage = useCallback(
    (element: Element) =>
      scripts.canvasImage?.(element) ??
      latest.current.props.canvasImage?.(element) ??
      null,
    [scripts.canvasImage],
  );

  // The application's sheets and the ones the page adopted, as one array
  // for as long as they read the same. The element restyles the whole
  // document when its `stylesheet` is another array, and every refresh the
  // page's scripts make renders `<Html>` again: merged afresh at each, a
  // page that adopted a sheet was styled whole at every change it made.
  // Every GitHub page adopts one — the popover polyfill's, since the
  // facade has no popover of its own — and on an article whose contents
  // list marks the section scrolled to, each section crossed cost 400 ms.
  const own = props.stylesheet;
  const merged = scripts.stylesheet
    ? [
        ...(own === undefined ? [] : Array.isArray(own) ? own : [own]),
        ...scripts.stylesheet,
      ]
    : own;
  const kept = useRef(merged);
  if (!sameSheets(kept.current, merged)) kept.current = merged;
  const stylesheet = kept.current;

  return {
    ...props,
    // the response the document came in, as the engine has it: what its
    // referrer policy, its language and its speculation are read from too
    headers: config.headers ?? props.headers,
    earlyHints: config.earlyHints ?? props.earlyHints,
    ...(refused && { source: '' }),
    _sandbox: sandbox,
    _canvasContent: config.htmlInCanvas !== false,
    scripting: scripts.scripting,
    onResource,
    onDocument,
    onScript,
    onParsed,
    onLoaded,
    onDomEvent,
    onElementScroll,
    canvasImage,
    canvasOpaque: scripts.canvasOpaque,
    canvasLayer: scripts.canvasLayer,
    ...(opening && { document: opening.document, baseUrl: opening.base }),
    onLink,
    onSubmit,
    stylesheet,
    renderEmbedded:
      frames && scripts.scripting ? renderEmbedded : props.renderEmbedded,
    _onViewportScroll: scripts.scrolled,
    _onPaint: scripts.painted,
    _onCssEventsOwed: scripts.cssEventsOwed,
    _cssEventsHeard: scripts.cssEventsHeard,
    _documentOrigin: documentOrigin,
    _onSnapsOwed: scripts.snapsOwed,
    ...(scripts.imageSettled && { _onImage: onImage }),
    _onHeaderLink: scripts.headerLink,
    _onMediaEvent: scripts.mediaEvent,
    _onMediaControl: scripts.mediaControl,
    _onStep: scripts.stepField,
    _mediaPictureInPicture: !!config.pictureInPicture,
    _unloadCheck: unloadCheck,
    _evaluate: evaluate,
    _inspectValue: inspectValue,
    _releaseValues: releaseValues,
    _evaluateScript: evaluateScript,
    _testReport: testReport,
    _onParserBlocked: scripts._onParserBlocked,
    _batched: scripts._batched,
    _takesPreload: scripts._takesPreload,
    _parserCustom: scripts._parserCustom,
    _framed: scripts.framed,
    _paintImage: scripts.paintImage,
    _movesHeard: movesHeard,
    ...(config.clipboard && {
      _readClipboard: () => latest.current.config.clipboard!.read(),
    }),
    _frames:
      holderContext && engine
        ? h(engine.FrameHolder, { context: holderContext })
        : null,
  };
}

/** Whether two `stylesheet` props hold the same sheets in the same order. */
function sameSheets(
  a: string | string[] | undefined,
  b: string | string[] | undefined,
): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  return a.length === b.length && a.every((sheet, i) => sheet === b[i]);
}

/** A document's root element, which a module's request names. */
function rootElement(document: Document | null): Element | null {
  for (const child of document?.children ?? []) {
    if (child.type === 'tag') return child as Element;
  }
  return null;
}
