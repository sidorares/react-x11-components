// `frame-sizing` (CSS Sizing 4, 5.3): an `<iframe>` whose document opted in
// with `<meta name=responsive-embedded-sizing>` before its `<body>` has an
// internal layout intrinsic size, the width and height of that document's
// scrolling area, set at its first layout after its parse ends, again at its
// `load`, and at its window's `requestResize()`; and `frame-sizing` takes
// one dimension of the frame's natural size from it, the other HTML's 300 by
// 150.
//
// Two views meet here: the one drawing the frame's document, which knows the
// size (`setFrameContentSize`), and the one drawing the page around the
// frame, which lays its box out (`frameSizingIntrinsic`) and is told when it
// moves (`watchFrameSizes`). They share no node, so they share this, keyed
// by the frame element and its document.

import type { Document, Element } from './dom.js';
import type { ComputedStyle } from './css/style.js';
import { verticalMode } from './css/style.js';

declare const URL: new (url: string) => {
  readonly origin: string;
  readonly protocol: string;
  readonly hostname: string;
  readonly port: string;
};

/** The internal layout intrinsic size of each `<iframe>` that has one, in
 *  CSS pixels. */
const SIZES = new WeakMap<Element, { width: number; height: number }>();

/** The viewport each document first gave its frame its size in, in CSS
 *  pixels (its locked embedded ICB size): the document's and not its view's,
 *  since a frame hidden and shown has another. */
export const LOCKED_VIEWPORTS = new WeakMap<
  Document,
  { width: number; height: number }
>();

/** The dimension each `<iframe>` was last laid out with its document's
 *  size in. */
const AXES = new WeakMap<Element, 'width' | 'height'>();

/** The dimension of an `<iframe>`'s natural size its document gives, or null
 *  where its `frame-sizing` takes none. */
export function frameSizedAxis(frame: Element): 'width' | 'height' | null {
  return AXES.get(frame) ?? null;
}

/** The view laying out each document, told an `<iframe>` in it has another
 *  internal layout intrinsic size. */
const WATCHERS = new WeakMap<Document, (frame: Element) => void>();

/** The document an element is in, the top of its tree. */
function documentOf(el: Element): Document | null {
  let at: { parent: unknown; type?: string } = el;
  while (at.parent) at = at.parent as typeof at;
  return at.type === 'root' ? (at as unknown as Document) : null;
}

/** Have `told` hear of each `<iframe>` in `doc` whose size moves. */
export function watchFrameSizes(
  doc: Document,
  told: (frame: Element) => void,
): void {
  WATCHERS.set(doc, told);
}

/**
 * Set an `<iframe>`'s internal layout intrinsic size, or forget it (null):
 * the document it shows has said what size it is, or a new one that did not
 * opt in replaced it. The view laying the frame out is told where it moved.
 */
export function setFrameContentSize(
  frame: Element,
  size: { width: number; height: number } | null,
): void {
  const was = SIZES.get(frame);
  if (size === null) {
    if (!was) return;
    SIZES.delete(frame);
  } else {
    if (was && was.width === size.width && was.height === size.height) {
      return;
    }
    SIZES.set(frame, size);
  }
  const doc = documentOf(frame);
  if (doc) WATCHERS.get(doc)?.(frame);
}

/** What a document says to give its frame its size: the `content` of a
 *  `<meta name=responsive-embedded-sizing>` in its `<head>`, which is where
 *  the parser leaves one met before the `<body>` opened, or that a script put
 *  straight in its `<html>`; `''` where it has none, and null where there is
 *  no such element. */
export function respondsToEmbedding(doc: Document): string | null {
  const said = (el: Element): string | null =>
    el.type === 'tag' &&
    el.name === 'meta' &&
    (el.attribs.name ?? '').toLowerCase() === 'responsive-embedded-sizing'
      ? (el.attribs.content ?? '')
      : null;
  for (const top of doc.children as Element[]) {
    if (top.type !== 'tag' || top.name !== 'html') continue;
    for (const part of top.children as Element[]) {
      const held =
        part.type === 'tag' && part.name === 'head'
          ? (part.children as Element[])
          : [part];
      for (const el of held) {
        const content = said(el);
        if (content !== null) return content;
      }
    }
  }
  return null;
}

/** The origin of an address, or `'null'` where it has none to say. */
export function addressOrigin(url: string | null | undefined): string {
  try {
    return new URL(url ?? '').origin;
  } catch {
    return 'null';
  }
}

/** A scheme's port where an origin names none. */
const DEFAULT_PORTS: Record<string, string> = {
  'http:': '80',
  'https:': '443',
  'ws:': '80',
  'wss:': '443',
};

/** An origin source: a scheme, a host with an optional `*.` before it, and
 *  an optional port, `*` for any. */
const ORIGIN_SOURCE =
  /^([a-z][a-z0-9+.-]*:)\/\/(\*\.)?([^\s:/]+)(?::(\d+|\*))?\/?$/i;

/**
 * Whether the document around a frame may be given the frame's document's
 * size: the `<meta name=responsive-embedded-sizing>` content says
 * `allow-origins=` — so, in its case — and then an origin list that names
 * the embedder's origin, as CSP's source expressions name one: `*` any,
 * `'self'` the document's own origin, `'none'` none, `https:` any of that
 * scheme, `https://*.example.com` its subdomains and not it. A meta with no
 * content, or with an empty list, gives nothing; nor does any other
 * spelling. With no embedder's origin said, the document's own is taken.
 */
export function embeddingAllowed(
  content: string | null,
  embedder: string | undefined,
  self: string,
): boolean {
  const PREFIX = 'allow-origins=';
  if (content === null || !content.startsWith(PREFIX)) return false;
  const origin = embedder ?? self;
  let at: InstanceType<typeof URL> | null = null;
  try {
    if (origin !== 'null') at = new URL(origin);
  } catch {
    at = null;
  }
  for (const token of content.slice(PREFIX.length).split(/[\t\n\f\r ]+/)) {
    if (!token) continue;
    if (token === '*') return true;
    if (token === "'self'") {
      if (origin !== 'null' && origin === self) return true;
      continue;
    }
    if (!at) continue;
    if (/^[a-z][a-z0-9+.-]*:$/i.test(token)) {
      if (token.toLowerCase() === at.protocol) return true;
      continue;
    }
    const m = ORIGIN_SOURCE.exec(token);
    if (!m) continue;
    const [, scheme, wild, host, port] = m;
    if (scheme.toLowerCase() !== at.protocol) continue;
    const name = host.toLowerCase();
    const matchesHost = wild
      ? at.hostname.endsWith('.' + name)
      : at.hostname === name;
    if (!matchesHost) continue;
    const want = port ?? DEFAULT_PORTS[at.protocol] ?? '';
    const have = at.port || DEFAULT_PORTS[at.protocol] || '';
    if (want === '*' || want === have) return true;
  }
  return false;
}

/**
 * An `<iframe>`'s natural size in device pixels: HTML's 300 by 150, with the
 * dimension `frame-sizing` names taken from its document's size where it
 * has one, a logical one by the frame's own writing mode.
 */
export function frameSizingIntrinsic(
  frame: Element,
  style: ComputedStyle,
  scale: number,
): { width: number; height: number } {
  let width = 300;
  let height = 150;
  const sizing = style.passive['frame-sizing'];
  if (sizing && sizing !== 'auto') {
    const vertical = verticalMode(style.writingMode);
    const takes =
      sizing === 'content-width'
        ? 'width'
        : sizing === 'content-height'
          ? 'height'
          : (sizing === 'content-block-size') !== vertical
            ? 'height'
            : 'width';
    AXES.set(frame, takes);
    const own = SIZES.get(frame);
    if (own && takes === 'width') width = own.width;
    else if (own) height = own.height;
  } else AXES.delete(frame);
  return { width: width * scale, height: height * scale };
}
