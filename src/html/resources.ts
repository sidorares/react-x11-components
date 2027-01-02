// The resource seam.
//
// **Nothing is fetched by this component.** No network, no filesystem, no
// `data:` decoding unless the host says so. `onResource` is asked for every
// external thing a document refers to, and what it hands back is what gets
// used; absent, a document renders with its images framed and its linked
// stylesheets ignored, which is a perfectly good way to read one.
//
// That is a policy decision rather than an unimplemented feature, and it is
// the same one ntk's `HtmlView` made and the one this repo makes everywhere
// else it touches the outside world: a component that silently fetched the
// URLs in a document handed to it would make "render this HTML" mean "make
// these requests", which an application cannot audit and a user did not ask
// for. The host already knows its proxy, its cache, its offline policy and
// whether this document is trusted; this does not.
import type { CookiePartition } from './cookies.js';
import { paintOf } from './css/paint-image.js';
import { fadeOf, fadeUrls } from './css/cross-fade.js';
import type { CrossFade } from './css/cross-fade.js';
import { FadedImage } from './faded.js';
import type { FadePainter } from './faded.js';
import type { VideoFrames } from 'react-x11';
import * as ntk from 'react-x11/ntk';
import { decodeStylesheet } from './css/decode.js';
import type { DecodedStylesheet } from './css/decode.js';
import { atDensity, svgFromBytes } from './svg.js';
import type { IntrinsicSize, NestedImage, SvgDrawing } from './svg.js';
import { decodeBmp } from './bmp.js';
import { decodeIco } from './ico.js';
import { GifCanvas, readGif } from './gif.js';
import {
  AnimatedImage,
  apngAnimation,
  gifAnimation,
  webpAnimation,
} from './animated.js';
import { readApng } from './apng.js';
import { isJxl } from './jxl.js';
import { decodeJxl, jxlAnimation } from './jxl-image.js';
import { readJxlHeader } from './jxl-header.js';
import { readAnimatedWebP } from './webp.js';
import {
  crcsMended,
  decodePartialPng,
  isPng,
  keyMasked,
} from './png-partial.js';
import type { PartialInflate } from './png-partial.js';
import {
  p3ToSrgb,
  pngColourSpace,
  pngGamma,
  pngProfile,
  toSrgb,
} from './png-colour.js';
import { pngStills, webpStills } from './image-stills.js';
import { jpegProfile, profileTransform } from './icc.js';
import type { ColourTransform } from './icc.js';
import {
  densityCorrected,
  exifResolution,
  headerSize,
} from './image-header.js';
import type { ExifResolution } from './image-header.js';
import {
  CORS_MARK,
  corsOfKey,
  isOwnAddress,
  NO_ADDRESS,
  serializedOrigin,
} from './url.js';
import type { DocumentOrigin } from './url.js';
import { answeredBytes, sriHashes, sriMatches } from './sri.js';
import type { UrlResolver } from './url.js';
import type { ResourceClock } from './resource-timing.js';
import type { Element } from 'domhandler';
import { corsAllows, originOf } from './scripts/fetch-hops.js';
import { splitFragment } from './text-fragments.js';
import { referrerPolicyOfHeaders } from './referrer.js';
import type { ReferrerPolicy } from './referrer.js';

/** What the host is asked for. */
export interface ResourceRequest {
  /**
   * The URL. As the document wrote it, where the document has no base — no
   * `baseUrl` prop and no `<base href>` — because then this has none and
   * the host does. Absolute where it has one: resolved against the
   * document's base, or, for a `url()` in a stylesheet that came from
   * somewhere, against the stylesheet's own URL, as CSS resolves it. For an
   * `<img srcset>`, or an `<img>` in a `<picture>`, the candidate it chose
   * (`srcset.ts`), and the `<img>` is the element.
   */
  url: string;
  /** An `<img>`, an `<object>`, a background or a list marker; a
   *  `<link rel=stylesheet>` or an `@import`; an `@font-face` source; a
   *  `<video>`'s `src`, or one of its `<source>`s; an `<audio>`'s, asked
   *  for once its page's script plays it; a `<script src>`, or a module
   *  one imports — asked for only where the document's scripts run
   *  (`<Html scripts>`). */
  kind: 'image' | 'stylesheet' | 'font' | 'video' | 'audio' | 'script';
  /** A stylesheet's: the document that asks for it is in quirks mode, where
   *  one of its own origin is a sheet whatever type it is served as, but
   *  under `nosniff` (HTML 4.2.4, "process the linked resource"; CSS
   *  Cascade 5, 2.2, `@import`). */
  quirks?: true;
  /**
   * A video's or an audio's: the type its `<source>` says it is
   * (`video/mp4`, `audio/mpeg`, and maybe its `codecs`), for a host that
   * knows what its player plays. A module's: `json` or `text`, where an
   * import's attributes name it a JSON or a text module, which `HtmlNetwork`
   * asks for with the `Accept` a browser sends for one. Absent where the
   * markup says none, for a script, and for every other kind.
   */
  type?: string;
  /** The element that referred to it, for a host that wants the context:
   *  for a font, the `<style>` or `<link>` whose sheet declared it; for a
   *  module a script imports, the document's root element. */
  element: Element;
  /** Where it is asked for by CORS — a module's script, a script or an
   *  image whose element has a `crossorigin` attribute, and a font of another
   *  origin's (CSS Fonts 4, 4.8.2) — in whose name and with whose
   *  credentials. A host answers with `headers`, and where redirects took it
   *  with `url` and `redirects`, which the answer is read by. */
  cors?: ResourceCors;
  /** The address of the document that asked, where that is a frame's
   *  rather than the one the host was handed: what its `Referer` says. */
  client?: string;
  /** The origin of the document that asked, where its address does not say
   *  it: an `about:blank`'s or an `about:srcdoc`'s, which is of what made
   *  it. `HtmlNetwork` holds a CORS request's `origin` to it. */
  clientOrigin?: string;
  /** The address its `Referer` is made from, where that is not its
   *  client's: a module's import is referred to by the module that imports
   *  it, by that module's URL (HTML's "fetch a single module script"). */
  referrer?: string;
  /** The document that asked has an origin of none, whatever its address
   *  says: a sandbox's, with no `allow-same-origin`. A host asks for it as
   *  such a document's: same-site with nothing, so with no cookie that is
   *  only a site's own, and `Origin: null` where it sends one. */
  opaqueOrigin?: boolean;
  /** The document that asked is under `Cross-Origin-Embedder-Policy:
   *  credentialless`, from its response: a host sends a `no-cors` request
   *  of another origin with no cookies (HTML 7.1.4). */
  credentialless?: boolean;
  /** The document that asked is a credentialless iframe's, whose cookies are
   *  in a jar of their own. */
  cookiePartition?: CookiePartition;
  /** The document that asked is under `Cross-Origin-Embedder-Policy:
   *  require-corp`: a `no-cors` response of another origin that names no
   *  `Cross-Origin-Resource-Policy` is `same-origin`'s, and refused
   *  (Fetch 3.7). */
  requireCorp?: boolean;
  /** Told of a `no-cors` response of another origin, where it landed and the
   *  `Cross-Origin-Resource-Policy` it came with, or null: what an embedder
   *  policy of the document reports of it (HTML 7.1.4). `HtmlNetwork` tells
   *  it, of one its memory answered as well. */
  onOpaque?: (url: string, policy: string | null) => void;
  /** Its destination where its kind does not say it (Fetch, "request
   *  destination"): a worklet's module's, `audioworklet` or `paintworklet`,
   *  where a script's is `script`. What `Sec-Fetch-Dest` says. */
  destination?: string;
  /** Whether its markup is read as a document whatever its type says: the
   *  one a `<use>` names an element of (SVG 2, 5.6; WPT's
   *  use-external-html-resource), where an `<img>`'s markup is an image
   *  only as `image/svg+xml`. */
  markup?: true;
  /** The policy its `Referer` is made under (Referrer Policy): its
   *  element's `referrerpolicy`, else its document's, from its response's
   *  `Referrer-Policy` and its `<meta name="referrer">`. Absent, the
   *  default, `strict-origin-when-cross-origin`. */
  referrerPolicy?: string;
  /** Its `referrerPolicy` is what its `url()`'s `referrer-policy()` said
   *  (CSS Values 5, 4.5.1.3): the request's own, which neither the policy
   *  of the stylesheet that named it nor its element's or its document's
   *  takes the place of. */
  policyOfUrl?: boolean;
  /** Where a redirect is followed to, asked before that request is sent:
   *  the URL it leads to as it is to be asked for, or null where it may not
   *  be followed. What the document's Content Security Policy refuses is
   *  never asked for, at any hop (Fetch 4.1, "main fetch", step 7).
   *  `HtmlNetwork` asks it; a host that cannot is held to where the
   *  resource landed, by its `url` and `redirects`. */
  nextHop?: (url: string) => string | null;
  /** The client hints a request of the document's to a URL carries, asked at
   *  each hop: what its site asked for and its policy lets that URL's origin
   *  be told. Present only where the host hands client hints in
   *  (`HtmlScripts.clientHints`). `HtmlNetwork` sends them. */
  clientHints?: (url: string) => Record<string, string>;
  /** What its `integrity` asks the server to sign its answer with, which a
   *  host sends as `Accept-Signature` (`sri-signatures.ts`). */
  acceptSignature?: string;
  /**
   * Where a host that times its fetches says how this one went, on the
   * clock a page reads (`performance.now()`): when each request on its
   * way was sent and answered, with what, and when its body ended — what
   * the document's resource timing entry for it is made of (Resource
   * Timing 2). `HtmlNetwork` fills it in; a host that does not leaves it,
   * and the entry says only when the fetch began and ended. Present only
   * where the document's scripts run and a page can read it.
   */
  timing?: ResourceClock;
  /** Named by a stylesheet of another origin than the document's, which a
   *  page sees nothing of: no resource timing entry is made of it. */
  opaqueSheet?: boolean;
  /** Asked for by a speculative parse (`speculate.ts`), for an element the
   *  parse has yet to make, `element` standing in for it: its arrival
   *  changes nothing until the element asks for it too, and a policy that
   *  refuses it tells nobody, since the element will be refused again.
   *  `'hinted'` past a `<meta>` that asks for client hints. */
  speculative?: boolean | 'hinted';
  /** For a speculative request, whether an element has asked for it since,
   *  and so takes what it comes to, a failure included: the store keeps
   *  that failure for the element, which asks no second time, so the
   *  speculative fetch is the one its resource timing entry tells of
   *  (`timedResource`). Shared by every copy of the request. */
  taken?: { by: boolean };
}

/** Who asked for a resource, where that is not the document the host was
 *  handed (`ResourceRequest.client`, `opaqueOrigin`), under what policy
 *  (`referrerPolicy`), where it may be redirected to (`nextHop`), and what
 *  it is told of the browser (`clientHints`). */
export type ResourceAsker = Pick<
  ResourceRequest,
  | 'client'
  | 'clientOrigin'
  | 'referrer'
  | 'opaqueOrigin'
  | 'credentialless'
  | 'cookiePartition'
  | 'requireCorp'
  | 'onOpaque'
  | 'referrerPolicy'
  | 'nextHop'
  | 'clientHints'
  | 'acceptSignature'
  | 'timing'
  | 'destination'
> &
  Partial<Pick<ResourceRequest, 'element'>>;

/** A CORS request for a resource (HTML 2.5.4, a CORS settings attribute):
 *  the requesting document's origin, and `use-credentials` where another
 *  origin hears its cookies. */
export interface ResourceCors {
  origin: string;
  mode: 'anonymous' | 'use-credentials';
}

/**
 * What the host hands back. A stylesheet is text, or bytes this decodes as
 * CSS says to — with `charset`, the encoding the protocol named, if it named
 * one (`css/decode.ts`) — and may say the URL it finally came from, after
 * redirects, which is what the relative URLs in it resolve against. An image
 * is bytes, which this decodes — PNG, JPEG, WebP, GIF or SVG, and under Bun
 * whatever else `Bun.Image` reads — or an already-decoded ntk `Image` for a
 * host with its own cache. A font is the
 * file's bytes: TrueType, OpenType, WOFF or WOFF2 (see `fonts.ts`).
 *
 * A document is what an `<object>`'s or an `<embed>`'s `data` may be
 * instead of an image — a page, an XML document — which this does not
 * draw: the element shows it as a frame shows one, an empty box, and not
 * its fallback content (HTML 4.8.7, "the object element"). An answer of
 * none is what has nothing to show, a 404, and the fallback is drawn; an
 * image request for anything else answered so is no image.
 *
 * A script is its source, as text or as bytes decoded with the `charset`
 * the protocol named, else as UTF-8. It is asked for only where the
 * document's scripts run, and never kept here: the engine asks once a
 * script.
 *
 * A video is nothing this decodes. It is what core's `<video>` plays: a
 * `src`, a path or URL the platform's player opens itself — where
 * `useSupports('mediaPlayback')` says this display has one — or `frames`,
 * a `VideoFrames` sink the host decodes the video into, which shows on
 * every backend. Handing over a `src` is the host letting the player make
 * the request, since the player, not this component, is what fetches it.
 *
 * An audio is the same, with no picture: a `src` core's `<audio>` plays,
 * where `useSupports('mediaPlayback')` says this display has a player.
 * Nothing else plays one yet, so a host without a player declines it, and
 * the page plays on unheard.
 */
export type ResourceResult =
  | ({ kind: 'stylesheet'; text: string } & ImageOrigin)
  | ({ kind: 'stylesheet'; bytes: Uint8Array; charset?: string } & ImageOrigin)
  | ({ kind: 'image'; bytes: Uint8Array } & ImageOrigin)
  | ({
      kind: 'image';
      image: unknown;
      width: number;
      height: number;
    } & ImageOrigin)
  | ({ kind: 'font'; bytes: Uint8Array } & ScriptOrigin)
  | ({ kind: 'script'; text: string } & ScriptOrigin)
  | ({ kind: 'script'; bytes: Uint8Array; charset?: string } & ScriptOrigin)
  | { kind: 'document' }
  | VideoSource
  | AudioSource;

/**
 * Where a script came from, as a host that knows says: where it ended up
 * after redirects, and its response's headers. A page reads what a script of
 * its own origin throws, and of another's reads nothing, so one a host
 * followed a redirect to is held to where it landed, which only the host
 * knows. Absent, it is held to the address it was asked for.
 */
export interface ScriptOrigin {
  url?: string;
  headers?: [string, string][];
  /** The addresses it was asked for at before `url`, where redirects took
   *  it on: a way through another origin is asked for in nobody's name. */
  redirects?: string[];
  /** A response's type where something made one, a service worker's answer:
   *  its `headers` are then only the ones a page may read, and CORS was held
   *  where it was asked for, so `'basic'` and `'cors'` are the page's to
   *  read whatever the headers say. */
  type?: 'basic' | 'cors' | 'opaque';
}

/**
 * Where an image came from, as a host that knows says, which decides whether
 * a canvas it is drawn on stays the page's to read (HTML's "CORS-same-origin",
 * Fetch's response tainting): where it ended up after redirects, and its
 * response's headers, which a CORS request is held to. `type` is a response's
 * type where something made one — a service worker's answer, which may be
 * another origin's response, or one out of Cache Storage — and is believed
 * over the rest: `'opaque'` taints a canvas wherever it says it is from, and
 * `'basic'` or `'cors'` taints none. Absent, an image is held to the address
 * it was asked for.
 */
export type ImageOrigin = ScriptOrigin;

/** What a page may know of the response an image was drawn from: the URL it
 *  came from in the end, and its type where that is known (`ImageOrigin`),
 *  else a page's origin decides by the URL and the addresses redirects took
 *  it through on the way (`through`): a no-cors request's response is
 *  opaque once its way left the origin, wherever it lands (Fetch 4.1, "main
 *  fetch", response tainting). */
export interface ImageResponse {
  url: string;
  type?: 'basic' | 'cors' | 'opaque';
  through?: string[];
}

/** What a `<video>` plays: a host's answer to `kind: 'video'`. */
export type VideoSource =
  { kind: 'video'; src: string } | { kind: 'video'; frames: VideoFrames };

/** What an `<audio>` plays: a host's answer to `kind: 'audio'`. */
export type AudioSource = { kind: 'audio'; src: string };

/** Which player a media request is for. */
export type PlayerKind = 'video' | 'audio';

/** What `ResourceStore` tells its owner arrived late: a stylesheet, an
 *  image, a video or an audio, or a stylesheet that was declined or
 *  failed. And two of an image whose pixels are decoded apart from its
 *  bytes (`_decoding`): its size, read from its header while its pixels
 *  are still on their way (`'sized'`), and a decode that came to another
 *  size than that, or to none (`'resized'`). */
export type ResourceChange =
  'stylesheet' | 'image' | 'sized' | 'resized' | 'video' | 'audio' | 'declined';

/** Where a video or an audio request is: answered with what plays, still
 *  being answered, or declined — by the host, or by the player it was
 *  handed to. */
export type MediaAnswer<K extends PlayerKind = PlayerKind> =
  (K extends 'video' ? VideoSource : AudioSource) | 'pending' | 'failed';

/** Where a video request is (`MediaAnswer`). */
export type VideoAnswer = MediaAnswer<'video'>;

interface Entry {
  state: 'pending' | 'ready' | 'failed';
  /** What it was first asked for as. */
  asked?: ResourceRequest['kind'];
  /** A stylesheet's own URL, after redirects, as the host said it. */
  url?: string;
  /** A stylesheet's referrer policy, from its response's
   *  `Referrer-Policy`: what the requests its rules make go under. */
  policy?: ReferrerPolicy;
  text?: string;
  /** A stylesheet handed over as bytes, decoded when it is first read: what
   *  it falls back to is the referrer's, known only then. */
  bytes?: Uint8Array;
  charset?: string;
  decoded?: { fallbacks: string; sheet: DecodedStylesheet };
  /** Whether a stylesheet is what each link's `integrity` says, by that
   *  metadata and whether the link may be told (`sheetState`). */
  held?: Map<string, 'pending' | 'ready' | 'failed'>;
  /** Whether it is the document a `<use>` names an element of
   *  (`ResourceRequest.markup`). */
  markup?: true;
  /** An ntk `Image`, or an `SvgDrawing`. */
  image?: unknown;
  /** A GIF of more than one frame: `image` is its first. */
  animation?: AnimatedImage;
  /** An image's size: once it is decoded, and while it still is where its
   *  header said (`_decoding`) — so an entry `'pending'` may have one. */
  size?: IntrinsicSize;
  /** A JPEG's EXIF Orientation, 1 to 8, which its pixels and its size are
   *  turned by: what `image` and `imageSize` take back for `stored`. */
  orientation?: number;
  /** What a JPEG's EXIF says of the density it was made at, which its size
   *  is corrected by (`naturalSize`). */
  density?: ExifResolution | null;
  /** What its response's `Content-DPR` says, where that is a density. */
  contentDpr?: number;
  /** Whether the host said what the URL holds is a document. */
  document?: boolean;
  /** Whether something its size lays out asked for the image — an `<img>`,
   *  a list's marker, generated content — where a background, a border
   *  image or a mask only paints it (`request`'s `paintOnly`). */
  layout?: boolean;
  /** Whether only a lazy image has asked for it, which holds no `load`
   *  (`request`'s `lazily`). */
  lazily?: boolean;
  /** Only a `<link rel=preload>` asked for it, which holds no `load`: true
   *  until something that shows or reads it does (`request`). */
  preload?: boolean;
  /** An image whose element went on to another source before it came,
   *  which holds no `load` any more (HTML's "abort the image request")
   *  until something asks for it again (`abandon`). */
  abandoned?: boolean;
  /** Whether a paint asked for it as an image, a background's or a mask's:
   *  that it came to nothing is told, since a mask of an image that fails
   *  is drawn otherwise than one still on its way (`_fail`). */
  paints?: boolean;
  /** The CORS request an image was asked for by, where it was one. */
  cors?: ResourceCors;
  /** The integrity metadata a `url()`'s `integrity()` holds the image's
   *  body to (`requestKeyed`), until its body has been checked. */
  integrity?: string;
  /** Where an image's or a stylesheet's response came from, and its type
   *  where known. */
  response?: ImageResponse;
  /** Whether only a speculative parse has asked for it, for an element the
   *  parse has yet to make: what it comes to is told to nobody, since
   *  nothing reads it. The element finds it here when it asks. */
  quiet?: boolean;
  /** What says a speculative request was taken (`ResourceRequest.taken`). */
  taken?: { by: boolean };
  /** The elements that asked to show it, by a box's size or by paint alone:
   *  what its arrival repaints, and no more, where no box moves for it
   *  (`ResourceChanged`'s `painters`). A preload, which shows nothing, is
   *  not one. Kept only while it is on its way: an element holds all that it
   *  was taken out of the document with. Null once more asked than are
   *  kept, or something asked that names no element. */
  painters?: Set<Element> | null;
}

/** The most elements an image keeps as what its arrival repaints, past
 *  which it repaints the document. A list draws each row's icon with one
 *  image, so this is as many as a long one shows: repainting a row past
 *  sixteen cost the whole window. They are held only while the image is on
 *  its way. */
const PAINTERS_KEPT = 1024;

/** Note `element` among those that show an image (`Entry.painters`). */
function notePainter(entry: Entry, element: Element | undefined): void {
  if (entry.painters === null) return;
  if (!element) {
    entry.painters = null;
    return;
  }
  const painters = (entry.painters ??= new Set());
  painters.add(element);
  if (painters.size > PAINTERS_KEPT) entry.painters = null;
}

/** The ntk `Image` slice this uses. Structural, as everywhere else here. */
interface ImageLike {
  width: number;
  height: number;
}

/**
 * The resources a document asked for, by URL — resolved against the
 * document's base (`url.ts`) on the way in and on every lookup, so a caller
 * names a resource by what the document wrote and the host is asked for,
 * and caches by, what it resolves to.
 */
export class ResourceStore {
  private _entries = new Map<string, Entry>();
  private _ask: (
    request: ResourceRequest,
  ) => Promise<ResourceResult | null> | ResourceResult | null;
  private _changed: (
    what: ResourceChange,
    layout: boolean,
    lazily?: string,
    painters?: ReadonlySet<Element> | null,
    own?: boolean,
  ) => void;
  private _urls: UrlResolver | null;
  private _destroyed = false;
  /** Where what a lazy image waits for is kept (`expect`). */
  private _expected = new Set<string>();
  /** What each video and audio URL plays, kept apart from the other
   *  resources and from each other: a `src` that is also some image's, or
   *  played by both, is two questions for the host. */
  private _players = {
    video: new Map<string, MediaAnswer<'video'>>(),
    audio: new Map<string, MediaAnswer<'audio'>>(),
  };

  /**
   * `changed` is told when a resource arrives after the request that asked
   * for it returned, and which kind: a stylesheet changes the cascade —
   * where a sheet's link asked for it (`layout`), and not only a preload —
   * an image the boxes — or, where nothing its size lays out asked for it
   * (`layout`), only what is painted — and a video what is mounted over
   * them; a host answering over a network answers every one of them later.
   * It is told too where a stylesheet is declined or fails that late
   * (`'declined'`): that changes no style, but what waited for the sheet
   * goes on without it. `lazily` is where an image is kept, where only a
   * lazy image asked for it, which shows it nowhere else.
   */
  constructor(
    ask: (
      request: ResourceRequest,
    ) => Promise<ResourceResult | null> | ResourceResult | null,
    changed: (
      what: ResourceChange,
      layout: boolean,
      lazily?: string,
      /** The elements that asked for an image: null, or undefined, where
       *  that is not known. */
      painters?: ReadonlySet<Element> | null,
      /** Whether the page may know of it (`_pagesOwn`). */
      own?: boolean,
    ) => void,
    urls: UrlResolver | null = null,
    /** The document's origin (`HtmlViewProps.documentOrigin`), `null` where
     *  it is opaque and `''` where nobody said it. Never what its URLs resolve against, which
     *  a page's own `<base>` sets. */
    origin: () => DocumentOrigin = () => NO_ADDRESS,
  ) {
    this._ask = ask;
    this._changed = changed;
    this._urls = urls;
    this._origin = origin;
  }

  /** What lays out the HTML an SVG image's `<foreignObject>`s hold
   *  (`SvgDrawing.markup`), as the image comes in: a promise of what it
   *  loads in turn, or null where it loads nothing. */
  imageDocument: ((svg: SvgDrawing) => Promise<void> | null) | null = null;

  /** Told when a request that was on its way is not any more: arrived,
   *  declined, failed, or decoded — whatever it came to, and whether or
   *  not it changed anything (`HtmlViewNode`'s `onLoaded`) — with where it
   *  is kept (`keyOf`). */
  settled: ((key: string) => void) | null = null;

  /** Whether what a `<link rel=preload>` fetched may answer a request of
   *  something else, as the document's policies stand now. One that may not
   *  is asked for as though nothing had fetched it, which is refused, and
   *  reported, as any request is (HTML 4.6.7.12: a preloaded resource is
   *  consumed from the request's own fetch, which is held to them). */
  takesPreload: ((url: string, request: ResourceRequest) => boolean) | null =
    null;

  /** How many of the requests the document's `load` waits for are on their
   *  way: asked for, and neither answered nor failed, an image's decode
   *  included. A lazy image holds no `load` (HTML's "delay load event"), and
   *  nor does a preload nothing has asked for since (4.6.7.12). */
  get pending(): number {
    let n = 0;
    for (const entry of this._entries.values()) {
      // or a sheet's bytes are being held to its link's `integrity`
      const coming =
        entry.state === 'pending' ||
        (entry.held && [...entry.held.values()].includes('pending'));
      if (coming && !entry.lazily && !entry.preload && !entry.abandoned) {
        n += 1;
      }
    }
    return n;
  }

  /** An image an `<img>` asked for that it no longer shows, and nothing
   *  else waits on: still on its way, it holds the document's `load` no
   *  more. Whatever else asked for it asks again, and holds it again. */
  abandon(key: string): void {
    const entry = this._entries.get(key);
    if (entry?.state === 'pending' && entry.asked === 'image') {
      entry.abandoned = true;
    }
  }

  private _done(key: string): void {
    if (!this._destroyed) this.settled?.(key);
  }

  /** A URL as the document wrote it, as the store keys it: resolved, with
   *  the CORS mode it is asked in after it, where it is (`corsKeyed`). */
  private _key(url: string): string {
    if (!this._urls) return url;
    const at = url.indexOf(CORS_MARK);
    return at < 0
      ? this._urls.resolve(url)
      : this._urls.resolve(url.slice(0, at)) + url.slice(at);
  }

  /** The document's origin, which a CORS request is made in the name of and
   *  what is the document's own to read is told by. */
  private readonly _origin: () => DocumentOrigin;

  /** Whether an address is of the document's origin. */
  private _own(url: string): boolean {
    return isOwnAddress(url, this._origin());
  }

  /** Ask for a resource, once per URL: for what only paints it where
   *  `paintOnly` — a background, a border image, a mask — and its arrival
   *  changes no box; or only preloads it, a sheet's `<link rel=preload>`,
   *  and its arrival changes nothing. Asked for again by what lays it out,
   *  it does. `late` is asked for after the boxes were built, so an answer
   *  as it is asked is told as a late one is; `'lazily'`, by a lazy image,
   *  which holds no `load`, until something else asks for it; and
   *  `'preload'`, by a `<link rel=preload>`, which holds none either, though
   *  it is asked for with the markup and is late in nothing.
   */
  request(
    request: ResourceRequest,
    paintOnly = false,
    how: boolean | 'lazily' | 'preload' = false,
  ): void {
    // a `paint()` is the page's to draw, and no address
    if (this._destroyed || !request.url || paintOf(request.url)) return;
    // and a `cross-fade()` is the images it names
    const fade = fadeOf(request.url);
    if (fade) {
      for (const url of fadeUrls(fade)) {
        this.request({ ...request, url }, paintOnly, how);
      }
      return;
    }
    const url = this._key(request.url);
    const lazily = how === 'lazily';
    const preload = how === 'preload';
    const late = !!how && !preload;
    let known = this._entries.get(url);
    if (
      known?.preload &&
      !preload &&
      this.takesPreload?.(corsOfKey(url).url, request) === false
    ) {
      this._entries.delete(url);
      known = undefined;
    }
    if (known) {
      if (!paintOnly) known.layout = true;
      if (!lazily) known.lazily = false;
      if (!preload) known.preload = false;
      known.abandoned = false;
      if (!request.speculative) {
        known.quiet = false;
        if (known.taken) known.taken.by = true;
      }
      if (paintOnly && request.kind === 'image') known.paints = true;
      if (!request.speculative && !preload && known.state === 'pending') {
        notePainter(known, request.element);
      }
      return;
    }
    const entry: Entry = {
      state: 'pending',
      asked: request.kind,
      layout: !paintOnly || this._expected.has(url),
      lazily,
      preload,
      quiet: !!request.speculative,
      paints: paintOnly && request.kind === 'image',
      ...(request.markup && { markup: true as const }),
      ...(request.speculative && { taken: { by: false } }),
    };
    if (!request.speculative && !preload) notePainter(entry, request.element);
    this._entries.set(url, entry);
    // the host is asked for the URL, by CORS where the key says so, and
    // under the referrer policy a `url()` said (`requestKeyed`)
    const { url: asked, mode, referrerPolicy, integrity } = corsOfKey(url);
    if (mode) {
      entry.cors = { origin: serializedOrigin(this._origin()), mode };
    }
    if (integrity) entry.integrity = integrity;
    let answer: Promise<ResourceResult | null> | ResourceResult | null;
    try {
      const told = entry.taken ? { ...request, taken: entry.taken } : request;
      answer = this._ask(
        url === request.url && asked === url
          ? told
          : {
              ...told,
              url: asked,
              ...(entry.cors && { cors: entry.cors }),
              ...(referrerPolicy && { referrerPolicy, policyOfUrl: true }),
            },
      );
    } catch {
      this._fail(url, entry, late);
      if (late) this._done(url);
      return;
    }
    if (!answer) {
      this._fail(url, entry, late);
      if (late) this._done(url);
      return;
    }
    if (isPromise(answer)) {
      answer.then(
        (result) => {
          this._settle(
            url,
            entry,
            result,
            false,
            request.kind,
            request.element,
          );
          if (entry.state !== 'pending') this._done(url);
        },
        () => {
          this._settle(url, entry, null, false, request.kind);
          this._done(url);
        },
      );
      return;
    }
    this._settle(url, entry, answer, !late, null, request.element);
    // answered at once, and told to nobody where it was not asked late
    if (entry.state !== 'pending') entry.painters = undefined;
    if (late && entry.state !== 'pending') this._done(url);
  }

  /** Something its size lays out waits to ask for `url`, a lazy image: a
   *  background that gets there first asks for what lays it out as well. */
  expect(url: string): void {
    this._expected.add(this._key(url));
  }

  /** An answer held to its `url()`'s `integrity()`: a body that is not what
   *  it says is a network error (SRI 3.3.5), and one that is goes on as any
   *  answer does. */
  private _check(
    url: string,
    entry: Entry,
    result: ResourceResult,
    asked: ResourceRequest['kind'] | null,
    element: Element | null,
    eligible: boolean,
  ): void {
    const metadata = entry.integrity!;
    entry.integrity = undefined;
    sriMatches(metadata, answeredBytes(result), eligible)
      .catch(() => false)
      .then((holds) => {
        if (this._destroyed) return;
        this._settle(url, entry, holds ? result : null, false, asked, element);
        if (entry.state !== 'pending') this._done(url);
      });
  }

  private _settle(
    url: string,
    entry: Entry,
    result: ResourceResult | null,
    synchronous = false,
    asked: ResourceRequest['kind'] | null = null,
    /** What asked for it, which an SVG image's own images are asked for in
     *  the name of (`_nestedImages`). */
    element: Element | null = null,
  ): void {
    if (this._destroyed) return;
    // a font is `fonts.ts`'s to ask for, and never comes through here; a
    // video is `requestVideo`'s, and no answer for anything else
    if (
      !result ||
      result.kind === 'font' ||
      result.kind === 'video' ||
      result.kind === 'audio' ||
      result.kind === 'script'
    ) {
      this._fail(url, entry, !synchronous);
      // A sheet that will not come holds nothing back, and what was held
      // for it has to hear so: a first rendering waits on the sheets the
      // head links to and the ones they import (`_renderBlocked`), and
      // nothing else was going to ask again. Zen Garden 215 imports two
      // `http:` sheets, which a secure page's host refuses.
      if (!synchronous && asked === 'stylesheet') {
        this._tell(url, entry, 'declined', false);
      }
      return;
    }
    if (result.kind === 'document') {
      entry.document = true;
      entry.state = 'ready';
      if (!synchronous) this._tell(url, entry, 'image', entry.layout !== false);
      return;
    }
    if (result.kind === 'stylesheet') {
      entry.url = result.url || corsOfKey(url).url;
      if (entry.integrity) {
        // another origin's that no CORS let through is eligible for none,
        // and one that CORS turned down never got here
        const eligible =
          !!entry.cors ||
          result.type === 'basic' ||
          result.type === 'cors' ||
          (!result.type && !result.redirects?.length && this._own(entry.url));
        this._check(url, entry, result, asked, element, eligible);
        return;
      }
      // where it came from, which decides whether a page may read its rules
      // (CSSOM 6.1, origin-clean): its type where a service worker said
      // one, else the way its redirects took it
      entry.response = {
        url: entry.url,
        ...(result.type && { type: result.type }),
        ...(result.redirects?.length && { through: result.redirects }),
      };
      entry.policy = result.headers
        ? referrerPolicyOfHeaders(result.headers)
        : '';
      if ('bytes' in result) {
        entry.bytes = result.bytes;
        entry.charset = result.charset;
      } else {
        entry.text = result.text;
      }
      entry.state = 'ready';
      // a sheet nothing reads yet — a `<link rel=preload>`'s — changes no
      // style, until a sheet's link asks for it and finds it here
      if (!synchronous) {
        this._tell(url, entry, 'stylesheet', entry.layout !== false);
      }
      return;
    }
    const response = responseOf(url, entry.cors, result, (at) => this._own(at));
    if (!response) {
      // a CORS request another origin did not let through is no image
      this._fail(url, entry, !synchronous);
      return;
    }
    if (entry.integrity) {
      const eligible =
        response.type === 'basic' ||
        response.type === 'cors' ||
        (!response.type && !response.through && this._own(response.url));
      this._check(url, entry, result, asked, element, eligible);
      return;
    }
    entry.response = response;
    entry.contentDpr = contentDprOf(result.headers);
    if ('image' in result) {
      entry.image = result.image;
      entry.size = rasterSize(result.width, result.height);
      entry.state = 'ready';
      if (!synchronous) this._arrived(url, entry);
      return;
    }
    // its `:target` is the fragment the request carried to where it landed,
    // a redirect's own where its `Location` had one (Fetch 4.4)
    const landed = result.url?.includes('#') ? result.url : '';
    const svg = svgFromBytes(
      result.bytes,
      fragmentOf(landed || corsOfKey(url).url),
      entry.markup,
    );
    if (svg) {
      const take = (): void => {
        entry.image = svg;
        entry.size = svg.intrinsics;
        entry.state = 'ready';
      };
      // its own `<image>`s are part of its pixels, and it is in once they
      // are, as its `load` waits for them in every engine
      const pictures = element && this._nestedImages(svg, element, 0);
      // and the HTML its `<foreignObject>`s hold, laid out with what it
      // loads
      const objects = (svg.markup && this.imageDocument?.(svg)) || null;
      const nested =
        pictures && objects
          ? Promise.all([pictures, objects]).then(() => undefined)
          : pictures || objects;
      if (nested) {
        this._decoding(url, entry, result.bytes, nested, take, synchronous);
        return;
      }
      take();
      if (!synchronous) this._arrived(url, entry);
      return;
    }
    const animation = animatedImage(result.bytes);
    if (animation) {
      const take = (animation: AnimatedImage): void => {
        entry.animation = animation;
        entry.image = animation.image(0);
        entry.size = rasterSize(animation.width, animation.height);
        entry.state = 'ready';
      };
      if (!isPromise(animation)) {
        take(animation);
        if (!synchronous) this._arrived(url, entry);
        return;
      }
      this._decoding(url, entry, result.bytes, animation, take, synchronous);
      return;
    }
    // how its file says it is turned: a JPEG's the decoder has turned it
    // by, and a PNG's, which no decoder reads, it is turned by here
    let unturned = 1;
    if (result.bytes[0] === 0xff && result.bytes[1] === 0xd8) {
      entry.orientation = exifOrientation?.(result.bytes) ?? 1;
      entry.density = exifResolution(result.bytes);
    } else {
      unturned = pngOrientation(result.bytes);
      if (unturned > 1) entry.orientation = unturned;
    }
    // and the space its samples are in, which a PNG's `cICP` names
    const space = pngColourSpace(result.bytes);
    const decoded = profiled(decodeImage(result.bytes), result.bytes, space);
    if (isPromise(decoded)) {
      const take = (image: ImageLike): void => {
        const turned = turnedBy(inSrgb(image, space), unturned);
        entry.image = turned;
        entry.size = naturalSize(entry, turned.width, turned.height);
        entry.state = 'ready';
      };
      this._decoding(url, entry, result.bytes, decoded, take, synchronous);
      return;
    }
    if (!decoded) {
      this._fail(url, entry, !synchronous);
      return;
    }
    const turned = turnedBy(inSrgb(decoded, space), unturned);
    entry.image = turned;
    entry.size = naturalSize(entry, turned.width, turned.height);
    entry.state = 'ready';
    if (!synchronous) this._arrived(url, entry);
  }

  /**
   * The pictures of an SVG image's own `<image>`s (`SvgDrawing.nested`):
   * each `data:` URL one names asked of the host as an image is, in the
   * name of the element that asked for the image, and decoded here, a
   * drawing among them with its own `<image>`s in turn, `NESTED_DEPTH`
   * deep. An image's document loads nothing but a `data:` URL, so one of
   * another kind is never asked for. Null where it names none.
   */
  private _nestedImages(
    svg: SvgDrawing,
    element: Element,
    depth: number,
  ): Promise<void> | null {
    const urls = depth < NESTED_DEPTH ? svg.nestedUrls() : [];
    if (!urls.length) return null;
    return Promise.all(
      urls.map(async (url) => {
        const got = await this._nestedImage(url, element, depth);
        if (got) svg.nested.set(url, got);
      }),
    ).then(() => undefined);
  }

  private async _nestedImage(
    url: string,
    element: Element,
    depth: number,
  ): Promise<NestedImage | null> {
    let result: ResourceResult | null;
    try {
      result = await this._ask({ kind: 'image', url, element });
    } catch {
      return null;
    }
    if (this._destroyed || !result || result.kind !== 'image') return null;
    if ('image' in result) {
      return {
        image: result.image,
        size: rasterSize(result.width, result.height),
      };
    }
    const inner = svgFromBytes(result.bytes, fragmentOf(url));
    if (inner) {
      await this._nestedImages(inner, element, depth + 1);
      if (inner.markup) await this.imageDocument?.(inner);
      return { image: inner, size: inner.intrinsics };
    }
    try {
      const image = await decodeImage(result.bytes);
      return image
        ? { image, size: rasterSize(image.width, image.height) }
        : null;
    } catch {
      return null;
    }
  }

  /** How many resources have been told of, which what reads the store's
   *  images by a key goes by (`HtmlViewNode.contentKey`). */
  arrivals = 0;
  /** And how many of them are the page's to know of (`_pagesOwn`). */
  ownArrivals = 0;

  /** An image's pixels are in. */
  private _arrived(url: string, entry: Entry, what: ResourceChange = 'image') {
    this._tell(
      url,
      entry,
      what,
      entry.layout !== false,
      entry.lazily ? url : undefined,
    );
  }

  /** A resource that came to nothing. One only a speculative parse asked
   *  for is forgotten: the element it stood in for asks for it itself, and
   *  hears, and tells, why it came to nothing. One a paint asked for is
   *  told where it is `told`, as an image's arrival is: no box changes for
   *  it, and a mask whose image fails is drawn otherwise than one whose
   *  image is still on its way (CSS Masking 1, 7.1). */
  private _fail(url: string, entry: Entry, told = false): void {
    entry.state = 'failed';
    // and where an `<img>` asked for it, its box is another now: a broken
    // image's alt text or icon (`brokenAlt` in the builder)
    const sized = !!entry.layout && entry.asked === 'image';
    if (told && (entry.paints || sized)) this._tell(url, entry, 'image', sized);
    if (entry.quiet && this._entries.get(url) === entry) {
      this._entries.delete(url);
    }
  }

  /** What a resource came to, told where something has asked for it that
   *  reads it: nothing has, of one only a speculative parse asked for. */
  private _tell(
    url: string,
    entry: Entry,
    what: ResourceChange,
    layout: boolean,
    lazily?: string,
  ): void {
    this.arrivals += 1;
    const own = this._pagesOwn(url, entry);
    if (own) this.ownArrivals += 1;
    if (!entry.quiet) {
      this._changed(what, layout, lazily, entry.painters, own);
    }
    // a size read from the header has its pixels still to come
    if (what !== 'sized') entry.painters = undefined;
  }

  /** Whether a page may know that a resource came and what of it: it is its
   *  to read, or, of one that never came, is at an address of its origin. */
  private _pagesOwn(url: string, entry: Entry): boolean {
    if (entry.response) return !this._opaque(entry);
    return this.pagesAddress(url);
  }

  /** Whether an address is of the document's origin, or no origin's at all
   *  and the page's own, a `data:` and a `blob:`. */
  pagesAddress(url: string): boolean {
    const at = corsOfKey(this._key(url)).url;
    return /^(?:data|blob):/i.test(at) || this._own(at);
  }

  /**
   * Wait for an image's pixels, decoded on a worker thread or by a decoder
   * still loading, and give it meanwhile the size its file's header says
   * (`image-header.ts`): an `<img>` that only its image sizes is laid out at
   * its size while the pixels are on their way, as a browser lays one out.
   * Its `state` stays `'pending'` until they are in, so nothing draws it and
   * the document's `load` waits; `imageSize` answers. Told as `'sized'`
   * where the boxes were built before — where the host answered at once,
   * the build after this reads the size — and only where something its
   * size lays out asked for it. A decode that comes to another size than
   * the header said, or fails, is told as `'resized'`: what was laid out
   * from the header is built again.
   */
  private _decoding<T>(
    key: string,
    entry: Entry,
    bytes: Uint8Array,
    decoding: Promise<T>,
    take: (decoded: T) => void,
    synchronous: boolean,
  ): void {
    const read = headerSize(bytes, exifOrientation);
    const header = read && naturalSize(entry, read.width, read.height);
    if (header) {
      entry.size = header;
      if (!synchronous && entry.layout !== false)
        this._arrived(key, entry, 'sized');
    }
    decoding.then(
      (decoded) => {
        if (this._destroyed) return;
        take(decoded);
        this._arrived(
          key,
          entry,
          header && !sameSize(header, entry.size) ? 'resized' : 'image',
        );
        this._done(key);
      },
      () => {
        if (this._destroyed) return;
        this._fail(key, entry, !header);
        entry.size = undefined;
        if (header) this._tell(key, entry, 'resized', entry.layout !== false);
        this._done(key);
      },
    );
  }

  /** A loaded stylesheet, as text, or null while it has not arrived.
   *  `fallbacks` are the encodings the referrer says, most specific first,
   *  for bytes that name none of their own. */
  /** Where a stylesheet that came came from (`ImageResponse`), or null for
   *  one that has not. */
  stylesheetResponse(url: string): ImageResponse | null {
    const entry = this._entries.get(this._key(url));
    return entry?.state === 'ready' ? (entry.response ?? null) : null;
  }

  /**
   * What a link's stylesheet came to: `state`'s answer, held to the link's
   * `integrity` (SRI 3.3.5), under which a sheet that is not what it says
   * failed, as does another origin's that no CORS let through. Two links of
   * one URL share its answer, and each is held to its own metadata.
   */
  sheetState(
    url: string,
    integrity: string,
    cors: boolean,
  ): 'pending' | 'ready' | 'failed' | null {
    const key = this._key(url);
    const entry = this._entries.get(key);
    if (entry?.state !== 'ready' || !sriHashes(integrity).length) {
      return entry?.state ?? null;
    }
    const held = (entry.held ??= new Map());
    const by = `${cors} ${integrity}`;
    const known = held.get(by);
    if (known) return known;
    held.set(by, 'pending');
    const { type, through } = entry.response ?? {};
    const eligible =
      cors ||
      type === 'basic' ||
      type === 'cors' ||
      (!type && !through && this._own(entry.url ?? key));
    sriMatches(integrity, answeredBytes(entry), eligible)
      .catch(() => false)
      .then((holds) => {
        held.set(by, holds ? 'ready' : 'failed');
        if (this._destroyed) return;
        this._tell(key, entry, 'stylesheet', true);
        this._done(key);
      });
    return 'pending';
  }

  stylesheet(
    url: string,
    fallbacks: readonly (string | undefined)[] = [],
  ): DecodedStylesheet | null {
    const entry = this._entries.get(this._key(url));
    if (entry?.state !== 'ready') return null;
    if (!entry.bytes) {
      if (entry.text === undefined) return null;
      // decoded by the host, from an encoding it did not say: what it
      // imports falls back to the referrer's
      return { text: entry.text, encoding: fallbacks.find(Boolean) ?? 'utf-8' };
    }
    const key = fallbacks.join('\u0001');
    if (entry.decoded?.fallbacks !== key) {
      entry.decoded = {
        fallbacks: key,
        sheet: decodeStylesheet(entry.bytes, entry.charset, fallbacks),
      };
    }
    return entry.decoded.sheet;
  }

  /**
   * The URL a loaded stylesheet's own relative URLs resolve against: where
   * the host said it came from, or where it was asked for. Null while it
   * has not arrived, or where that is not an absolute URL — a sheet asked
   * for by a relative one, from a document with no base, whose URLs are
   * left as they are written.
   */
  sheetBase(url: string): string | null {
    const entry = this._entries.get(this._key(url));
    const base = entry?.state === 'ready' ? entry.url : undefined;
    return base && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(base) ? base : null;
  }

  /** A loaded stylesheet by its address, however its `url()` asked for it. */
  stylesheetAt(url: string): DecodedStylesheet | null {
    const plain = this.stylesheet(url);
    if (plain) return plain;
    for (const [key, entry] of this._entries) {
      if (entry.asked !== 'stylesheet' || !key.includes(CORS_MARK)) continue;
      if (corsOfKey(key).url === url) return this.stylesheet(key);
    }
    return null;
  }

  /** A loaded stylesheet's referrer policy, as its response said it: ''
   *  for none, which is the default policy's, not its document's. */
  sheetReferrerPolicy(url: string): ReferrerPolicy {
    const entry = this._entries.get(this._key(url));
    return entry?.state === 'ready' ? (entry.policy ?? '') : '';
  }

  /** What draws a `cross-fade()`, by its key, once every image it names has
   *  come or failed. */
  fadePainter: FadePainter | null = null;
  private readonly _fades = new Map<string, FadedImage>();

  private _faded(
    key: string,
    fade: CrossFade,
    stored: boolean,
  ): FadedImage | null {
    if (!this.fadePainter || this.state(key) !== 'ready') return null;
    const kept = stored ? `${key}|stored` : key;
    let faded = this._fades.get(kept);
    if (!faded) {
      const sources = fade.parts.map(({ image }) =>
        typeof image === 'string'
          ? { url: image, density: 1 }
          : image && 'url' in image
            ? image
            : null,
      );
      faded = new FadedImage(
        fade,
        sources.map((of) => of && this.image(of.url, stored)),
        sources.map((of) => {
          const size = of && this.imageSize(of.url, stored);
          return size && atDensity(size, of.density);
        }),
        this.fadePainter,
      );
      if (this._fades.size >= 64) this._fades.clear();
      this._fades.set(kept, faded);
    }
    return faded;
  }

  /** A loaded image, for the paint pass: `stored` as its file has it,
   *  without the turn its EXIF orientation asks for, which is what
   *  `image-orientation: none` draws (CSS Images 3, 5.3) — but for one of
   *  another origin's (`_opaque`). */
  image(url: string, stored = false): unknown | null {
    if (!url) return null;
    const fade = fadeOf(url);
    if (fade) return this._faded(url, fade, stored);
    const entry = this._entries.get(this._key(url));
    if (entry?.state !== 'ready') return null;
    const image = entry.image ?? null;
    return stored &&
      image &&
      (entry.orientation ?? 1) > 1 &&
      !this._opaque(entry)
      ? asStored(image, entry.orientation!)
      : image;
  }

  /**
   * Whether an image is another origin's that no CORS let through: drawn as
   * its EXIF orientation turns it whatever `image-orientation` says (CSS
   * Images 3, 5.3), since how it is stored is no business of a page that
   * may not read it. By the type its response was given where it has one,
   * else by every address its way went through, as a canvas is tainted by
   * it (`DomHost._imageClean`): a `data:` and a `blob:` URL are the page's.
   */
  private _opaque(entry: Entry): boolean {
    const response = entry.response;
    if (!response) return false;
    if (response.type) return response.type === 'opaque';
    return ![...(response.through ?? []), response.url].every(
      (url) => /^(?:data|blob):/i.test(url) || this._own(url),
    );
  }

  /**
   * Whether a loaded resource is this document's to read: of its origin by
   * every address its way went through, or let through by CORS, or by a
   * service worker's answer of a type that says so (`_opaque`). An SVG
   * document a drawing names an element of by a `url()` is used only where
   * it is, as browsers load one only from the page's origin or with CORS.
   */
  readable(url: string): boolean {
    if (!url) return false;
    const entry = this._entries.get(this._key(url));
    // one nothing says the origin of is another's
    return entry?.state === 'ready' && !!entry.response && !this._opaque(entry);
  }

  /** Where a loaded image's response came from, and its type where known:
   *  what a canvas it is drawn on is tainted by (`ImageResponse`). */
  response(url: string): ImageResponse | null {
    if (!url) return null;
    const entry = this._entries.get(this._key(url));
    return entry?.state === 'ready' ? (entry.response ?? null) : null;
  }

  /** A loaded GIF of more than one frame, which the paint pass asks for
   *  the frame showing (`animated.ts`); null for any other image. */
  animation(url: string): AnimatedImage | null {
    if (!url) return null;
    const entry = this._entries.get(this._key(url));
    return entry?.state === 'ready' ? (entry.animation ?? null) : null;
  }

  /** Whether what a URL holds is a document, as the host said: an
   *  `<object>` of one is a frame. */
  holdsDocument(url: string): boolean {
    if (!url) return false;
    const entry = this._entries.get(this._key(url));
    return entry?.state === 'ready' && entry.document === true;
  }

  /**
   * An image's intrinsic size, for the box builder, once it is known: when
   * it is decoded, or before, from its header (`_decoding`), while its
   * pixels are still on their way and `image` answers null. Null while
   * neither has said, and for one that failed.
   */
  imageSize(url: string, stored = false): IntrinsicSize | null {
    if (!url) return null;
    const fade = fadeOf(url);
    if (fade) return this._faded(url, fade, stored)?.intrinsics ?? null;
    const entry = this._entries.get(this._key(url));
    const size =
      entry && entry.state !== 'failed' && entry.size
        ? atDensity(entry.size, entry.contentDpr ?? 1)
        : null;
    // on its side as stored, an image is as wide as it is tall turned
    return stored &&
      size &&
      (entry!.orientation ?? 1) >= 5 &&
      !this._opaque(entry!)
      ? {
          width: size.height,
          height: size.width,
          ratio: size.ratio > 0 ? 1 / size.ratio : 0,
        }
      : size;
  }

  /** The density an image's response said it is at (`Content-DPR`), which
   *  its size is over already and which stands for the one it was chosen
   *  at; null where it said none. */
  contentDensity(url: string): number | null {
    return (url && this._entries.get(this._key(url))?.contentDpr) || null;
  }

  /** Whether only a `<link rel=preload>` has asked for a URL, and what it
   *  brought is taken by nothing yet: what takes it asks (`request`), and is
   *  held to the document's policies as it does. */
  preloaded(url: string): boolean {
    return !!this._entries.get(this._key(url))?.preload;
  }

  /** Where a resource is: asked for and on its way, arrived, failed — a
   *  host's decline among them — or never asked for, null. An image is
   *  `'pending'` until its pixels are in, whether or not its size is
   *  (`imageSize`): `'ready'` is what can be drawn. */
  state(url: string): 'pending' | 'ready' | 'failed' | null {
    if (!url) return null;
    const fade = fadeOf(url);
    if (fade) {
      const states = fadeUrls(fade).map((of) => this.state(of));
      if (states.includes('pending')) return 'pending';
      return states.includes(null) ? null : 'ready';
    }
    return this._entries.get(this._key(url))?.state ?? null;
  }

  /**
   * Ask what a `<video>`'s or an `<audio>`'s source plays, once per URL
   * and kind: what `media` answers from then on. An answer that is not of
   * the kind asked, a throw and a rejection are each the host declining.
   */
  requestMedia(
    kind: PlayerKind,
    url: string,
    type: string | undefined,
    element: Element,
  ): void {
    if (this._destroyed || !url) return;
    const key = this._key(url);
    const players = this._players[kind] as Map<string, MediaAnswer>;
    if (players.has(key)) return;
    players.set(key, 'pending');
    const settle = (result: ResourceResult | null, late: boolean) => {
      if (this._destroyed || players.get(key) !== 'pending') return;
      players.set(key, playable(kind, result) ? result : 'failed');
      if (late) this._changed(kind, false);
    };
    let answer: Promise<ResourceResult | null> | ResourceResult | null;
    try {
      answer = this._ask({
        url: key,
        kind,
        ...(type && { type }),
        element,
      });
    } catch {
      settle(null, false);
      return;
    }
    if (isPromise(answer)) {
      answer.then(
        (result) => settle(result, true),
        () => settle(null, true),
      );
      return;
    }
    settle(answer, false);
  }

  /** What a video or an audio URL plays, where it was asked about: what
   *  the host answered, `'pending'` until it has, `'failed'` where it
   *  declined or the player it was handed to could not play it. */
  media<K extends PlayerKind>(
    kind: K,
    url: string,
  ): MediaAnswer<K> | undefined {
    if (!url) return undefined;
    return this._players[kind].get(this._key(url)) as MediaAnswer<K>;
  }

  /** A source the player could not play — a format it has no decoder for,
   *  a URL that did not answer: the element goes on to its next source. */
  failMedia(kind: PlayerKind, url: string): void {
    const key = this._key(url);
    const players = this._players[kind] as Map<string, MediaAnswer>;
    if (players.has(key)) players.set(key, 'failed');
  }

  /** Where `url` is kept: the document's base resolves it. */
  keyOf(url: string): string {
    return this._key(url);
  }

  destroy(): void {
    this._destroyed = true;
    for (const entry of this._entries.values()) entry.animation?.destroy();
    this._entries.clear();
    this._players.video.clear();
    this._players.audio.clear();
  }
}

/** The density a response says its image is at (Client Hints, `Content-DPR`):
 *  its last value, where that is a number past 0. */
function contentDprOf(
  headers: readonly (readonly [string, string])[] | undefined,
): number | undefined {
  let last: string | undefined;
  for (const [name, value] of headers ?? []) {
    if (name.toLowerCase() === 'content-dpr') last = value;
  }
  const text = last?.split(',').pop()!.trim() ?? '';
  const density = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : 0;
  return density > 0 ? density : undefined;
}

/** Whether a header's size is the one the pixels came to. */
function sameSize(
  header: IntrinsicSize,
  size: IntrinsicSize | undefined,
): boolean {
  return size?.width === header.width && size.height === header.height;
}

/**
 * A raster image's natural size, from its pixels `width` by `height` as
 * decoded: at the density its EXIF says, where that holds
 * (`densityCorrected`), else its pixels'. The density is the file's, so it
 * is worked out on the pixels as stored and turned as they are by the
 * orientation (`Entry.orientation`): a quarter turn swaps the two.
 */
function naturalSize(
  entry: Entry,
  width: number,
  height: number,
): IntrinsicSize {
  const side = (entry.orientation ?? 1) >= 5;
  const stored = densityCorrected(
    side ? height : width,
    side ? width : height,
    entry.density ?? null,
  );
  if (!stored) return rasterSize(width, height);
  return side
    ? rasterSize(stored.height, stored.width)
    : rasterSize(stored.width, stored.height);
}

/** A raster image's size: both dimensions, and their ratio. */
/** How deep an SVG image's images are drawn from images of their own
 *  (`_nestedImages`): enough for a page's, and an end to one that names
 *  itself. */
const NESTED_DEPTH = 8;

function rasterSize(width: number, height: number): IntrinsicSize {
  return {
    width,
    height,
    ratio: width > 0 && height > 0 ? width / height : 0,
  };
}

/** Whether a host's answer is something a `<video>`, or an `<audio>`,
 *  plays. */
function playable(
  kind: PlayerKind,
  result: ResourceResult | null,
): result is VideoSource | AudioSource {
  if (result?.kind !== kind) return false;
  if ('frames' in result) return result.frames != null;
  return typeof result.src === 'string' && result.src !== '';
}

function isPromise<T>(value: unknown): value is Promise<T> {
  return typeof (value as Promise<T> | null)?.then === 'function';
}

/** ntk's `Image`, from straight RGBA. */
const makeImage = (rgba: {
  width: number;
  height: number;
  data: Uint8Array;
}): ImageLike =>
  new (ntk.Image as unknown as new (rgba: unknown) => ImageLike)(rgba);

/**
 * A GIF of more than one frame, an animated WebP, an animated PNG or an
 * animated JPEG XL, played as `animated.ts` plays one; null for anything
 * else, which `decodeImage` reads. All but the GIF are a promise, since
 * their frames are decoded by image-in-browser, which is loaded the first time one arrives — as core
 * loads it for a still WebP, and for the same reason: evaluating it takes
 * some 140 ms that a document with none should not pay.
 */
function animatedImage(
  bytes: Uint8Array,
): AnimatedImage | Promise<AnimatedImage> | null {
  try {
    const gif = readGif(bytes);
    if (gif) {
      return gif.frames.length > 1
        ? new AnimatedImage(gifAnimation(gif), makeImage)
        : null;
    }
    const apng = readApng(bytes);
    if (apng) {
      return pngStills().then(
        (decode) => new AnimatedImage(apngAnimation(apng, decode), makeImage),
      );
    }
    if (isJxl(bytes)) {
      if (!readJxlHeader(bytes)?.ticks) return null;
      return jxlAnimation(bytes).then(
        (source) => new AnimatedImage(source, makeImage),
      );
    }
    const webp = readAnimatedWebP(bytes);
    if (!webp) return null;
    return webpStills().then(
      (decode) => new AnimatedImage(webpAnimation(webp, decode), makeImage),
    );
  } catch {
    return null;
  }
}

/**
 * Decode image bytes: a GIF here, its one frame (`gif.ts`) handed to ntk's
 * `Image` as the RGBA it takes; anything else through `decodeImageBytes`,
 * core's decoder ladder, the one `<image>` reads bytes with. So an image
 * shows in a document exactly when it would show in an `<image>`: PNG and
 * JPEG, WebP, and under Bun every format `Bun.Image` reads, decoded off the
 * JavaScript thread. A WebP, and under Bun everything, lands a moment
 * later as a promise, which `_settle` waits for as it waits for a host's —
 * and under Node so does a PNG or a JPEG long enough to be decoded on a
 * worker (`offThread`).
 * Bytes no decoder here reads throw, or reject, and the image is a failed
 * one, framed as a declined image is.
 *
 * A GIF is read here and not by the ladder because the ladder reads none
 * under Node, and under Bun only its first frame (`animatedGif` plays the
 * rest). An animated WebP is the ladder's, and shows its first frame.
 *
 * ntk's own `decodeImage`, which this used before core had the ladder, is
 * PNG and JPEG alone. A host that would rather decode images itself hands
 * back `{ image, width, height }` and never reaches this.
 */
function decodeImage(bytes: Uint8Array): ImageLike | Promise<ImageLike> | null {
  try {
    const gif = readGif(bytes);
    if (gif) {
      const canvas = new GifCanvas(gif);
      return makeImage({
        width: gif.width,
        height: gif.height,
        data: canvas.at(0),
      });
    }
    // a JPEG XL, its colours made sRGB's as it is read (`jxl-image.ts`)
    if (isJxl(bytes)) {
      return decodeJxl(bytes).then((pixels) => {
        const image = makeImage(pixels);
        if (pixels.wide) setWide(image, pixels.wide);
        return image;
      });
    }
    // a BMP, which the ladder reads only under Bun (`bmp.ts`)
    const bmp = decodeBmp(bytes);
    if (bmp) return makeImage(bmp);
    // a Windows icon, the largest of its images (`ico.ts`)
    const icon = decodeIco(bytes);
    if (icon) return 'png' in icon ? decodeImage(icon.png) : makeImage(icon);
    if (!isPng(bytes)) return imageDecoder.decode(bytes);
    // a PNG as a browser's decoder reads it (`keyMasked`); and one the
    // ladder refuses is read again with its CRCs mended, which no browser
    // checks (`crcsMended`), and drawn as far as its data goes, as a
    // browser draws one still arriving (`png-partial.ts`)
    const read = keyMasked(bytes);
    let decoded: ImageLike | Promise<ImageLike>;
    try {
      decoded = imageDecoder.decode(read);
    } catch {
      return mendedPng(read);
    }
    return isPromise<ImageLike>(decoded)
      ? decoded.catch(() => mendedPng(read))
      : decoded;
  } catch {
    return null;
  }
}

let syncFlush: Promise<PartialInflate | null> | null = null;

/** node's inflate with a sync flush, which hands over what a stream that
 *  ends early holds, or null where there is none. The specifier is a
 *  variable for the reason `woff2.ts` gives. */
function partialInflate(): Promise<PartialInflate | null> {
  syncFlush ??= (async () => {
    try {
      const specifier = 'node:zlib';
      const zlib = (await import(/* @vite-ignore */ specifier)) as {
        inflateSync?(
          data: Uint8Array,
          options: { finishFlush: number; maxOutputLength: number },
        ): Uint8Array;
        constants?: { Z_SYNC_FLUSH?: number };
      };
      const inflate = zlib.inflateSync;
      const flush = zlib.constants?.Z_SYNC_FLUSH ?? 2;
      return typeof inflate === 'function'
        ? (data) =>
            inflate(data, { finishFlush: flush, maxOutputLength: 1 << 28 })
        : null;
    } catch {
      return null;
    }
  })();
  return syncFlush;
}

/** A PNG the ladder refused, read again where a chunk's CRC was wrong,
 *  and otherwise as far as its data goes (`partialPng`). */
async function mendedPng(bytes: Uint8Array): Promise<ImageLike> {
  const mended = crcsMended(bytes);
  if (mended) {
    try {
      return await imageDecoder.decode(mended);
    } catch {
      return partialPng(mended);
    }
  }
  return partialPng(bytes);
}

/** A PNG cut short, as far as its data goes; rejects where there is no
 *  header to draw it by, or no inflater. */
async function partialPng(bytes: Uint8Array): Promise<ImageLike> {
  const inflate = await partialInflate();
  const rgba = inflate ? decodePartialPng(bytes, inflate) : null;
  if (!rgba) throw new Error('not a PNG this can read');
  return makeImage(rgba);
}

/**
 * What decodes an image's bytes that are not a GIF: core's ladder, off the
 * JavaScript thread (react-x11#1004) — a document waits for a promise
 * anyway, and its photographs held the thread for half of the Guardian's
 * load. An object of its own, as the clocks are, so that a test can hold a
 * decode and see what is laid out and drawn before it lands.
 */
export const imageDecoder = {
  decode(bytes: Uint8Array): ImageLike | Promise<ImageLike> {
    return ntk.decodeImageBytes(bytes, { offThread: true });
  },
};

/** A decoded image as its file stores it, by the image as its EXIF
 *  orientation turned it: made once an image. */
const AS_STORED = new WeakMap<object, unknown>();

/** A decoded image's pixels in Display P3, on the image, where its file
 *  tagged colours past sRGB that making them sRGB's clipped (`toSrgb`):
 *  what a display-p3 canvas draws it from. None for any other image, which
 *  the sRGB pixels say all of. A registered symbol and not a `WeakMap`:
 *  this module is evaluated twice in a process that runs a page's scripts,
 *  and the image one copy decodes is read through the other. */
const WIDE = Symbol.for('@react-x11/components/html wide pixels');

function setWide(image: unknown, wide: Uint8ClampedArray): void {
  try {
    Object.defineProperty(image as object, WIDE, {
      value: wide,
      configurable: true,
    });
  } catch {}
}

/** What `setWide` put on an image, by the image as decoded. */
export function wideOf(image: unknown): Uint8ClampedArray | null {
  return image && typeof image === 'object'
    ? ((image as { [WIDE]?: Uint8ClampedArray })[WIDE] ?? null)
    : null;
}

/** RGBA moved pixel by pixel to `places`, or to the places they come from
 *  where `back`. */
function placed(
  from: Uint8Array | Uint8ClampedArray,
  places: Uint32Array,
  back: boolean,
): Uint8ClampedArray {
  const stored = new Uint32Array(from.buffer, from.byteOffset, places.length);
  const data = new Uint8ClampedArray(from.length);
  const pixels = new Uint32Array(data.buffer);
  if (back)
    for (let i = 0; i < places.length; i += 1) pixels[i] = stored[places[i]];
  else for (let i = 0; i < places.length; i += 1) pixels[places[i]] = stored[i];
  return data;
}

/** An image's pixels, where they are ours to read: a native image's are
 *  not. */
interface Raster {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
  constructor: new (rgba: {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }) => unknown;
}

function rasterOf(image: unknown): Raster | null {
  const raster = image as Partial<Raster> | null;
  if (!raster || typeof raster !== 'object') return null;
  const { width, height, data } = raster;
  if (!width || !height || !data || data.length !== width * height * 4) {
    return null;
  }
  return raster as Raster;
}

/**
 * Where each pixel of an image `width` by `height` as its file stores it is
 * in the image as its EXIF `orientation` turns it, by index (EXIF 2.32,
 * 4.6.4, Orientation). The turned image is on its side for the four turns
 * by a quarter.
 */
function turnedPlaces(
  orientation: number,
  width: number,
  height: number,
): Uint32Array {
  const across = orientation >= 5 ? height : width;
  const places = new Uint32Array(width * height);
  for (let v = 0; v < height; v += 1) {
    for (let u = 0; u < width; u += 1) {
      let x = u;
      let y = v;
      switch (orientation) {
        case 2:
          x = width - 1 - u;
          break;
        case 3:
          x = width - 1 - u;
          y = height - 1 - v;
          break;
        case 4:
          y = height - 1 - v;
          break;
        case 5:
          x = v;
          y = u;
          break;
        case 6:
          x = height - 1 - v;
          y = u;
          break;
        case 7:
          x = height - 1 - v;
          y = width - 1 - u;
          break;
        case 8:
          x = v;
          y = width - 1 - u;
          break;
      }
      places[v * width + u] = y * across + x;
    }
  }
  return places;
}

/**
 * A decoded image with the turn its EXIF `orientation` gave it taken back:
 * the pixels as the file stores them, which `image-orientation: none`
 * draws. The image itself where its pixels are not ours to read.
 */
function asStored(image: unknown, orientation: number): unknown {
  const raster = rasterOf(image);
  if (!raster) return image;
  let out = AS_STORED.get(raster);
  if (out !== undefined) return out;
  const side = orientation >= 5;
  const width = side ? raster.height : raster.width;
  const height = side ? raster.width : raster.height;
  const places = turnedPlaces(orientation, width, height);
  const data = placed(raster.data, places, true);
  try {
    out = new raster.constructor({ width, height, data });
  } catch {
    out = image;
  }
  const wide = wideOf(raster);
  if (wide && out !== image) setWide(out, placed(wide, places, true));
  AS_STORED.set(raster, out);
  return out;
}

/**
 * A decoded image whose samples are made sRGB's by the ICC profile its file
 * embeds (`icc.ts`), in place, as it lands: a JPEG's at once, and a PNG's
 * once its `iCCP` is inflated, which makes the decode a promise. The image
 * as decoded where its file has no profile, names a `cICP` (`inSrgb`), or
 * has one that comes to sRGB.
 */
function profiled(
  decoded: ImageLike | Promise<ImageLike> | null,
  bytes: Uint8Array,
  space: 'display-p3' | null,
): ImageLike | Promise<ImageLike> | null {
  if (!decoded || space) return decoded;
  const apply = (image: ImageLike, t: ColourTransform | null): ImageLike => {
    const raster = t ? rasterOf(image) : null;
    const wide = raster ? toSrgb(raster.data, t!, true) : null;
    if (wide) setWide(image, wide);
    return image;
  };
  const jpeg = jpegProfile(bytes);
  if (jpeg) {
    const t = profileTransform(jpeg);
    if (!t) return decoded;
    return isPromise(decoded)
      ? decoded.then((i) => apply(i, t))
      : apply(decoded, t);
  }
  const compressed = pngProfile(bytes);
  if (!compressed) {
    const t = pngGamma(bytes);
    if (!t) return decoded;
    return isPromise(decoded)
      ? decoded.then((i) => apply(i, t))
      : apply(decoded, t);
  }
  return (async () => {
    const image = await decoded;
    const inflate = await partialInflate();
    let t: ColourTransform | null = null;
    try {
      t = inflate ? profileTransform(inflate(compressed)) : null;
    } catch {
      t = null;
    }
    return apply(image, t);
  })();
}

/** A decoded image's samples made sRGB's where its file names another
 *  space (`png-colour.ts`), in place: the image was made for this. */
function inSrgb(image: ImageLike, space: 'display-p3' | null): ImageLike {
  const raster = space ? rasterOf(image) : null;
  const wide = raster ? p3ToSrgb(raster.data, true) : null;
  if (wide) setWide(image, wide);
  return image;
}

/**
 * A decoded image turned as its EXIF `orientation` says, where the decoder
 * left it as stored: a PNG's, whose `eXIf` chunk no decoder here reads. The
 * image as decoded is the one `asStored` then answers with. The image
 * itself where its pixels are not ours to read.
 */
function turnedBy(image: ImageLike, orientation: number): ImageLike {
  const raster = rasterOf(image);
  if (!raster || !(orientation > 1)) return image;
  const { width, height } = raster;
  const places = turnedPlaces(orientation, width, height);
  const data = placed(raster.data, places, false);
  const side = orientation >= 5;
  try {
    const out = new raster.constructor({
      width: side ? height : width,
      height: side ? width : height,
      data,
    }) as ImageLike;
    const wide = wideOf(raster);
    if (wide) setWide(out, placed(wide, places, false));
    AS_STORED.set(out as object, image);
    return out;
  } catch {
    return image;
  }
}

/** What a `zTXt` chunk that holds EXIF is named. */
const RAW_EXIF = 'Raw profile type exif\0\0';

/**
 * The EXIF in a PNG's `zTXt` chunk, as ImageMagick wrote it before PNG had a
 * chunk for it: a name, its length and its bytes in hex, all compressed
 * (WPT's `image-orientation-exif-png`). Null for any other text, and where
 * the runtime has no zlib to read it with at once.
 */
function rawExif(data: Uint8Array): Uint8Array | null {
  const named = String.fromCharCode(...data.subarray(0, RAW_EXIF.length));
  if (named !== RAW_EXIF) return null;
  const { process } = globalThis as unknown as {
    process?: {
      getBuiltinModule?(name: string): {
        inflateSync(
          data: Uint8Array,
          options: { maxOutputLength: number },
        ): Uint8Array;
      };
    };
  };
  try {
    const text = process!.getBuiltinModule!('node:zlib').inflateSync(
      data.subarray(RAW_EXIF.length),
      { maxOutputLength: 1 << 20 },
    );
    let written = '';
    for (const byte of text) written += String.fromCharCode(byte);
    const [, hex] = /^\s*\w+\s+\d+\s([\da-f\s]+)$/i.exec(written) ?? [];
    const digits = hex?.replace(/\s+/g, '').replace(/^457869660000/, '');
    if (!digits) return null;
    return Uint8Array.from(digits.match(/../g) ?? [], (d) => parseInt(d, 16));
  } catch {
    return null;
  }
}

/**
 * A PNG's EXIF Orientation, by its `eXIf` chunk, or the text one older tools
 * wrote it in (`rawExif`), where that comes before its
 * image data; one after it is ignored, as CSS Images 3 has metadata that
 * follows an image's data ignored and as Chrome, Firefox and Safari do
 * (WPT's `image-orientation-exif-png-2`). 1 where it says none.
 */
function pngOrientation(bytes: Uint8Array): number {
  if (!exifOrientation || !isPng(bytes)) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'IDAT' || type === 'IEND') return 1;
    if (type === 'eXIf' || type === 'zTXt') {
      if (at + 8 + length > bytes.length) return 1;
      const data = bytes.subarray(at + 8, at + 8 + length);
      const exif = type === 'eXIf' ? data : rawExif(data);
      if (exif) {
        if (exif.length > 0xfff0) return 1;
        // as a JPEG carries one, in an APP1 segment, which is what ntk reads
        const size = exif.length + 8;
        const jpeg = new Uint8Array(6 + size);
        jpeg.set([0xff, 0xd8, 0xff, 0xe1, size >> 8, size & 255]);
        jpeg.set([0x45, 0x78, 0x69, 0x66, 0, 0], 6);
        jpeg.set(exif, 12);
        jpeg.set([0xff, 0xd9], 4 + size);
        const orientation = exifOrientation(jpeg);
        return orientation >= 1 && orientation <= 8 ? orientation : 1;
      }
    }
    at += 12 + length;
  }
  return 1;
}

/**
 * ntk's reading of a JPEG's EXIF Orientation, which its decoder turns the
 * pixels by, so that a size read from the header is the decoded one. ntk
 * exports it and `react-x11/ntk` carries it (`export *`), but core's
 * `ntk.d.ts` does not declare it, so it is read structurally; absent, a
 * JPEG's header size is as stored, and a decode that turned it relays out.
 */
const exifOrientation = (
  ntk as unknown as { exifOrientation?: (bytes: Uint8Array) => number }
).exifOrientation;

/**
 * What a page may know of where an image a host answered came from (Fetch's
 * response tainting): null where it was asked for by CORS and may not be had
 * at all, a load that failed. A type the host said is believed, and an opaque
 * one is no answer to a CORS request (Service Workers' "handle fetch"). A
 * CORS request answered from another origin is held to its headers; one
 * whose host said none could not be held to anything, and is drawn, and
 * taints.
 */
function responseOf(
  key: string,
  cors: ResourceCors | undefined,
  result: ImageOrigin,
  /** Whether an address is the document's own: a file's or a relative one's
   *  says no origin a CORS request could be held to. */
  own: (url: string) => boolean,
): ImageResponse | null {
  const url = result.url || corsOfKey(key).url;
  if (result.type) {
    return result.type === 'opaque' && cors ? null : { url, type: result.type };
  }
  if (!cors) {
    return result.redirects?.length
      ? { url, through: result.redirects }
      : { url };
  }
  if (
    /^(?:data|blob):/i.test(url) ||
    (cors.origin !== 'null' && originOf(url) === cors.origin)
  ) {
    return { url, type: 'basic' };
  }
  if (!result.headers) {
    const mine = [...(result.redirects ?? []), url].every(own);
    return { url, type: mine ? 'basic' : 'opaque' };
  }
  const credentials = cors.mode === 'use-credentials' ? 'include' : 'omit';
  return corsAllows(result.headers, credentials, cors.origin)
    ? { url, type: 'cors' }
    : null;
}

/** A URL's fragment, decoded, or '' where it has none. */
function fragmentOf(url: string): string {
  const hash = url.indexOf('#');
  if (hash < 0) return '';
  // less its fragment directive, which is taken off before it is decoded
  const { fragment } = splitFragment(url.slice(hash + 1));
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}
