// A page's frames, drawn: the document the page's scripts loaded for each,
// drawn by an `<Html>` of its own over the frame's box (`renderEmbedded`)
// and run in a realm of its own, linked to the page's (`FrameLink`) — its
// `parent` the page's window, its window the page's `contentWindow`, and
// messages both ways. The react-x11 playground is a page and a frame that
// talk this way.
//
// The realm is the frame's and not the view's (`FrameSeat`): a frame the
// page lays out no box for — `display: none`, or set aside — still runs its
// document, in a holder that draws nothing (`FrameHolder`), and a view that
// goes and comes back finds it running, as a browser's frame does. Only a
// document loaded as HTML or XML, or written with a script in it
// (`DomHost._writtenLive`), has a realm (`DomShared.realms`): a frame's first
// `about:blank`, and what a script writes into it with no script, are the
// page realm's, which reaches into them as it makes them, and are drawn and
// no more.
//
// Part of the engine's chunk (`./runtime.ts`): nothing here is reached
// before a page's scripts run.
import { serializedOrigin } from '../url.js';
import type { DocumentOrigin } from '../url.js';
import { documentReferrerPolicy, linkReferrerPolicy } from '../referrer.js';
import type { ParserCustom } from '../dom.js';
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactElement } from 'react';
import type { ScrollableNode } from 'react-x11';

import { Html, useHtmlHandle } from '../index.js';
import type {
  Document,
  Element,
  EmbeddedRect,
  HtmlProps,
  ResourceRequest,
} from '../index.js';
import { hx } from '../hx.js';
import { throughWorker, useScripts } from './hook.js';
import type { DomHost, FramePost } from './host.js';
import { frameSeams } from './runner.js';
import type { ScriptRunner, ScriptsOptions } from './runner.js';
import {
  SB_FORMS,
  SB_NAVIGATION,
  SB_POPUPS,
  SB_PROPAGATES,
  SB_TOP_GESTURE,
} from './sandbox.js';
import { DocumentFetches } from './scripted.js';
import type { DocumentFetchSeams } from './scripted.js';
import { frameSessionOf, showBare } from './session.js';
import { linkClicked, linkOpener, linkTarget, navigableFor } from './target.js';

const h = React.createElement;

/** What a frame takes of the page's `<Html>`: how its documents look and
 *  move, and where their resources come from. */
export type FrameLook = Pick<
  HtmlProps,
  | 'onResource'
  | 'fontSize'
  | 'fontFamily'
  | 'monoFamily'
  | 'defaultColorScheme'
  | 'animate'
  | 'reducedMotion'
  | 'selectionColor'
  | 'scrollbars'
  | 'onPickFiles'
>;

/** What the page a frame is in gives it. */
export interface FrameContext {
  /** The runner of the document the frame is in. */
  parent: ScriptRunner;
  /** The page's script seams, which a frame's are made from. */
  seams: ScriptsOptions;
  /** The page's look, and its `onResource`, which a frame's document is
   *  drawn with. */
  look: FrameLook;
}

/** What a page mounts over its embedded elements: a frame's document over
 *  an `<iframe>`, an `<object>` or an `<embed>`, where its scripts run;
 *  nothing over a `<canvas>`, whose pixels `<Html>` draws in the document
 *  (`canvasImage`). The context is asked as each is mounted, since `<Html>`
 *  asks again as they move, with the props of the page's last render. */
export function embeddedMounts(
  context: () => FrameContext | null,
): (rect: EmbeddedRect) => ReactElement | null {
  return (rect) => {
    const known = rect.kind === 'canvas' ? null : context();
    if (!known) return null;
    return h(FramePage, {
      frame: rect.element,
      context: known,
      scheme: rect.colorScheme,
      preferred: rect.preferredScheme,
    });
  };
}

/** The frames the page lays out no box for, each run in a view that draws
 *  nothing, so its scripts run and its `load` comes. A frame a view of the
 *  page follows has none here, though that view has yet to take a document
 *  that has just come: mounted for the few milliseconds between, one was
 *  laid out for nothing wherever a frame of the window fell in them. */
export function FrameHolder({
  context,
}: {
  context: FrameContext;
}): ReactElement {
  const { parent } = context;
  const undrawn = () =>
    parent.host
      .frames()
      .filter(
        (f) =>
          f.realm &&
          !parent.frameDrawn(f.document) &&
          !parent.host.frameFollowed(f.frame),
      );
  const [frames, setFrames] = useState(undrawn);
  useEffect(() => {
    const update = () => setFrames(undrawn());
    update();
    const unFrames = parent.host.onFrames(update);
    const unViews = parent.onFrameViews(update);
    return () => {
      unFrames();
      unViews();
    };
    // the holder is its parent's for its life
  }, [parent]);
  return hx(
    'box',
    {
      style: {
        position: 'absolute',
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
      },
    },
    ...frames.map((f) =>
      h(FrameDocument, {
        key: keyOf(f.document),
        frame: f.frame,
        document: f.document,
        url: f.url,
        base: f.base,
        realm: true,
        context,
        undrawn: true,
      }),
    ),
  );
}

/** The values of an `<iframe>`'s `scrolling` that hide its scroll bars. */
const SCROLLS_NOT = /^(?:off|noscroll|no)$/i;

/** A number for each document, the same while it lives: a frame that goes
 *  on to another document is mounted again. */
const DOCUMENTS = new WeakMap<Document, number>();
let documents = 0;

function keyOf(document: Document): number {
  let key = DOCUMENTS.get(document);
  if (key === undefined) DOCUMENTS.set(document, (key = ++documents));
  return key;
}

/** The frame's document as the page's host has it now, following it as it
 *  goes on to another. */
function FramePage({
  frame,
  context,
  scheme,
  preferred,
}: {
  frame: Element;
  context: FrameContext;
  scheme: 'light' | 'dark';
  preferred: 'light' | 'dark';
}): ReactElement | null {
  const host = context.parent.host;
  const find = () => host.frames().find((f) => f.frame === frame) ?? null;
  const [shown, setShown] = useState(find);
  useEffect(() => {
    const update = () => setShown(find());
    update();
    return host.onFrames(update);
    // the frame and its host are the view's for its life
  }, [host, frame]);
  // a document of the page realm's the frame shows has its `load` wait for
  // this view to have all it asked for (`followFrame`)
  useEffect(() => host.followFrame(frame), [host, frame]);
  if (!shown) return null;
  return h(FrameDocument, {
    // a document a script wrote a script into comes to have a realm of its
    // own as its writing ends (`DomHost._writtenLive`), and is mounted again
    // with one
    key: `${keyOf(shown.document)}${shown.realm ? 'r' : ''}`,
    frame,
    document: shown.document,
    url: shown.url,
    base: shown.base,
    realm: shown.realm,
    context,
    scheme,
    preferred,
  });
}

/** The document a frame is in, as far as the host that loaded it knows it:
 *  its address and its referrer policy, where it is the host's own. */
function parentOf(
  frame: Element,
  host: DomHost,
): { url: string; policy: string } | null {
  let at: { parent: unknown } = frame;
  while (at.parent) at = at.parent as { parent: unknown };
  if (at !== (host.document as unknown)) return null;
  return { url: host.url, policy: host.documentReferrerPolicy() };
}

/** What each frame's document fetches with, for as long as it is one: a
 *  document has more views than one in its life (`DocumentFetches`). */
const FETCHES = new WeakMap<Document, DocumentFetches>();

/** Where each frame's document is scrolled to, in CSS pixels: its pane is
 *  its view's, which goes as the frame stops being drawn, and the next one
 *  starts there. */
const SCROLLED = new WeakMap<Document, { x: number; y: number }>();

/** What keeps a scroll of the pane for the pass that has the extent for it:
 *  the document's element (`HtmlViewNode`), in the pane's logical pixels.
 *  And where the pane is about to be while one is kept, in its device ones. */
interface HeldScroll {
  oweScrollReach(x: number): void;
  oweScrollDown(y: number): void;
  pageScrollX(): number | null;
  pageScrollY(): number | null;
  scrollOriginX(): number;
  scrollOriginY(): number;
}

/** The pane a frame's document scrolls in, read through the members every
 *  node of core's has. */
interface FramePane {
  scale: number;
  scrollX: number;
  scrollY: number;
  root: { scale: number; needsLayout?: boolean } | null;
  getClientRects(): { x: number; y: number; width: number; height: number }[];
}

function FrameDocument({
  frame,
  document,
  url,
  base,
  realm,
  context,
  scheme,
  preferred,
  undrawn = false,
}: {
  frame: Element;
  document: Document;
  url: string;
  /** What it resolves against, where that is not `url`: an `about:blank`
   *  document's creator's base. */
  base?: string;
  realm: boolean;
  context: FrameContext;
  /** The element's colour scheme, where it is drawn. */
  scheme?: 'light' | 'dark';
  /** The scheme its document is told the reader prefers, where it is
   *  drawn (`EmbeddedRect.preferredScheme`). */
  preferred?: 'light' | 'dark';
  undrawn?: boolean;
}): ReactElement {
  const handle = useHtmlHandle();
  const scroller = useRef<ScrollableNode | null>(null);
  /** The pane's size as its last layout at a scale left it. */
  const sized = useRef<{
    scale: number;
    width: number;
    height: number;
  } | null>(null);
  /** The document's element, once it is mounted. */
  const element = (): HeldScroll | null =>
    (handle.ref as unknown as { current: HeldScroll | null }).current;
  /** Whether the pane is still to say it is where the frame was before it
   *  was hidden. */
  const restoring = useRef(false);
  /** Scroll the pane, held for the pass that finds how far the document
   *  reaches, as a page's own is (`scripted`). */
  const scrollPane = (x: number, y: number): void => {
    const node = element();
    node?.oweScrollReach(x);
    scroller.current?.scrollTo({ x, y });
    node?.oweScrollDown(y);
  };
  /** Where the pane is scrolled to, in CSS pixels, a scroll held for it
   *  counted where it is about to have it, as the page's own is read. */
  const scrolledTo = (pane: FramePane): { x: number; y: number } => {
    const node = element();
    const drawn = pane.scale || 1;
    return {
      x: (node?.pageScrollX() ?? pane.scrollX) / drawn,
      y: (node?.pageScrollY() ?? pane.scrollY) / drawn,
    };
  };
  /** Keep where the document is scrolled to for the next view of it. */
  const keepScroll = (): void => {
    const pane = scroller.current as FramePane | null;
    if (pane) SCROLLED.set(document, scrolledTo(pane));
  };
  const host = context.parent.host;
  const outer = context.seams;
  // the frame's own history across the documents it shows, shared by every
  // view of this frame (`bindFrame` takes each document as the next of it)
  const session = frameSessionOf(frame);
  /** What the document's sandbox takes from it, which only the host knows. */
  const sandbox = host.shared.sandboxes.get(document) ?? 0;
  // a document of the page realm's has its own policies held to its styles,
  // before its view first styles it (`frameStylePolicies`): made once
  if (!realm) host.frameStylePolicies(document);
  // what it fetches is told to its own page, where it has one, and is the
  // document's whichever view of it asks: its realm is its container's to
  // say, since a view may ask before it is bound to it, or after it was
  const view = useRef({}).current;
  const own = () => context.parent.realmOf(document);
  // what its parser asks of its page, whichever view drew it as the parse
  // began: the parse outlives a view, and one that is gone has no runner
  const parserCustom = useMemo<ParserCustom>(() => {
    const asked = () => context.parent.realmOf(document)?.parserCustom;
    return {
      defined: (name, is) => asked()?.defined(name, is) ?? false,
      construct: (name, attribs, parent) =>
        asked()?.construct(name, attribs, parent) ?? null,
      inserted: (el) => asked()?.inserted(el),
      take: (nodes) => asked()?.take(nodes),
      fed: (script) => asked()?.fed(script),
    };
  }, [context.parent, document]);
  // its origin is its realm's to say, or the page's, which runs it: `base`
  // is what an `about:blank`'s URLs resolve against, which is its creator's
  // base and may be any site's
  const documentOrigin = (): DocumentOrigin =>
    (own()?.host ?? context.parent.host).viewOriginOf(document);
  const fetchSeams: DocumentFetchSeams = {
    document: () => document,
    host: () => {
      const host = own()?.host;
      if (host || realm) return host ?? null;
      // the page's realm runs it, and keeps its entries apart from its own
      const page = context.parent.host;
      return {
        resourceTimed: (clock, of) => page.resourceTimed(clock, of, document),
        rendersBlockedBy: () => false,
      };
    },
    origin: documentOrigin,
    blobBytes: (blob) =>
      own()?.blobBytes(blob) ?? context.parent.blobBytes(blob),
  };
  let fetches = FETCHES.get(document)!;
  if (fetches) fetches.seams = fetchSeams;
  else FETCHES.set(document, (fetches = new DocumentFetches(fetchSeams)));
  const seams: ScriptsOptions = {
    ...outer,
    // what its own response said of it — its policies, its sandbox — and
    // never the page's (`headers` is the response the page came in)
    // a frame of a page that is no secure context is none either, and its
    // response's `Cross-Origin-Embedder-Policy` says nothing (HTML 7.1.4,
    // "obtain an embedder policy"; WPT's no-secure-context-https-iframe)
    headers: host.secure
      ? host.responseHeadersOf(document)
      : host
          .responseHeadersOf(document)
          .filter(
            ([name]) =>
              !/^cross-origin-embedder-policy(-report-only)?$/i.test(name),
          ),
    // its own fetch, and never the page's, nor the page's prefetch, which
    // its navigation entry would tell of as the frame's
    navigationTiming: host.frameClockOf(document),
    prefetched: false,
    // the frame's own pane, which is drawn at the page's zoom, the frame's
    // own and any transform's around it: a CSS pixel of its document is a
    // logical one of the pane's, `scale` device pixels, where a point of the
    // window is in the window's own (`viewportOf`). `devicePixelRatio` is
    // the frame's `zoom` alone, by the page's
    viewport: () => {
      const { dpr } = outer.viewport();
      const pane = scroller.current as FramePane | null;
      const box = pane?.getClientRects()[0];
      if (!pane || !box) {
        return {
          width: 0,
          height: 0,
          scrollX: 0,
          scrollY: 0,
          zoom: 1,
          dpr: dpr * host.frameZoom(frame),
          left: 0,
          top: 0,
        };
      }
      const drawn = pane.scale || dpr;
      // a new scale is the pane's a layout before its size is
      const was = sized.current;
      if (!was || was.scale === drawn || !pane.root?.needsLayout) {
        sized.current = { scale: drawn, width: box.width, height: box.height };
      }
      const zoom = drawn / (pane.root?.scale || drawn);
      const at = scrolledTo(pane);
      return {
        width: sized.current!.width,
        height: sized.current!.height,
        scrollX: at.x,
        scrollY: at.y,
        // an `rtl` page's scroll is counted from its right, a `vertical-rl`
        // one's too (WPT's vertical-rl-viewport-size-change-000)
        originX: (element()?.scrollOriginX() ?? 0) / drawn,
        originY: (element()?.scrollOriginY() ?? 0) / drawn,
        zoom,
        dpr: dpr * host.frameZoom(frame),
        left: box.x * zoom,
        top: box.y * zoom,
      };
    },
    scrollTo: (x, y) => {
      restoring.current = false;
      scrollPane(x, y);
    },
    // where its `location` goes, its history, its log: the frame's
    // (`frameSeams`)
    ...frameSeams(
      host,
      frame,
      url,
      outer,
      session,
      () => scripts.runner?.() ?? null,
    ),
    // its scripts as the rest of what it asks for: entries of its own
    // page's, and its own preloads'
    load: (loaded, element, cors, type, asker, encoding, by = fetches) =>
      outer.load(loaded, element, cors, type, asker, encoding, by),
    undrawn,
  };
  // whether the viewport shows scroll bars, as its document's root and the
  // `overflow` that went to the viewport say once it is laid out
  const [bars, setBars] = useState(true);
  const viewportOverflow = (overflow: { x: string; y: string }): void => {
    const root = document.children.find((n): n is Element => n.type === 'tag');
    const width = root && handle.computedStyle(root, null)?.['scrollbar-width'];
    setBars(
      width !== 'none' && !(overflow.x === 'hidden' && overflow.y === 'hidden'),
    );
  };
  const scripts = useScripts(realm, handle, url, seams, {
    parent: context.parent,
    frame,
  });
  // a document of the page realm's is drawn here, and told here of what
  // the page's scripts change in it. In the commit that mounts the view:
  // the view can say its document is loaded before a passive effect runs,
  // and the frame's `load` it lets go reads the document through this
  const viewportNow = useRef(seams.viewport);
  viewportNow.current = seams.viewport;
  useLayoutEffect(() => {
    if (realm) return undefined;
    const { drawn, drawnViewports } = host.shared;
    drawn.set(document, handle);
    // what stood in for this view until it mounted goes (`_viewless`)
    host.dropViewless(document, handle);
    // the frame's viewport, as this render's seams have it
    drawnViewports.set(document, () => viewportNow.current());
    host.framesRun.add(document);
    // an autofocus candidate in it waits for this view to take the focus
    host.frameDrawn(document);
    return () => {
      if (drawn.get(document) === handle) {
        drawn.delete(document);
        drawnViewports.delete(document);
        host.framesRun.delete(document);
      }
    };
  }, [realm, host, document, handle]);
  // a frame shown again, its `display: none` taken off, is where it was
  // scrolled to before. Kept as the view goes, and not only as the pane says
  // it scrolled: what a pass moves the pane by it says a turn later, and
  // never once it is gone. Hidden in that turn, a frame came back at its
  // left edge
  useLayoutEffect(() => {
    if (undrawn) return undefined;
    const at = SCROLLED.get(document);
    if (at && (at.x || at.y)) {
      restoring.current = true;
      scrollPane(at.x, at.y);
    }
    return () => {
      if (!restoring.current) keepScroll();
      restoring.current = false;
    };
  }, [document, undrawn, handle]);
  // a navigated `about:blank` or `srcdoc` has no realm of its own, so
  // nothing calls `arriveAt` for it: the frame's session takes it as the
  // host puts it in, and else here, once a document (`showBare`)
  useEffect(() => {
    // nor one that has come to have a realm since this view was rendered,
    // a document a script wrote a script into (`DomHost._writtenRealm`): its
    // realm arrived in the frame's session as it was made, and taken for a
    // bare document it was swapped out of that session, its parse still
    // waiting for a script, and nothing it wrote ever ran
    if (realm || host.documentHasRealm(document)) return;
    // its policy is the page realm's to read, which loaded it
    showBare(frame, document, url, () =>
      host.referrerPolicyOfDocument(document),
    );
  }, [realm, frame, document, url]);
  // a frame in this frame is a frame of this frame's realm, and in a document
  // with no realm of its own one of the page's, which loads it
  // (`DomHost._holdsFrames`)
  const inner = (): FrameContext | null => {
    const runner = scripts.runner?.();
    if (runner) return { ...context, parent: runner, seams };
    return realm ? null : { ...context, seams };
  };
  const holder = scripts.runner?.() ? inner() : null;
  // What the frame's document asks for is asked as its own, under its
  // referrer policy where its element names none. An `about:blank` or a
  // `srcdoc` document has its parent's policy and is referred from its
  // parent's address (Referrer Policy 8.3, step 3; HTML's policy container),
  // which `HtmlNetwork` makes the `Referer` of: as itself it would send none
  // whatever the parent's policy said, or an origin it does not have.
  const asked = (request: ResourceRequest): ResourceRequest => {
    // a `srcdoc` document is shown at its parent's address, its base
    // (`DomHost.frames`), so it is told by its element
    const local =
      /^about:(blank|srcdoc)\b/i.test(url) ||
      (frame.name === 'iframe' && frame.attribs.srcdoc !== undefined);
    const parent = local ? parentOf(frame, host) : null;
    const policy =
      request.referrerPolicy ||
      (realm
        ? scripts.runner?.()?.host.documentReferrerPolicy()
        : host.referrerPolicyOfDocument(document)) ||
      (parent?.policy ?? '');
    return {
      ...request,
      client: parent?.url ?? url,
      ...(local && { clientOrigin: serializedOrigin(documentOrigin()) }),
      ...(policy ? { referrerPolicy: policy } : {}),
    };
  };
  // Where a link or a form in the frame sends what it asks for: the frame,
  // a frame its target names in the frame's document or in one around it, a
  // new tab, the page — `_top` — or, for `_parent`, the frame this one's
  // document is in, which is the page where that is.
  const send = (
    target: string,
    to: string,
    post: FramePost | null,
    rel: string | undefined,
    /** The link's referrer policy, or its document's. */
    referrerPolicy = '',
  ) => {
    const keyword = target.toLowerCase();
    const own = scripts.runner?.()?.host ?? host;
    const around = keyword === '_parent' ? host.frameAround(frame) : null;
    if (around) {
      if (!(sandbox & SB_NAVIGATION)) {
        around.host.navigateFrameFrom(
          around.frame,
          to,
          post,
          referrerPolicy,
          own.frameSourceOf(document),
        );
      }
      return;
    }
    if (keyword === '_top' || keyword === '_parent') {
      // a link followed is a gesture
      if (!(sandbox & SB_TOP_GESTURE)) outer.navigate(to, 'here');
      return;
    }
    const where = navigableFor(document, target);
    if (where === 'tab') {
      if (
        own.navigateNamedAbove(
          document,
          target,
          to,
          post,
          referrerPolicy,
          sandbox,
        )
      ) {
        return;
      }
      if (sandbox & SB_POPUPS) return;
      const { noopener, noreferrer } = linkOpener(target, rel);
      const runner = scripts.runner?.();
      if (runner?.followTarget(to, target, noopener, noreferrer, post)) return;
      // a tab carries no flags, and a document with none of its own to run
      // has its window opened by the page's runner
      if (sandbox & SB_PROPAGATES) {
        context.parent.openFor(url, sandbox, {
          url: to,
          name: target.toLowerCase() === '_blank' ? '' : target,
          features: { popup: false, noreferrer },
          post,
        });
      } else outer.navigate(to, 'tab');
    } else if (where === 'here') {
      // a link or a form of the document's own goes on as `navigate` does,
      // and is referred from the frame's document
      if (realm) scripts.runner?.()?.abortLoad();
      host.navigateFrame(
        frame,
        to,
        post,
        referrerPolicy,
        '',
        own === host ? document : own.frameSourceOf(document),
      );
    } else if (scripts.navigateFrame) {
      scripts.navigateFrame(where, to, post, referrerPolicy);
    } else if (!realm) host.navigateFrameFrom(where, to, post, referrerPolicy);
  };
  const { look } = context;
  return hx(
    'box',
    {
      ref: scroller,
      style: { flexGrow: 1, overflow: 'scroll' },
      // `scrolling="no"` shows no scroll bars, whatever the document's
      // `overflow` (HTML 15.4.4, the iframe element's rendering), and nor
      // does a viewport its root gives `scrollbar-width: none` or that is
      // `hidden` on both axes
      // — and classic ones are the document's to draw, beside what it lays
      // out (`<Html scrollbars>`)
      ...((SCROLLS_NOT.test(frame.attribs.scrolling ?? '') ||
        !bars ||
        look.scrollbars === 'classic') && {
        scrollbar: false,
      }),
      // a document of the page realm's has its pane's `scroll` told there,
      // among the page's scroll steps' targets
      onScroll: () => {
        if (!undrawn) {
          restoring.current = false;
          keepScroll();
        }
        if (realm) scripts.scrolled?.();
        else context.parent.frameScrolled(document);
      },
    },
    h(Html, {
      source: '',
      document,
      partial: false,
      baseUrl: base ?? url,
      // the response it came in, which `<Html>` reads what it says of the
      // document from whether or not its scripts run: its `Link` header's
      // preloads, its language, its referrer policy
      headers: seams.headers,
      // its own encoding, which a link's query and a form's are written in
      // (URL's "encoding-parse"), where the page's view has the page's
      charset: host.encodingOfDocument(document),
      ref: handle.ref,
      ...look,
      // what the frame's document asks for is the frame's: its `Referer`,
      // and for a sandbox no cookie that is the site's alone, where the
      // page's own had the page's
      // and it is timed on the frame's own timeline
      onResource: (request: ResourceRequest) =>
        fetches.resource(
          request,
          (timed) =>
            throughWorker(
              scripts,
              asked(timed),
              look.onResource,
              // a local document of no realm of its own has the policies of the
              // one it is in (CSP 3, 4.2.1)
              !realm && /^(about:|blob:|data:)/i.test(url)
                ? context.parent.host
                : null,
              // but for what a document made to show an image or a media
              // file shows, which was let through as the document (HTML
              // 7.5.5; WPT's image-document-ignores-csp-for-loading-main-image)
              realm || request.url.split('#')[0] === url.split('#')[0]
                ? null
                : host.frameStylePolicies(document),
            ),
          view,
        ),
      onLink: (href, ev) => {
        const link = linkClicked(ev, (x, y) => handle.elementAt(x, y));
        send(
          linkTarget(link, document),
          href,
          null,
          link?.attribs.rel,
          linkReferrerPolicy(link) || documentReferrerPolicy(document),
        );
      },
      onSubmit: (submission) => {
        const { url: to, method, body, contentType, target } = submission;
        if (sandbox & SB_FORMS) return;
        if (!/^(?:https?|file|data):/i.test(to)) return;
        send(
          target,
          to,
          method === 'post'
            ? { body: body ?? '', contentType: contentType ?? '' }
            : null,
          submission.form.attribs.rel,
        );
      },
      scripting: scripts.scripting,
      onScript: scripts.onScript,
      onParsed: scripts.onParsed,
      // a document of the page realm's has the frame hear `load` once all
      // it asked for is in (`followFrame`)
      onLoaded: realm ? scripts.onLoaded : () => host.frameViewLoaded(document),
      // a document of the page realm's has its events heard there
      onDomEvent: realm
        ? scripts.onDomEvent
        : (event) => {
            const go = context.parent.dispatch(event);
            // an image another realm of the page moved here is its to hear of
            if (event.type === 'load' || event.type === 'error') {
              host.imageCameElsewhere(event.target, event.type);
            }
            return go ? undefined : false;
          },
      onDocument: scripts.onDocument,
      // and its scroll containers' `scroll` and `scrollend` there too
      onViewportOverflow: viewportOverflow,
      onElementScroll: realm
        ? scripts.onElementScroll
        : (element) => context.parent.elementScrolled(element),
      stylesheet: scripts.stylesheet,
      renderEmbedded: embeddedMounts(inner),
      canvasImage: scripts.canvasImage,
      ...({
        _framed: scripts.framed,
        _paintImage: scripts.paintImage,
      } as object),
      style: { flexGrow: 1 },
      // the frame's own viewport moved — its box laid out again by the
      // page — which its realm hears as its window's `resize` and its media
      // query lists' `change`; and its own CSS animations' and transitions'
      // events, which its realm hears at its rendering update, the page's
      // where it has none of its own (`InternalHtmlProps`)
      ...({
        // its parse waits at each script that blocks it, and constructs the
        // custom elements its page defined, as a page's does
        _onParserBlocked: scripts._onParserBlocked,
        _parserCustom: realm ? parserCustom : scripts._parserCustom,
        _sandbox: sandbox,
        _canvasContent: !!realm && scripts.canvasContent,
        _embedderScheme: host.isFirstBlank(document) ? 'any' : scheme,
        _preferredScheme: preferred,
        ...(SCROLLS_NOT.test(frame.attribs.scrolling ?? '') && {
          _viewportBars: false,
        }),
        _frameElement: frame,
        // what its `<meta name=responsive-embedded-sizing>` has to allow to
        // give the frame its size: the origin of the document around it
        _embedderOrigin: context.parent.host.origin,
        _documentOrigin: documentOrigin,
        // and what the page's observers measure through the frame may
        // have moved with its paint, which the page's runner is told of
        // too: one with no realm has no runner of its own
        _onPaint: () => {
          scripts.painted?.();
          context.parent.painted();
        },
        _onCssEventsOwed: realm
          ? scripts.cssEventsOwed
          : () => context.parent.cssEventsOwed(document),
        // a frame's page may listen from either realm: its animations that
        // draw nothing run their frames all the same
        _cssEventsHeard: () => true,
        _onImage: scripts.imageSettled,
        _onHeaderLink: scripts.headerLink,
        _onMediaEvent: scripts.mediaEvent,
        _onMediaControl: scripts.mediaControl,
        _onStep: realm
          ? scripts.stepField
          : (el: Element, up: boolean) => context.parent.stepField(el, up),
        ...(context.seams.clipboard && {
          _readClipboard: () => context.seams.clipboard!.read(),
        }),
      } as object),
    }),
    holder ? h(FrameHolder, { context: holder }) : null,
  );
}
