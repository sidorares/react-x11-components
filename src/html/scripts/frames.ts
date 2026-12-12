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
import { documentReferrerPolicy, linkReferrerPolicy } from '../referrer.js';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { ScrollableNode } from 'react-x11';

import { Html, useHtmlHandle } from '../index.js';
import type {
  Document,
  Element,
  EmbeddedRect,
  HtmlProps,
  ResourceRequest,
  ResourceResult,
} from '../index.js';
import { hx } from '../hx.js';
import { throughWorker, useScripts } from './hook.js';
import type { DomHost, FramePost } from './host.js';
import type { ScriptRunner, ScriptsOptions } from './runner.js';
import {
  SB_FORMS,
  SB_POPUPS,
  SB_PROPAGATES,
  SB_TOP_GESTURE,
} from './sandbox.js';
import { HtmlSessionHistory } from './session.js';
import { linkOpener, linkTarget, navigableFor } from './target.js';

const h = React.createElement;

/** Each frame's session history across the documents it shows, kept on
 *  the frame so every view of it — drawn or held — shares one history. */
const FRAME_SESSIONS = new WeakMap<Element, HtmlSessionHistory>();

function sessionOf(frame: Element): HtmlSessionHistory {
  let session = FRAME_SESSIONS.get(frame);
  if (!session) {
    session = new HtmlSessionHistory();
    FRAME_SESSIONS.set(frame, session);
  }
  return session;
}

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
 *  nothing, so its scripts run and its `load` comes. */
export function FrameHolder({
  context,
}: {
  context: FrameContext;
}): ReactElement {
  const { parent } = context;
  const undrawn = () =>
    parent.host
      .frames()
      .filter((f) => f.realm && !parent.frameDrawn(f.document));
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
  const host = context.parent.host;
  const outer = context.seams;
  // the frame's own history across the documents it shows, shared by every
  // view of this frame (`bindFrame` takes each document as the next of it)
  const session = sessionOf(frame);
  /** What the document's sandbox takes from it, which only the host knows. */
  const sandbox = host.shared.sandboxes.get(document) ?? 0;
  // a document of the page realm's has its own policies held to its styles,
  // before its view first styles it (`frameStylePolicies`): made once
  if (!realm) host.frameStylePolicies(document);
  const seams: ScriptsOptions = {
    ...outer,
    // what its own response said of it — its policies, its sandbox — and
    // never the page's (`headers` is the response the page came in)
    headers: host.responseHeadersOf(document),
    // nor the page's fetch, nor its prefetch, which its navigation entry
    // would tell of as the frame's
    navigationTiming: undefined,
    prefetched: false,
    // the frame's own pane: its size and its scroll, in the page's zoom —
    // its offsets device pixels, `dpr` of them a CSS pixel, as the page's
    // are (`viewportOf`)
    viewport: () => {
      const pane = scroller.current;
      const box = pane?.getClientRects()[0];
      const { zoom, dpr } = outer.viewport();
      return {
        width: (box?.width ?? 0) / zoom,
        height: (box?.height ?? 0) / zoom,
        scrollX: (pane?.scrollX ?? 0) / dpr,
        scrollY: (pane?.scrollY ?? 0) / dpr,
        zoom,
        dpr,
        left: box?.x ?? 0,
        top: box?.y ?? 0,
      };
    },
    scrollTo: (x, y) => {
      const { zoom } = outer.viewport();
      scroller.current?.scrollTo({ x: x * zoom, y: y * zoom });
    },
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
      if (!post && to.includes('#') && scripts.runner?.()?.host.url === to) {
        return;
      }
      // the document it leaves loads no further, and tells no `load` (HTML
      // 7.4.2.2, "navigate"); it is referred from the frame's document, as
      // it stands, under its policy
      scripts.runner?.()?.abortLoad();
      const own = scripts.runner?.()?.host;
      host.navigateFrame(
        frame,
        to,
        post ?? null,
        '',
        '',
        own
          ? {
              url: own.referrerSourceUrl(),
              policy: own.documentReferrerPolicy(),
            }
          : null,
      );
    },
    reload: () => {
      session.reload();
      host.navigateFrame(
        frame,
        session.current?.url ?? url,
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
      if (to) host.navigateFrame(frame, to.url, null, '', 'traverse');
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
  // a navigated `about:blank` or `srcdoc` has no realm of its own, so
  // nothing calls `arriveAt` for it: the frame's session takes it here.
  // The frame's first `about:blank` is skipped — it is not an entry the
  // Navigation API shows (HTML 7.4.1).
  const shownBare = useRef(false);
  useEffect(() => {
    if (realm || shownBare.current) return;
    if (session.entries.length === 0) return;
    shownBare.current = true;
    // its policy is the page realm's to read, which loaded it
    session.show(url, () => host.referrerPolicyOfDocument(document));
  }, [realm, session, url]);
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
      ...(policy ? { referrerPolicy: policy } : {}),
    };
  };
  // Where a link or a form in the frame sends what it asks for: the frame,
  // a frame its target names in the frame's document, a new tab, or the
  // page — `_top`, and `_parent`, which in a frame in a frame is the frame
  // around it and is taken for the page here.
  const send = (
    target: string,
    to: string,
    post: FramePost | null,
    rel: string | undefined,
    /** The link's referrer policy, or its document's. */
    referrerPolicy = '',
  ) => {
    const keyword = target.toLowerCase();
    if (keyword === '_top' || keyword === '_parent') {
      // a link followed is a gesture
      if (!(sandbox & SB_TOP_GESTURE)) outer.navigate(to, 'here');
      return;
    }
    const where = navigableFor(document, target);
    if (where === 'tab') {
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
      const own = scripts.runner?.()?.host;
      host.navigateFrame(
        frame,
        to,
        post,
        referrerPolicy,
        '',
        own
          ? {
              url: own.referrerSourceUrl(),
              policy: own.documentReferrerPolicy(),
            }
          : document,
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
      ...((SCROLLS_NOT.test(frame.attribs.scrolling ?? '') || !bars) && {
        scrollbar: false,
      }),
      // a document of the page realm's has its pane's `scroll` told there,
      // among the page's scroll steps' targets
      onScroll: () =>
        realm ? scripts.scrolled?.() : context.parent.frameScrolled(document),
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
      onResource: (request: ResourceRequest) =>
        throughWorker(
          scripts,
          asked(request),
          look.onResource,
          // a local document of no realm of its own has the policies of the
          // one it is in (CSP 3, 4.2.1)
          !realm && /^(about:|blob:|data:)/i.test(url)
            ? context.parent.host
            : null,
        ) as Promise<ResourceResult | null>,
      onLink: (href, ev) => {
        let link = handle.elementAt(ev.x, ev.y);
        while (link && link.name !== 'a' && link.name !== 'area') {
          link = link.parent?.type === 'tag' ? (link.parent as Element) : null;
        }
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
        : (event) => (context.parent.dispatch(event) ? undefined : false),
      onDocument: scripts.onDocument,
      // and its scroll containers' `scroll` and `scrollend` there too
      onViewportOverflow: viewportOverflow,
      onElementScroll: realm
        ? scripts.onElementScroll
        : (element) => context.parent.elementScrolled(element),
      stylesheet: scripts.stylesheet,
      renderEmbedded: embeddedMounts(inner),
      canvasImage: scripts.canvasImage,
      ...({ _framed: scripts.framed } as object),
      style: { flexGrow: 1 },
      // the frame's own viewport moved — its box laid out again by the
      // page — which its realm hears as its window's `resize` and its media
      // query lists' `change`; and its own CSS animations' and transitions'
      // events, which its realm hears at its rendering update, the page's
      // where it has none of its own (`InternalHtmlProps`)
      ...({
        _sandbox: sandbox,
        _embedderScheme: scheme,
        _preferredScheme: preferred,
        _frameElement: frame,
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
        _onMediaEvent: scripts.mediaEvent,
        ...(context.seams.clipboard && {
          _readClipboard: () => context.seams.clipboard!.read(),
        }),
      } as object),
    }),
    holder ? h(FrameHolder, { context: holder }) : null,
  );
}
