// `<video>`: where a player goes, and what it plays.
//
// A video in a document is **not drawn here**, any more than a form control
// is. It is core's `<video>` (react-x11 2.33.0), mounted beside the element
// at the rectangle layout gave the video's content box — the posture
// `controls.ts` set for a control, and for the same reason: a drawn video is
// a picture of a video. Core's element plays a `src` with the platform's
// player where there is one (AVFoundation on macOS), shows frames a host
// decodes on every backend, goes on a layer of its own on macOS when nothing
// is over it, and is drawn into the window when something is. None of that
// is this component's to write again (core's `docs/architecture/video.md`,
// 8.2).
//
// The document still lays the box out and paints what it always painted —
// its background, its border and its poster — and the player goes over the
// poster: transparent until it has a frame, and then the picture. Its size
// becomes the video's once the player knows it (`HtmlViewNode.mediaLoaded`),
// so the poster under a playing video is drawn at the picture's ratio,
// exactly under it.
//
// What decides whether a player is mounted at all is what a sibling mounted
// over the document can and cannot be:
//
//  - **What the document paints after the video is painted over it
//    again.** A player is above the whole document, so a caption laid
//    across a video, a play button in its corner or a gradient on top of a
//    hero would be hidden under it. A few such boxes (`MAX_COVERS`), with
//    the layers in them (`MAX_COVER_LAYERS` in all), each where a
//    rectangle stands for what clips it, are painted a second time, over
//    the player, by a sibling mounted after it, as the document paints
//    them — through their own matrix, opacity and filter (`coversOf`,
//    `HtmlViewNode.paintCovers`, `paintCover`). What is painted after a
//    video in a box's flow is what is painted after the box
//    (`coverersOver`), and what that flow paints over it is no box to paint
//    again. A video with any other over it stays its poster (`crowded`
//    where its place in the paint order cannot be told) — the test a
//    sprite's layer is held to (`sprites.ts`). What is asked of a box is
//    what it draws there, and not how far it reaches (`inkMeets`): GitHub
//    lays an empty box over its hero's video, and its header holds a menu,
//    hidden, that reaches as far.
//  - **A box fixed to the viewport is asked about as the pane scrolls**,
//    and at each paint, since a fade changes what it draws and lays nothing
//    out. A solid band that comes over a playing video, a header, cuts the
//    player where it reaches it (`cutByFixed`). What lets the video show,
//    or stands in its middle, is painted over the player again, where it can
//    be (`moversOf`): YouTube's embed fixes its controls over the whole
//    player, translucent, and they fade in over the video. Each such box has
//    a canvas of its own, its size, which core moves with it in the pass a
//    scroll runs (`MOVES_COVER`), so it is over the video in the frame the
//    scroll paints. One that cannot be hides the player, the poster drawn
//    there in the meantime and the video playing on. An embedded element's
//    are painted on one canvas instead, placed as the rect is told
//    (`fixedCoversOf`).
//    A sticky box the viewport holds (`VIEWPORT_STICKY`), which the pane's
//    scroll moves over the document as it moves a fixed one, cuts a player
//    where it is an opaque band held at the top or the bottom (`heldBands`),
//    and else is painted over it on a canvas of its own, as a fixed one is.
//    It cuts what is mounted for an embedded element as a fixed box does:
//    joshwcomeau.com's
//    header is one, and a playground's frame that scrolled up under it was
//    mounted nowhere. What is mounted for an element in such a box goes
//    with it, in the pass a scroll runs (`MediaRect.held`).
//  - **A video in a box fixed to the viewport plays where the viewport
//    is** (`MediaRect.atViewport`), its player in a box core keeps there,
//    as a frame's mount is. What the document paints over it is painted
//    over the player again as for any video, the boxes fixed to the
//    viewport among them, all of it laid out with the video at the
//    document's top: m.youtube.com keeps its player in a fixed box and
//    lays its controls over it there. What the document scrolls under it
//    cannot be one, and a video with one over it keeps its poster.
//  - **What a rectangle cannot follow keeps the poster**: a transform that
//    turns, skews, flips or scales one way more than the other, a
//    `clip-path` or a mask on the video or around it, and corners of its
//    own, or of a box around it that cuts it, that are not all one
//    circle. A scale the same both ways and a move is
//    a rectangle still (`zoomBetween`): the box and its clips are placed
//    where the matrices draw them, and an embedded element's mount is
//    told the factor (`EmbeddedRect.zoom`) — a slide deck scales its stage
//    to fit the window, and an `<iframe>` on a slide is drawn at the
//    slide's scale.
//
// Nothing is fetched here either. Each source is the host's to answer
// (`ResourceRequest.kind: 'video'`): with a `src` the platform's player
// opens itself, with a `VideoFrames` sink it feeds, or with `null`, which
// keeps the poster. A source the player then fails on is the next one's
// turn, as HTML's `<source>` list goes.
import type { Element } from 'domhandler';

import { covers, passedOver, shownBy } from './controls.js';
import { attr, isElement, showsMediaControls, tagOf } from './dom.js';
import { inertTest } from './focus.js';
import type { ComputedStyle } from './css/style.js';
import { CONTAIN_SIZE, masked } from './css/style.js';
import {
  heldBack,
  heldSet,
  heldShift,
  placedMatrix,
  VIEWPORT_STICKY,
} from './layout/block.js';
import type { Box, BoxTree } from './layout/boxes.js';
import { layerMarks, pastClamp } from './layout/boxes.js';
import { containmentApplies, DRAWING_FRAMES } from './layout/boxes.js';
import { framed, frameOf, heldOffPage, onPage } from './layout/writing.js';
import {
  clipFor,
  contentCorners,
  framedDrawingRect,
  coverersOver,
  drawnAtViewport,
  evenScaleOf,
  FIXED_BOXES,
  inkMeets,
  inkWithin,
  topLayerBoxes,
  NO_ZOOM,
  opaqueWithin,
  paintedAfter,
  paintOrderOf,
  planesAround,
  turnedBack,
  unzoomRect,
  scaleAround,
  zoomBetween,
  zoomRect,
} from './paint.js';
import type { Zoom } from './paint.js';
import type { AudioSource, VideoSource } from './resources.js';
import type { ShownSource } from './media-devices.js';

/** A `<video srcObject>`'s picture: its stream's first live video track's
 *  source, as the page's realm told it (`HtmlViewNode.showStream`). */
export interface StreamVideo {
  kind: 'video';
  stream: ShownSource;
}

/** A media element's `srcObject`'s sound: its stream's first live audio
 *  track's source. */
export interface StreamAudio {
  kind: 'audio';
  stream: ShownSource;
}
import { crowded } from './sprites.js';

type Rect = { x: number; y: number; width: number; height: number };

/** One source a `<video>` may play, as its markup gives it. */
export interface VideoCandidate {
  url: string;
  /** Its `<source type>`, where it says one. */
  type?: string;
}

/**
 * Where a player goes, in the element's own coordinate space. Inside the
 * engine (`mediaRectsOf`) device pixels like every box; what `onMedia`
 * reports is the same rect in logical pixels, because it becomes the style
 * of a node.
 */
export interface MediaRect {
  element: Element;
  /** What moves against the player as the pane scrolls and is painted over
   *  it again, each on a canvas of its own (`moversOf`). */
  movers?: Mover[];
  /** What plays: the host's answer for the source the element chose, or
   *  the stream its `srcObject` is (`HtmlViewNode.showStream`). */
  source: VideoSource | StreamVideo;
  /** Set where the pointer passes over the element (`passedOver`). */
  passedOver?: true;
  /** That source, as the document wrote it: what a failure is told by. */
  url: string;
  /** Set where the page hears what the player says — its time, its end, a
   *  failure — as it does of a sound's (`HtmlViewNode.videoEvent`): a
   *  `MediaSource` whose stream it plays as it is appended. */
  reports?: true;
  /** The video's content box, which the picture is fitted into. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** How the picture fits it: the element's `object-fit`, `contain` from
   *  the UA sheet. Placed in the middle whatever `object-position` says. */
  fit: ComputedStyle['objectFit'];
  /** The radius of the content box's corners, where they are rounded. */
  radius?: number;
  /**
   * The part of the document the video shows through, where that is not
   * all of its box: what the boxes that clip their overflow around it cut
   * it to, and the boxes fixed to the viewport the scroll has brought over
   * it. With no area, none of it shows, and it plays on unseen.
   */
  clip?: Rect;
  /** The radius of `clip`'s corners, where a box with round corners around
   *  the video is what cuts it. */
  clipRadius?: number;
  /**
   * Set where boxes fixed to the viewport, or sticky ones the viewport
   * holds, can cut the player: where its mount goes, as the document laid
   * it out, and whether it shows nothing for another reason. The mount cuts
   * itself in the pass a scroll runs (`CUT_AT_VIEWPORT`), where `clip` and
   * `hidden`, which say the same, are told a frame later.
   */
  cuts?: { port: Rect; hidden?: true };
  /** How opaque it is drawn, where that is less than 1: its own `opacity`
   *  times every ancestor's. */
  opacity?: number;
  /**
   * Set while a box fixed to the viewport reaches into the picture where
   * no rectangle can cut it out and it cannot be painted over the player
   * again: the player is not seen, and the poster under it shows.
   */
  hidden?: boolean;
  /**
   * Where the document paints over the player, in the same space as `x`:
   * around what of the boxes painted after the video reaches the part of
   * it that shows — a play button in its corner, the boxes fixed over it.
   * A sibling mounted after the player paints them there again
   * (`HtmlViewNode.paintCovers`).
   */
  over?: Rect;
  /**
   * Set on a video in a box fixed to the viewport: the rect, its `clip`
   * and its `over` are where layout put it, at the document's top, and the
   * player goes in a box core keeps where the viewport is (`AT_VIEWPORT`),
   * as what is mounted for a frame there does (`EmbeddedRect.atViewport`).
   * m.youtube.com keeps its player in a fixed box under its header.
   */
  atViewport?: true;
  /**
   * Set on a video in a sticky box the viewport keeps: the rect, its
   * `clip` and its `over` are where the flow has it, and the player goes
   * with the box (`ControlRect.held`).
   */
  held?: true;
  /** HTML's attributes, as the element has them — but `muted`, which is
   *  what a script set where one did (`MediaState`). */
  autoPlay: boolean;
  loop: boolean;
  muted: boolean;
  /** Whether it shows a bar of controls (`media-controls.ts`): the page
   *  asked for them, or runs no script. */
  controls: boolean;
  /** Which buttons the bar has, by `controlslist` and
   *  `disablepictureinpicture`. */
  fullscreen?: boolean;
  pictureInPicture?: boolean;
  /** An `<audio>`'s bar, which has no player of its own here
   *  (`sounds.ts`): `source` and `url` are empty. */
  audio?: true;
  /** Its element's used colour scheme, which an audio's bar is drawn in. */
  colorScheme?: 'light' | 'dark';
  /** What an assistive technology names it: `aria-label`, or `title`. */
  label?: string;
  /**
   * Whether it plays, where something said — a script's `play()` or
   * `pause()`, or a press on a video with `controls`. Left out, the player
   * plays it from the start where it has `autoplay`, and is still.
   */
  paused?: boolean;
  /** How loud and how fast, where a script set them. */
  volume?: number;
  playbackRate?: number;
  /** Where a script last sought to, in seconds, and how many times it has
   *  sought: a player is sought where the count moved. */
  seek?: { time: number; count: number };
  /** Where its stream's sound is heard, where a script chose
   *  (`MediaState.sinkId`). */
  sinkId?: string;
}

/**
 * What a page's script asked of a media element's player
 * (`HtmlHandle.setMediaState`): only the fields it set. `currentTime` is a
 * seek.
 */
export interface MediaState {
  paused?: boolean;
  muted?: boolean;
  volume?: number;
  playbackRate?: number;
  currentTime?: number;
  /** The `audiooutput` device a stream it plays is heard on, by its host
   *  id (`setSinkId`): the default where it is `''`. */
  sinkId?: string;
}

/** What is kept of what was asked of a media element's player: the fields
 *  of a `MediaRect` it sets over what the markup says. */
export type MediaAsked = Partial<
  Pick<
    MediaRect,
    'paused' | 'muted' | 'volume' | 'playbackRate' | 'seek' | 'sinkId'
  >
>;

/**
 * A player with no picture (`HtmlViewNode._publishSounds`): an `<audio>`
 * a page's script has played, in the document or out of it, and what it
 * plays. Nothing about where it is: it takes no room, and draws nothing.
 */
export interface Sound extends MediaAsked {
  element: Element;
  /** What plays: the host's answer for the source the element chose, or
   *  the stream its `srcObject` is. */
  source: AudioSource | StreamAudio;
  /** That source, as the document wrote it: what a failure is told by. */
  url: string;
  /** The same, resolved against the document's base: the page's
   *  `currentSrc`, which what the player says is told to the page by. */
  key: string;
  loop: boolean;
}

/** What a player says, as `<Html>` tells it on
 *  (`HtmlViewProps.onMediaEvent`): the item's length, how far it has got,
 *  its end, a failure, or that the player is no longer there. */
export type MediaEventKind = 'metadata' | 'time' | 'ended' | 'error' | 'gone';

/** Told what a player with no picture said: its element, its source
 *  resolved, what it said and a value as a string — the length, or the
 *  time, in seconds, or a failure's message. */
export type MediaEventHandler = (
  element: Element,
  src: string,
  kind: MediaEventKind,
  value: string,
) => void;

/** Whether two lists of sounds say the same: the same elements, in the
 *  same order, playing the same and told the same. */
export function sameSounds(a: Sound[], b: Sound[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.element !== y.element ||
      x.source !== y.source ||
      x.url !== y.url ||
      x.loop !== y.loop ||
      x.paused !== y.paused ||
      x.muted !== y.muted ||
      x.volume !== y.volume ||
      x.playbackRate !== y.playbackRate ||
      x.sinkId !== y.sinkId ||
      x.seek?.count !== y.seek?.count
    ) {
      return false;
    }
  }
  return true;
}

/** What was asked, `state` laid over `was`. */
export function askMedia(
  was: MediaAsked | undefined,
  state: MediaState,
): MediaAsked {
  const next: MediaAsked = { ...was };
  if (state.paused !== undefined) next.paused = state.paused;
  if (state.muted !== undefined) next.muted = state.muted;
  if (state.volume !== undefined) next.volume = state.volume;
  if (state.playbackRate !== undefined) next.playbackRate = state.playbackRate;
  if (state.sinkId !== undefined) next.sinkId = state.sinkId;
  if (state.currentTime !== undefined) {
    next.seek = {
      time: state.currentTime,
      count: (was?.seek?.count ?? 0) + 1,
    };
  }
  return next;
}

/**
 * The sources a `<video>` names, in the order it would try them: its `src`
 * alone where it has one — an empty one is none — and its `<source>`
 * children otherwise, but those whose `media` does not hold (`holds`; HTML
 * 4.8.11.5, the resource selection algorithm). GitHub's heroes name a
 * portrait recording for a phone and a landscape one for anything wider,
 * and a desktop window played the phone's.
 */
export function videoCandidates(
  el: Element,
  holds: (media: string) => boolean,
): VideoCandidate[] {
  const src = attr(el, 'src');
  if (src !== undefined) {
    const url = src.trim();
    return url ? [{ url }] : [];
  }
  const out: VideoCandidate[] = [];
  for (const child of el.children) {
    if (!isElement(child) || tagOf(child) !== 'source') continue;
    const url = (attr(child, 'src') ?? '').trim();
    if (!url) continue;
    const media = attr(child, 'media');
    if (media !== undefined && !holds(media)) continue;
    const type = attr(child, 'type')?.trim();
    out.push(type ? { url, type } : { url });
  }
  return out;
}

/** What a `<video>`'s choice of source is made from, as one string: its
 *  `src`, and each `<source>`'s `src`, `type` and `media`. */
export function videoSignature(el: Element): string {
  let out = attr(el, 'src') ?? '\u0000';
  for (const child of el.children) {
    if (!isElement(child) || tagOf(child) !== 'source') continue;
    out += `\u0001${attr(child, 'src') ?? ''}\u0002${attr(child, 'type') ?? ''}\u0002${attr(child, 'media') ?? '\u0000'}`;
  }
  return out;
}

/**
 * The players a laid-out document mounts: one for each `<video>` that has
 * a box, is visible, has a source the host answered (`sourceOf`), and that
 * a rectangle mounted over the document can show as the document would
 * show it. `scale` is the document's device pixels to a CSS one. The fixed
 * boxes are not asked about here, where they are turns on the scroll
 * (`cutByFixed`), but for a video fixed with them (`MediaRect.atViewport`),
 * which none of them moves against.
 */
export function mediaRectsOf(
  tree: BoxTree,
  scale: number,
  sourceOf: (el: Element) => {
    source: VideoSource | StreamVideo;
    url: string;
    reports?: boolean;
  } | null,
  /** Filled with what the document paints over each player (`coversOf`),
   *  by its element. */
  covers: Map<Element, Cover[]>,
  /** Whether a canvas's picture lets nothing behind it show. */
  opaque: (el: Element) => boolean = () => false,
): MediaRect[] {
  const out: MediaRect[] = [];
  framed.any = tree.vertical;
  const inert = inertTest();
  for (const box of tree.media) {
    if (skipsPicture(box)) continue;
    const over: Cover[] = [];
    const moved = { bands: [] as Box[], held: [] as Box[] };
    const placed = placementOf(
      tree,
      box,
      scale,
      over,
      true,
      opaque,
      null,
      false,
      moved,
    );
    if (!placed) continue;
    const el = placed.element;
    // asked last, and only of what can be mounted: a host is not asked for
    // a video nothing would show
    const chosen = sourceOf(el);
    if (!chosen) continue;
    const label = attr(el, 'aria-label') || attr(el, 'title');
    if (over.length) covers.set(el, over);
    // a picture is fitted into whatever rect it is given: what a scale
    // around it does is in the rect already
    const { zoom: _zoom, heldBy, ...at } = placed;
    const rect: MediaRect = {
      ...at,
      ...(over.length && { over: around(over.map((c) => c.rect)) }),
      source: chosen.source,
      url: chosen.url,
      ...(chosen.reports && { reports: true as const }),
      fit: box.style.objectFit,
      autoPlay: attr(el, 'autoplay') !== undefined,
      loop: attr(el, 'loop') !== undefined,
      muted: attr(el, 'muted') !== undefined,
      controls: showsMediaControls(el, 'video'),
      ...barButtons(el),
      ...(passedOver(box, inert) && { passedOver: true as const }),
      ...(label && { label }),
    };
    FIXED_OVER.set(rect, fixedOver(tree, box));
    if (moved.bands.length) HELD_OVER.set(rect, moved.bands);
    if (moved.held.length) HELD_MOVERS.set(rect, moved.held);
    if (heldBy) HELD_BY.set(rect, heldBy);
    out.push(rect);
  }
  return out;
}

/** The box in the top layer that `box` is or is in, or null. */
function topOf(box: Box): Box | null {
  for (let at: Box | null = box; at; at = at.parent) {
    if (at.topLayer) return at;
  }
  return null;
}

/** Which of a media element's buttons its page leaves in its bar. */
function barButtons(el: Element): {
  fullscreen: boolean;
  pictureInPicture: boolean;
} {
  const listed = (attr(el, 'controlslist') ?? '').toLowerCase().split(/\s+/);
  return {
    fullscreen: !listed.includes('nofullscreen'),
    pictureInPicture: attr(el, 'disablepictureinpicture') === undefined,
  };
}

/**
 * Where an `<audio>`'s bar goes, over the box the document draws it in, held
 * to what a player is (`placementOf`): one a sibling over the document cannot
 * stand for keeps the document's drawing, which a press still plays.
 */
export function audioBarsOf(
  tree: BoxTree,
  audio: readonly Box[],
  scale: number,
  covering: Map<Element, Cover[]>,
): MediaRect[] {
  const out: MediaRect[] = [];
  framed.any = tree.vertical;
  const inert = inertTest();
  for (const box of audio) {
    const over: Cover[] = [];
    const moved = { bands: [] as Box[], held: [] as Box[] };
    const placed = placementOf(
      tree,
      box,
      scale,
      over,
      true,
      null,
      null,
      false,
      moved,
    );
    // under something in the top layer, the document's drawing is what
    // belongs there: a bar mounted over it would be over that too
    if (!placed || over.some((cover) => topOf(cover.box))) continue;
    const el = placed.element;
    if (over.length) covering.set(el, over);
    const label = attr(el, 'aria-label') || attr(el, 'title');
    const { zoom: _zoom, heldBy, ...at } = placed;
    const rect: MediaRect = {
      ...at,
      ...(over.length && { over: around(over.map((c) => c.rect)) }),
      audio: true,
      source: { kind: 'video', src: '' },
      url: '',
      fit: 'contain',
      autoPlay: false,
      loop: false,
      muted: false,
      controls: true,
      fullscreen: false,
      pictureInPicture: false,
      ...(passedOver(box, inert) && { passedOver: true as const }),
      ...(label && { label }),
    };
    FIXED_OVER.set(rect, fixedOver(tree, box));
    if (moved.bands.length) HELD_OVER.set(rect, moved.bands);
    if (moved.held.length) HELD_MOVERS.set(rect, moved.held);
    if (heldBy) HELD_BY.set(rect, heldBy);
    out.push(rect);
  }
  return out;
}

/**
 * Where what a host mounts over an embedded element goes (`renderEmbedded`):
 * an `<iframe>`, a `<canvas>`, or an `<embed>` or an `<object>` showing no
 * image, each a box of its size that the document draws nothing in. Held to
 * what a player is (`placementOf`), since it is a sibling over the document
 * the same way.
 */
export interface EmbeddedRect {
  element: Element;
  /** Which embedded element it is. */
  kind: EmbeddedKind;
  /** Set where the pointer passes over the element (`passedOver`). */
  passedOver?: true;
  /** The used colour scheme of the element: a frame's document that is in
   *  another is on an opaque canvas of its own (CSS Color Adjust 1, 2.2). */
  colorScheme: 'light' | 'dark';
  /** The scheme a frame's document in it is told the reader prefers:
   *  `@media (prefers-color-scheme)` and a `color-scheme` naming both are
   *  answered by it (`HtmlViewNode.frameSchemeOf`). */
  preferredScheme: 'light' | 'dark';
  /** Its content box, which what is mounted fills. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** As a player's (`MediaRect`). */
  radius?: number;
  clip?: Rect;
  clipRadius?: number;
  cuts?: { port: Rect; hidden?: true };
  opacity?: number;
  hidden?: boolean;
  /**
   * Set while a view transition of the document holds the frame in its
   * pictures, which the transition draws over everything: what is mounted
   * shows nothing, and still takes the input that reaches the element, as
   * a browser's frames do under a transition's pseudo-elements. And on a
   * frame under a filter, which the document draws the picture of in its
   * box, through the filter (`embeddedRectsOf`'s `filtered`), or one no
   * mount can stand for (`unmountedOf`), `hidden` as well.
   */
  veiled?: true;
  /**
   * Set where the element is in a box fixed to the viewport: the rect is
   * where layout put it, at the document's top, and what is mounted goes in
   * a box core keeps where the viewport is (`AT_VIEWPORT`), as a widget's
   * does. A slide deck is fixed over the window.
   */
  atViewport?: true;
  /**
   * Set on an element in a sticky box the viewport keeps: the rect and its
   * `clip` are where the flow has it, and what is mounted goes with the box
   * (`ControlRect.held`), as far as the box is drawn to under a scale.
   */
  held?: true;
  /** Where the document paints over what is mounted, as a player's: a
   *  sibling after the mount paints it again, and a press there is the
   *  document's (`coversOf`). */
  over?: Rect;
  /**
   * The scale the element is drawn at, where the boxes around it, or the
   * element itself, are drawn through one — the same across as down, with
   * no turn or skew (`zoomBetween`). The rect is where it is drawn, so
   * what is mounted there is laid out at the rect's size over this and
   * drawn at this: core's `scale` on the box it is mounted in, which an
   * `<iframe>`'s document is laid out at its CSS size under.
   */
  zoom?: number;
}

export type EmbeddedKind = 'iframe' | 'canvas' | 'embed' | 'object';

/** The embedded elements a laid-out document mounts what a host gives
 *  over, as `mediaRectsOf` mounts players. */
export function embeddedRectsOf(
  tree: BoxTree,
  scale: number,
  /** Filled with what the document paints over each mount (`coversOf`), by
   *  its element. */
  covers: Map<Element, Cover[]>,
  /** The scheme the document in an element of that style is told the
   *  reader prefers (`EmbeddedRect.preferredScheme`). */
  preferred: (style: ComputedStyle) => 'light' | 'dark',
  /**
   * Where given, a frame its filters alone keep from being mounted is asked
   * about: `'picture'` mounts it veiled and has the document draw the
   * frame's document in its box, through the filters (`framePicture`), and
   * `'mount'` mounts it as though they were not there: a filter naming an
   * SVG `<filter>` on a frame whose document is of another origin, which
   * browsers leave off it. A frame no mount can stand for whatever its
   * filters are, drawn through a turn or cut by a path, is pictured
   * (`unmountedOf`). Each frame pictured is put in `pictured`.
   */
  filtered?: (box: Box) => 'picture' | 'mount' | null,
  pictured?: Set<Element>,
): EmbeddedRect[] {
  const out: EmbeddedRect[] = [];
  framed.any = tree.vertical;
  const inert = inertTest();
  for (const box of tree.embedded) {
    if (skipsPicture(box)) continue;
    const over: Cover[] = [];
    let placed = placementOf(tree, box, scale, null, true, null, over);
    let veiled = false;
    if (!placed && filtered && box.replaced === 'frame' && filteredOnly(box)) {
      let how = filtered(box);
      if (how === 'mount' && !referenceFilters(box)) how = 'picture';
      if (how) {
        over.length = 0;
        placed = placementOf(tree, box, scale, null, true, null, over, true);
        veiled = !!placed && how === 'picture';
      }
    }
    if (!placed && filtered) {
      over.length = 0;
      placed = unmountedOf(tree, box);
      veiled = !!placed;
    }
    if (!placed) continue;
    if (veiled) pictured?.add(placed.element);
    const { heldBy, ...at } = placed;
    if (over.length) covers.set(placed.element, over);
    const rect: EmbeddedRect = {
      ...at,
      ...(veiled && { veiled: true as const }),
      ...(over.length && { over: around(over.map((c) => c.rect)) }),
      // a frameset's frame is an `<iframe>` to what mounts it
      kind: tagOf(placed.element).replace(/^frame$/, 'iframe') as EmbeddedKind,
      preferredScheme: preferred(box.style),
      ...(passedOver(box, inert) && { passedOver: true as const }),
    };
    FIXED_OVER.set(rect, fixedOver(tree, box));
    HELD_OVER.set(rect, heldOver(tree, box));
    if (heldBy) HELD_BY.set(rect, heldBy);
    out.push(rect);
  }
  return out;
}

/** Whether `content-visibility: hidden` skips what a replaced element
 *  shows (CSS Containment 2, 4), so nothing is mounted over its box: its
 *  player, its frame's document, which goes on running unseen. */
function skipsPicture(box: Box): boolean {
  return box.style.skipsContents && containmentApplies(box, CONTAIN_SIZE);
}

/** What a scroll can bring over each laid-out rect: the boxes fixed to the
 *  viewport the document paints after its element (`fixedOver`), which the
 *  rect is cut by where the scroll has them (`cutByFixed`). */
export const FIXED_OVER = new WeakMap<EmbeddedRect | MediaRect, Box[]>();

/** And the sticky boxes the viewport holds that the document paints after
 *  each embedded element (`heldOver`), which its rect is cut by where the
 *  pane's scroll has put them (`cutByFixed`'s `held`). Of a player's, the
 *  bands alone (`heldBands`). */
export const HELD_OVER = new WeakMap<
  EmbeddedRect | MediaRect,
  readonly Box[]
>();

/**
 * Of the sticky boxes the viewport holds after a video, the headers and
 * footers that cut its player (`edgeBand`). The player is cut by one in the
 * scroll's own pass, as by a fixed one.
 */
function heldBands(tree: BoxTree, box: Box, shows: Rect): readonly Box[] {
  return heldOver(tree, box).filter((held) => edgeBand(held, shows));
}

/**
 * Whether a box is a header or a footer against what a video `shows`: at the
 * top or the bottom edge of the viewport, and opaque all across the picture,
 * so that wherever a scroll brings it over the player it takes a band off
 * one side of what shows. One further in could be in the middle of the
 * picture, where a cut would take the picture away, and one that lets the
 * video show through has to be painted over it.
 */
function edgeBand(box: Box, shows: Rect): boolean {
  const { top, bottom } = box.style;
  if (top !== 0 && bottom !== 0) return false;
  const band = {
    x: shows.x,
    y: box.boundsY,
    width: shows.width,
    height: box.boundsHeight,
  };
  return opaqueWithin(box, band).some((filled) => covers(filled, band));
}

/** Whether a box is a band, or in one and drawing nothing outside it: what
 *  a cut by the band leaves to the document. */
function withinBands(bands: readonly Box[], box: Box): boolean {
  return bands.some(
    (band) =>
      holds(band, box) &&
      box.boundsY >= band.boundsY - EDGE &&
      box.boundsY + box.boundsHeight <= band.boundsY + band.boundsHeight + EDGE,
  );
}

/** And the other held boxes painted over each player (`moversOf`). */
export const HELD_MOVERS = new WeakMap<MediaRect, readonly Box[]>();

/** How far the sticky boxes the viewport keeps hold each laid-out rect from
 *  where the flow has it (`heldShift`), for what is told of it to leave out
 *  once it has been cut where the boxes are now (`MediaRect.held`). */
export const HELD_BY = new WeakMap<
  EmbeddedRect | MediaRect,
  { x: number; y: number }
>();

/**
 * The boxes fixed to the viewport that the document paints after `box`: a
 * scroll can bring one over what is mounted for it, where one painted
 * before it is under it wherever the scroll has it. joshwcomeau.com's
 * floating like button is fixed beside its article, before a playground's
 * frame in the tree, so Chrome paints the frame over it; taken for a box
 * over the frame, inside its rect where no rectangle cuts it out, it hid
 * the frame whole. Where either's place in the paint order cannot be told
 * (`paintOrderOf`), or one is in the other's stacking context, it counts.
 */
function fixedOver(tree: BoxTree, box: Box): Box[] {
  const fixed = FIXED_BOXES.get(tree);
  if (!fixed?.length) return [];
  return paintedAfterOf(fixed, box);
}

/** The sticky boxes the viewport holds that the document paints after
 *  `box`, as `fixedOver` finds the fixed ones: but for one around it,
 *  which it is in and not under. */
function heldOver(tree: BoxTree, box: Box): readonly Box[] {
  const held = VIEWPORT_STICKY.get(tree);
  if (!held?.length) return NO_BOXES;
  const around = held.filter((h) => !holds(h, box));
  return around.length ? paintedAfterOf(around, box) : NO_BOXES;
}

/** Of `boxes`, those painted after `box`: each where either's place in the
 *  paint order cannot be told (`paintOrderOf`), or one is in the other's
 *  stacking context. */
export function paintedAfterOf(boxes: readonly Box[], box: Box): Box[] {
  const at = paintOrderOf(box);
  if (!at) return boxes.slice();
  return boxes.filter((f) => {
    const key = paintOrderOf(f);
    if (!key) return true;
    for (let i = 0; i < key.length && i < at.length; i += 1) {
      if (key[i] !== at[i]) return key[i] > at[i];
    }
    return true;
  });
}

/** Whether `outer` is `box` or a box around it. */
function holds(outer: Box, box: Box): boolean {
  for (let at: Box | null = box; at; at = at.parent) {
    if (at === outer) return true;
  }
  return false;
}

const NO_BOXES: readonly Box[] = [];

/**
 * A frame's document where no mount can stand for it (`placementOf`): drawn
 * through a turn, a skew or a perspective, cut by a path or a mask or to
 * corners of several radii, or under more than can be painted over it
 * again. The document draws its picture in its box, among what is around
 * it, where the frame was blank (WPT's transform-iframe-scroll-position,
 * 3d-scene-with-iframe-001). What draws the picture is the view mounted for
 * it, so it is mounted all the same, at the size the element has and
 * hidden: at the document's corner, cut to nothing, since a scroll pane
 * reaches as far as a box under it does and the element's own place may be
 * past what is drawn of it. It takes no input: a press on the picture is the
 * element's. Null for a canvas, which is drawn as an image is, and for a
 * frame nothing of shows.
 */
function unmountedOf(tree: BoxTree, box: Box): ReturnType<typeof placementOf> {
  const el = box.el;
  if (!el || box.replaced !== 'frame' || tagOf(el) === 'canvas') return null;
  if (box.style.visibility !== 'visible' || heldBack(tree, box)) return null;
  if (layerMarks.moved && pastClamp(box)) return null;
  const at = framedDrawingRect(box);
  const width = Math.round(at.w);
  const height = Math.round(at.h);
  if (!(width > 0 && height > 0)) return null;
  const zoom = box.style.effectiveZoom;
  return {
    element: el,
    colorScheme: box.style.colorScheme,
    x: 0,
    y: 0,
    width,
    height,
    clip: { x: 0, y: 0, width: 0, height: 0 },
    ...(zoom !== 1 && { zoom }),
    hidden: true,
  };
}

/**
 * Where a sibling over the document stands for a replaced box, in device
 * pixels: its content box, its corners, what the boxes around it cut it to,
 * and how faded it is. Null for one a rectangle mounted over the document
 * cannot show as the document would: invisible, set aside, drawn through a
 * matrix, cut to what is no rectangle, or with something the document
 * paints after it over it.
 */
function placementOf(
  tree: BoxTree,
  box: Box,
  scale: number,
  /** Where given, the boxes painted after it that reach its picture are
   *  painted over it again where they can be (`coversOf`), and pushed
   *  here; where not, they keep it from being mounted. */
  drawnOver: Cover[] | null = null,
  /** Whether one in a box fixed to the viewport is placed, at the viewport
   *  (`atViewport`), rather than refused: a frame's mount and a player,
   *  each in a box core keeps there. */
  fixed = false,
  /** Whether a canvas's picture lets nothing behind it show. */
  opaque: ((el: Element) => boolean) | null = null,
  /** Where given, what the document paints after an embedded element is
   *  painted over it again where it can be, and pushed here, where it
   *  would have kept it from being mounted. A frame is all of what a page
   *  shows there, where a video has a poster to fall back on: JSFiddle's ad
   *  in the corner of its result pane left the pane blank. */
  covering: Cover[] | null = null,
  /** Whether the filters around it are left out of what keeps it from
   *  being mounted (`embeddedRectsOf`'s `filtered`). */
  filtersAside = false,
  /** Where given, filled with what a scroll moves against a player: the
   *  sticky bands that cut it (`heldBands`), and the other held boxes,
   *  each painted over it on a canvas of its own (`moversOf`). */
  moved: { bands: Box[]; held: Box[] } | null = null,
): {
  element: Element;
  colorScheme: 'light' | 'dark';
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
  clip?: Rect;
  clipRadius?: number;
  opacity?: number;
  zoom?: number;
  atViewport?: true;
  held?: true;
  heldBy?: { x: number; y: number };
  hidden?: true;
} | null {
  const el = box.el;
  if (!el) return null;
  // set aside by a layout that stopped short of it (`heldBack`)
  if (heldBack(tree, box)) return null;
  // nor one past a clamp point, which is nowhere
  if (layerMarks.moved && pastClamp(box)) return null;
  if (box.style.visibility !== 'visible') return null;
  const atViewport = drawnAtViewport(box);
  if (atViewport && !fixed) return null;
  if (!mountable(box, !filtersAside)) return null;
  // what it is drawn through: a scale and a move, or nothing
  // — or a move alone, where the frames of writing modes around it turn it
  // level again (`turnedBack`), and all of this is asked on the page
  const back = turnedBack(box);
  if (back && atViewport) return null;
  const zoom = back ? { k: 1, ...back } : zoomBetween(box);
  if (!zoom) return null;
  const zoomed = !back && zoom !== NO_ZOOM;
  // the planes of a 3D rendering context it is in, which are over it by how
  // near they are and not by where they stand
  const planes = planesAround(box);
  if (planes?.covered) return null;
  // a drawing's document where `object-fit` has it, cut by the content box
  const fit = framedDrawingRect(box);
  const picture = pixelsOf(
    { x: fit.x, y: fit.y, width: fit.w, height: fit.h },
    zoom,
  );
  if (!(picture.width > 0 && picture.height > 0)) return null;
  const corner = radiusOf(box);
  if (corner === null) return null;
  let radius = corner * zoom.k;
  // the boxes around it that clip it: to a rectangle, or to one with
  // round corners where they are one circle's and nothing else cuts it
  let cut = clipFor(
    box,
    picture,
    scale,
    null,
    back ? 'page' : zoomed ? (at) => zoomBetween(at) ?? NO_ZOOM : null,
  );
  if (cut === null) return null;
  if (fit.cut || (radius > 0 && DRAWING_FRAMES.has(box))) {
    const port = pixelsOf(
      {
        x: box.contentX,
        y: box.contentY,
        width: box.contentWidth,
        height: box.contentHeight,
      },
      zoom,
    );
    // one box takes one shape, as `clipFor` has it
    if (cut && (radius > 0 || cut.radius > 0)) return null;
    cut = { rect: cut ? shownBy(cut.rect, port) : port, radius };
    radius = 0;
  }
  const clip = cut?.rect;
  const round = cut ? cut.radius : 0;
  const shows = clip ? shownBy(clip, picture) : picture;
  const reach = inset(shows, OVERLAP);
  let hidden = false;
  if (reach.width > 0 && reach.height > 0) {
    // the sticky boxes the viewport holds are asked about where the scroll
    // has them, as the fixed ones are, for an embedded element: asked of
    // them where they are when the mount is placed, a header held over a
    // frame refused the frame its mount, and the frame was blank under it
    // and below it. A player's covers paint one over it where it is held
    // (`coversOf`). And not for a box at the viewport, which `_viewportRect`
    // cuts by nothing
    const sticky = drawnOver || atViewport ? null : heldSet(tree);
    const held = planes?.under.size
      ? new Set([...(sticky ?? []), ...planes.under])
      : sticky;
    const top = topOf(box);
    const bands =
      moved && !top && !atViewport && !zoomed
        ? heldBands(tree, box, shows)
        : NO_BOXES;
    // and the other held boxes that can be painted on a canvas of their own,
    // which what they hold goes with
    const moving =
      moved && !top && !atViewport && !zoomed
        ? heldOver(tree, box).filter(
            (h) => !bands.includes(h) && coverable(tree, h),
          )
        : NO_BOXES;
    moved?.bands.push(...bands);
    moved?.held.push(...moving);
    if (top) {
      // one in the top layer is under what that layer paints after it, and
      // under nothing else: a video made fullscreen is over the page
      const layers = topLayerBoxes(tree.root);
      const above = layers.slice(layers.indexOf(top) + 1);
      if (above.some((later) => inkMeets(later, reach))) return null;
    } else if (drawnOver && !zoomed) {
      // what the document paints after it, where a sibling after the
      // player can paint it again — from the box it is painted with, where
      // it is in a layer's flow (`coverersOver`); what is painted over it
      // again is painted where it is laid out, which under a scale around
      // it it is not. Where its place in the paint order cannot be told,
      // nothing but its own ink and its ancestors' may be within reach.
      // At the viewport, the boxes fixed there are asked about with it, in
      // the same terms, since no scroll moves one against the other: the
      // controls m.youtube.com lays over its player in the fixed box it
      // keeps it in, and a header fixed over that
      const found = coverersOver(box, reach, atViewport ? reach : null)?.filter(
        (later) =>
          !held?.has(later) &&
          !withinBands(bands, later) &&
          !moving.some((h) => holds(h, later)),
      );
      if (found) {
        // nothing of it shows, so nothing need be painted over it again:
        // at the end of Apple's scrubbed clip a WebGL canvas fills the
        // screen over it, and painted again over the player that was twice
        // the cost of the rest of a frame together
        hidden = !!opaque && found.some((c) => hides(c, shows, opaque));
        const over = hidden
          ? []
          : coversOf(tree, found, shows, scale, atViewport, cut);
        if (!over) return null;
        drawnOver.push(...over);
      } else if (
        crowded(
          tree,
          box,
          reach,
          back ? (parent) => heldOffPage(parent, reach) : null,
          bands.length || moving.length
            ? new Set([...(held ?? []), ...bands, ...moving])
            : held,
        )
      ) {
        return null;
      }
    } else {
      // asked in the box's own coordinates where a scale is around it,
      // which the walk takes up through each context's
      // and, where it is fixed to the viewport, the boxes fixed there with
      // it in the same terms, which no scroll moves it against
      const fixedReach = atViewport ? reach : null;
      const after = zoomed
        ? paintedAfter(box, unzoomRect(zoom, reach), fixedReach, held, true)
        : paintedAfter(box, reach, fixedReach, held);
      let reached = after === true;
      if (after === null) {
        const inside = zoomed
          ? (parent: Box): Rect => unzoomRect(zoomBetween(parent)!, reach)
          : back
            ? (parent: Box): Rect => heldOffPage(parent, reach)
            : null;
        reached = crowded(tree, box, reach, inside, held);
      }
      if (reached) {
        const found =
          covering && !zoomed && !atViewport ? coverersOver(box, reach) : null;
        const over =
          found &&
          coversOf(
            tree,
            found.filter((cover) => !held?.has(cover)),
            shows,
            scale,
          );
        if (!over) return null;
        covering!.push(...over);
      }
    }
  }
  let opacity = 1;
  // up to a box in the top layer, which nothing around it fades
  for (let at: Box | null = box; at; at = at.topLayer ? null : at.parent) {
    opacity *= at.style.opacity;
  }
  const heldBy = heldShift(tree, box, scaleAround);
  // which moves it in the axes of the frame it is held in
  if (back && heldBy) return null;
  return {
    element: el,
    colorScheme: box.style.colorScheme,
    ...picture,
    ...(radius > 0 && { radius }),
    // a rounded clip is the box it is the edge of, corners and all
    ...(round > 0
      ? { clip: clip!, clipRadius: round }
      : clip && !covers(clip, picture) && { clip: shows }),
    ...(opacity < 1 && { opacity: Math.max(0, opacity) }),
    // and what it shows is zoomed as the element's lengths are (CSS
    // Viewport 1, 5): a frame's document laid out at its CSS size
    ...(zoom.k * box.style.effectiveZoom !== 1 && {
      zoom: zoom.k * box.style.effectiveZoom,
    }),
    ...(atViewport && { atViewport: true as const }),
    ...(heldBy && { held: true as const, heldBy }),
    ...(hidden && { hidden: true as const }),
  };
}

/**
 * Whether a box painted after a video, or something in it, is an opaque
 * canvas over all of what the video `shows`, with nothing around it to let the
 * video through: a fade, a mask, a turn. A canvas is drawn from its box, which
 * is what asks no more than this of what the context drew.
 */
function hides(
  cover: Box,
  shows: Rect,
  opaque: (el: Element) => boolean,
): boolean {
  const see = (box: Box): boolean => {
    const style = box.style;
    if (
      style.opacity < 1 ||
      style.filter !== null ||
      style.clipPath ||
      masked(style) ||
      placedMatrix(box)
    ) {
      return false;
    }
    if (box.replaced === 'frame' && box.el && opaque(box.el)) {
      const { x, y, width, height } = onPage(box, {
        x: box.contentX,
        y: box.contentY,
        width: box.contentWidth,
        height: box.contentHeight,
      });
      return (
        x <= shows.x &&
        y <= shows.y &&
        x + width >= shows.x + shows.width &&
        y + height >= shows.y + shows.height
      );
    }
    return box.children.some(see);
  };
  return see(cover);
}

/** A box the document paints after a video, which reaches its picture,
 *  and the part of the picture it reaches, in device pixels: what a sibling
 *  after the player paints over it again. */
export interface Cover {
  box: Box;
  rect: Rect;
  /** Set where `rect` is where layout put it, at the document's top, and
   *  is drawn where the viewport is: a cover of a player at the viewport
   *  (`MediaRect.atViewport`). The rest are in the document's
   *  coordinates. */
  atViewport?: true;
}

/** A box fixed to the viewport, or held by it, painted over a player again
 *  on a canvas of its own, its size, which core moves with it in the pass a
 *  scroll runs (`MOVES_COVER`). The rect is where layout put what it draws,
 *  with the pane at the top and nothing held, so no scroll changes it. */
export interface Mover extends Rect {
  /** The box of the document's, which only the renderer reads. */
  box: object;
}

/**
 * Of the boxes a scroll moves against a video — fixed to the viewport, or
 * held by it — those painted over its player again, each on its own canvas,
 * and those that cut it. A header or a footer fixed there, opaque across the
 * picture, cuts it (`edgeBand`), which is cheaper and shows the same. What
 * lets the video show, or stands in its middle, is painted over the player,
 * wherever the scroll has it: YouTube's embed fixes its controls over the
 * whole player, translucent, and a floating button is no reason to hide what
 * is around it. One that cannot be painted there cuts, or hides, as does
 * one more than there is `room` for over the video at once.
 *
 * The canvas is the box's size and not the player's: what is painted over a
 * player keeps it off a layer of its own, so a canvas over all of a video
 * would have it copied into the window at every frame, where one beside it
 * costs nothing until the box comes over.
 */
export function moversOf(
  tree: BoxTree,
  /** What the video shows, where the scroll has it now. */
  shows: Rect,
  fixed: readonly Box[],
  /** The held boxes painted over it that are no band (`heldBands`). */
  held: readonly Box[],
  /** How far a fixed box is drawn from where layout put it. */
  shift: { x: number; y: number } | null,
  scale: number,
  room: number,
): { movers: Mover[]; cutting: Box[] } {
  const movers: Mover[] = [];
  const cutting: Box[] = [];
  let over = 0;
  const ats = new Set(fixed);
  for (const box of [...held, ...fixed]) {
    const atViewport = ats.has(box);
    // how far it is from where layout put it: by what holds it, and by the
    // pane's scroll where it is fixed
    const by = heldShift(tree, box) ?? { x: 0, y: 0 };
    const dx = by.x + (atViewport ? (shift?.x ?? 0) : 0);
    const dy = by.y + (atViewport ? (shift?.y ?? 0) : 0);
    // what it draws beside the video, at any height a scroll brings it to
    const ink =
      !(atViewport && edgeBand(box, { ...shows, x: shows.x - dx + by.x })) &&
      coverable(tree, box)
        ? inkWithin(box, {
            x: shows.x - dx + by.x,
            y: -FAR,
            width: shows.width,
            height: 2 * FAR,
          })
        : null;
    const cut = ink ? clipFor(box, ink, scale) : null;
    if (!ink || cut === null || (cut && cut.radius > 0)) {
      if (atViewport) cutting.push(box);
      continue;
    }
    const drawn = within(ink, cut?.rect ?? ink);
    if (!(drawn.width > 0 && drawn.height > 0)) continue;
    const at = { ...drawn, x: drawn.x - by.x, y: drawn.y - by.y };
    const now = within({ ...at, x: at.x + dx, y: at.y + dy }, shows);
    if (now.width > 0 && now.height > 0) {
      if (over >= room && atViewport) {
        cutting.push(box);
        continue;
      }
      over += 1;
    }
    movers.push({ box, ...pixelsAround(at) });
  }
  return { movers, cutting };
}

/** Past anything a document lays out. */
const FAR = 1e7;

/** Whether a box can be painted by a sibling over a player as the document
 *  paints it: shown, not under it, and in no group with it. */
function coverable(tree: BoxTree, box: Box): boolean {
  if (!(box.boundsWidth > 0 && box.boundsHeight > 0)) return false;
  const z = box.style.zIndex;
  if (typeof z === 'number' && z < 0) return false;
  // nor in a frame of a writing mode, where a scroll moves it across
  if (framed.any && frameOf(box)) return false;
  return !heldBack(tree, box) && !groupedAround(box);
}

/** As many boxes painted after a video as are painted over its player
 *  again: more is a page laid over the video, which keeps the poster. A
 *  box in another of them counts as part of it (`separateCovers`). */
export const MAX_COVERS = 4;

/**
 * As many layers as are painted over a player again in all, the boxes in
 * the others among them: m.youtube.com's controls are one box over the
 * video, and the document paints them as thirteen layers — the top row,
 * the buttons in the middle, the progress bar a part at a time — which
 * counted each as one of four took the player away whenever they showed.
 */
export const MAX_COVER_LAYERS = 32;

/** How many of `boxes` are no box in another of them: the separate things
 *  the document paints over a player, each with the layers it holds. */
export function separateCovers(boxes: readonly Box[]): number {
  if (boxes.length < 2) return boxes.length;
  const all = new Set(boxes);
  let count = 0;
  for (const box of boxes) {
    let inside = false;
    for (let at = box.parent; at && !inside; at = at.parent) {
      inside = all.has(at);
    }
    if (!inside) count += 1;
  }
  return count;
}

/**
 * Of the boxes the document paints after a video whose ink reaches its
 * picture (`coverersOver`), each with the part of what the video `shows`
 * it reaches, where a sibling over the player can paint them as the
 * document does (`paintCover`): no more than `MAX_COVERS` that are no box
 * in another (`separateCovers`), and `MAX_COVER_LAYERS` in all, none held back,
 * none fixed to the viewport (`fixedCoversOf`'s, at each paint) but over a
 * video fixed there with it and all of them so, and each cut, where the
 * boxes around it cut it, to a rectangle. Null where any is
 * not, and the video keeps its poster. GitHub's hero has a play button in
 * the corner of its video, and
 * diabrowser.com's a dock whose arc a scroll scales, under a halo it blurs
 * and fades.
 *
 * What a box is drawn through itself — its matrix, its opacity, its
 * filter, its mask, its clip path — is drawn over the player as the
 * document draws it over the poster. What is around it is not. A cover is
 * a layer of a context the video is in, and nothing between the two is a
 * group — a box that fades, turns, filters, masks or cuts to a path is a
 * context itself — so a box around a cover that does any of those holds the
 * video too, and the document fades or filters the two as one group, which
 * a player and a paint over it are two of. Nor does the canvas cut a cover
 * to a rounded box around it, but the one that cuts the player too, whose
 * corners the canvas is cut with: it clips to that, and paints the cover
 * with none of the boxes around it. Until the player has a frame it
 * shows the document under it, so what of a cover is translucent is drawn
 * twice there for that long.
 */
function coversOf(
  tree: BoxTree,
  found: readonly Box[],
  shows: Rect,
  scale: number,
  /** Whether the video is at the viewport (`drawnAtViewport`), and its
   *  covers have to be with it: a box the document scrolls under a fixed
   *  player is in no place a cover laid out once could say. */
  atViewport = false,
  /** What cuts the player, whose corners the canvas of what is painted over
   *  it is cut with too (`renderCovers`): a cover rounded by the same box
   *  is cut as the document cuts it. YouTube rounds its player, and its
   *  controls, spinner and gradients are in the same rounded box as its
   *  video. */
  own?: { rect: Rect; radius: number },
): Cover[] | null {
  if (found.length > MAX_COVER_LAYERS || separateCovers(found) > MAX_COVERS) {
    return null;
  }
  const out: Cover[] = [];
  for (const cover of found) {
    if (
      heldBack(tree, cover) ||
      drawnAtViewport(cover) !== atViewport ||
      groupedAround(cover)
    ) {
      return null;
    }
    // where it is drawn: its own bounds are through its own matrix, as no
    // box's inside it are (`computePaintBounds`)
    const ink = onPage(cover, {
      x: cover.boundsX,
      y: cover.boundsY,
      width: cover.boundsWidth,
      height: cover.boundsHeight,
    });
    const cut = clipFor(cover, ink, scale, null, framed.any ? 'page' : null);
    if (cut === null || (cut && cut.radius > 0 && !sameClip(cut, own))) {
      return null;
    }
    const over = within(within(ink, shows), cut?.rect ?? ink);
    if (!(over.width > 0 && over.height > 0)) continue;
    out.push({
      box: cover,
      rect: pixelsAround(over),
      ...(atViewport && { atViewport: true as const }),
    });
  }
  return out;
}

/** Whether two clips are one box's: a cover rounded by it is cut by the
 *  port its player's covers are drawn in. */
function sameClip(
  a: { rect: Rect; radius: number },
  b: { rect: Rect; radius: number } | undefined,
): boolean {
  return (
    !!b &&
    a.radius === b.radius &&
    a.rect.x === b.rect.x &&
    a.rect.y === b.rect.y &&
    a.rect.width === b.rect.width &&
    a.rect.height === b.rect.height
  );
}

/** Whether a box around a cover fades, turns, filters, masks or cuts to a
 *  path what it holds, which a sibling over the player cannot do for it
 *  (`coversOf`). The frames of writing modes that turn it level again only
 *  move it, which `paintCover` does. */
function groupedAround(cover: Box): boolean {
  const back = turnedBack(cover, false);
  for (
    let at = cover.topLayer ? null : cover.parent;
    at;
    at = at.topLayer ? null : at.parent
  ) {
    const style = at.style;
    if (
      (!back && placedMatrix(at)) ||
      style.filter !== null ||
      style.clipPath ||
      masked(style) ||
      style.opacity < 1
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Of the boxes fixed to the viewport that the document paints after a video
 * (`fixedOver`), those painted over its player again, with what of `shows`
 * each reaches: as `coversOf` holds a cover to, in as many as there is
 * `room` for. `shift` and `viewport` are `cutByFixed`'s, and the rects are in
 * the document's coordinates, where the scroll has the boxes.
 *
 * A solid band across a side of what shows is left in `cutting`, since
 * taking it off is cheaper than painting it and shows the same: a header
 * the page scrolls under, a frame at a time. So is one that cannot be a
 * cover, for `cutByFixed` to cut around or to hide the player for. The rest
 * let the video show, or stand in its middle, where a cut would take the
 * picture away: YouTube's embed fixes its controls over the whole player
 * and fades them in over the video, translucent, and a floating button is
 * no reason to hide what is around it. Asked at each paint, as `cutByFixed`
 * is: their opacity and their ink change with nothing laid out.
 */
export function fixedCoversOf(
  tree: BoxTree,
  fixed: readonly Box[],
  shows: Rect,
  shift: { x: number; y: number } | null,
  viewport: Rect | null,
  scale: number,
  room: number,
): { covers: Cover[]; cutting: readonly Box[] } {
  const seen = viewport ? within(shows, viewport) : shows;
  if (!(seen.width > 0 && seen.height > 0)) {
    return { covers: [], cutting: fixed };
  }
  const dx = shift?.x ?? 0;
  const dy = shift?.y ?? 0;
  // what shows, where the boxes are: at the document's top
  const there = { ...seen, x: seen.x - dx, y: seen.y - dy };
  const drawn: Cover[] = [];
  const cutting: Box[] = [];
  for (const box of fixed) {
    if (!(box.boundsWidth > 0 && box.boundsHeight > 0)) continue;
    const z = box.style.zIndex;
    if (typeof z === 'number' && z < 0) continue;
    const ink = inkWithin(box, there);
    // a rect that only gets smaller is never reached by it
    if (!ink) continue;
    const cut =
      drawn.length < room &&
      !solidBand(box, ink, there) &&
      !heldBack(tree, box) &&
      !groupedAround(box)
        ? clipFor(box, ink, scale)
        : null;
    if (cut === null || (cut && cut.radius > 0)) {
      cutting.push(box);
      continue;
    }
    const over = within(ink, cut?.rect ?? ink);
    if (!(over.width > 0 && over.height > 0)) continue;
    drawn.push({
      box,
      rect: pixelsAround({ ...over, x: over.x + dx, y: over.y + dy }),
    });
  }
  return { covers: drawn, cutting };
}

/** Whether what a box draws in `rect`, its `ink`, is an opaque band across
 *  one of its sides, which a rectangle takes off what shows and nothing of
 *  which lets what is under it through. */
function solidBand(box: Box, ink: Rect, rect: Rect): boolean {
  const right = ink.x + ink.width;
  const bottom = ink.y + ink.height;
  const across = ink.x <= rect.x + EDGE && right >= rect.x + rect.width - EDGE;
  const down = ink.y <= rect.y + EDGE && bottom >= rect.y + rect.height - EDGE;
  if (!across && !down) return false;
  const band =
    (across &&
      (ink.y <= rect.y + EDGE || bottom >= rect.y + rect.height - EDGE)) ||
    (down && (ink.x <= rect.x + EDGE || right >= rect.x + rect.width - EDGE));
  if (!band) return false;
  return opaqueWithin(box, rect).some((filled) => covers(filled, ink));
}

/** Covers in the order the document paints them, a box it cannot place
 *  among the others last. */
export function inPaintOrder(covers: readonly Cover[]): Cover[] {
  const keyed = covers.map((cover) => ({
    cover,
    key: paintOrderOf(cover.box),
  }));
  keyed.sort((p, q) => {
    if (!p.key || !q.key) return p.key ? -1 : q.key ? 1 : 0;
    for (let i = 0; i < p.key.length && i < q.key.length; i += 1) {
      if (p.key[i] !== q.key[i]) return p.key[i] - q.key[i];
    }
    return p.key.length - q.key.length;
  });
  return keyed.map((k) => k.cover);
}

/** Where two rects meet: none of either where they do not. */
function within(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

/** The least rect that holds all of `rects`. */
export function around(rects: readonly Rect[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** The whole pixels a rect touches. */
function pixelsAround(rect: Rect): Rect {
  const x = Math.floor(rect.x);
  const y = Math.floor(rect.y);
  return {
    x,
    y,
    width: Math.ceil(rect.x + rect.width) - x,
    height: Math.ceil(rect.y + rect.height) - y,
  };
}

/**
 * A rect, cut by the boxes fixed to the viewport where the scroll has them,
 * `shift` from where they were laid out, and by the sticky boxes the
 * viewport holds, `held`, where the pane's scroll has put them already
 * (`_followViewport`): the band one takes off its top, its bottom or a
 * side, or `hidden` where one reaches into it in a way that leaves no
 * rectangle. Each is those the document paints after the rect's element
 * (`fixedOver`, `heldOver`), and only one painted over the document's flow
 * is asked about — one at a negative `z-index` is under it.
 *
 * A box cuts the rect where it draws something in it (`inkWithin`), and
 * not as far as its bounds reach: a fixed box's ink is the union of all it
 * holds, and joshwcomeau.com keeps a popup fixed over its article, a
 * wrapper with nothing of its own around a card at an opacity of 0, whose
 * ink a playground's frame reached once its divider was dragged. The frame
 * was hidden whole for it. Its header, held at the top, is a white bar and
 * its links over it, whose bounds reach a third of the bar again below it.
 * And a box that leaves no rectangle is asked again once the others have
 * cut the rect, which may leave it nothing to reach: the links come first
 * in the tree, and only the bar under them takes a band.
 */
export function cutByFixed(
  rect: Rect,
  fixed: readonly Box[],
  shift: { x: number; y: number } | null,
  held: readonly Box[] = NO_BOXES,
  /** What the pane shows of the document, where it is known: a box held
   *  at its top takes a band off what of the rect it shows, whatever of
   *  the rect is scrolled away above it. */
  viewport: Rect | null = null,
): Rect | 'hidden' {
  let x0 = rect.x;
  let y0 = rect.y;
  let x1 = rect.x + rect.width;
  let y1 = rect.y + rect.height;
  const dx = shift?.x ?? 0;
  const dy = shift?.y ?? 0;
  // each with how far the scroll moved it from where its boxes are
  let left: [Box, number, number][] = [];
  for (const box of fixed) left.push([box, dx, dy]);
  for (const box of held) left.push([box, 0, 0]);
  for (let cut = true; cut && left.length;) {
    cut = false;
    const again: [Box, number, number][] = [];
    for (const entry of left) {
      const [box, sx, sy] = entry;
      if (!(box.boundsWidth > 0 && box.boundsHeight > 0)) continue;
      const z = box.style.zIndex;
      if (typeof z === 'number' && z < 0) continue;
      // what of the rect shows, where its boxes are: for a fixed one, at
      // the document's top
      const vx0 = viewport ? Math.max(x0, viewport.x) : x0;
      const vy0 = viewport ? Math.max(y0, viewport.y) : y0;
      const vx1 = viewport ? Math.min(x1, viewport.x + viewport.width) : x1;
      const vy1 = viewport ? Math.min(y1, viewport.y + viewport.height) : y1;
      // nothing of it shows, which nothing hides
      if (!(vx1 > vx0 && vy1 > vy0)) return spanned(x0, y0, x1, y1);
      const within = {
        x: vx0 - sx,
        y: vy0 - sy,
        width: vx1 - vx0,
        height: vy1 - vy0,
      };
      const ink = inkWithin(box, within);
      // a rect that only gets smaller is never reached by it
      if (!ink) continue;
      const right = ink.x + ink.width;
      const bottom = ink.y + ink.height;
      const across =
        ink.x <= within.x + EDGE && right >= within.x + within.width - EDGE;
      const down =
        ink.y <= within.y + EDGE && bottom >= within.y + within.height - EDGE;
      if (across && ink.y <= within.y + EDGE) y0 = Math.min(y1, bottom + sy);
      else if (across && bottom >= within.y + within.height - EDGE) {
        y1 = Math.max(y0, ink.y + sy);
      } else if (down && ink.x <= within.x + EDGE) {
        x0 = Math.min(x1, right + sx);
      } else if (down && right >= within.x + within.width - EDGE) {
        x1 = Math.max(x0, ink.x + sx);
      } else {
        again.push(entry);
        continue;
      }
      cut = true;
    }
    left = again;
  }
  if (left.length && x1 > x0 && y1 > y0) return 'hidden';
  return spanned(x0, y0, x1, y1);
}

/** The rect between two corners, of no size where they cross. */
function spanned(x0: number, y0: number, x1: number, y1: number): Rect {
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

/** How far short of an edge of the rect, in device pixels, ink that
 *  reaches it may be by the arithmetic that cut it to the rect. */
const EDGE = 1e-3;

/**
 * How far into the picture, in device pixels, a box may reach and not be
 * over it: the picture is on whole pixels, and the box after a video in
 * the flow starts at a fraction of one — the line a video is on ends a
 * descent below it — so the two share a row of pixels that has nothing of
 * the box's in it.
 */
const OVERLAP = 0.5;

function inset(rect: Rect, by: number): Rect {
  return {
    x: rect.x + by,
    y: rect.y + by,
    width: Math.max(0, rect.width - 2 * by),
    height: Math.max(0, rect.height - 2 * by),
  };
}

/**
 * Whether a sibling over the document can stand for the video: no matrix
 * the document draws it through, on it or around it, but a scale the same
 * across as down — its translation is layout's and moves the box — or the
 * frames of writing modes that turn it level again (`turnedBack`), no
 * `clip-path` or mask, which cut it to
 * what a rectangle is not, no filter, which is run over the pixels the
 * document draws. (Fixed to the viewport, it is mounted where the viewport
 * is, `placementOf`'s `fixed`.)
 */
function mountable(box: Box, filters = true): boolean {
  const back = turnedBack(box);
  for (let at: Box | null = box; at; at = at.topLayer ? null : at.parent) {
    // but a scale the same both ways, which a rectangle still follows
    const matrix = placedMatrix(at);
    if (matrix && !back && evenScaleOf(matrix) === null) return false;
    if (at.style.clipPath || masked(at.style)) return false;
    // a filter is run over the pixels the document draws, which a player
    // over them is not, and so is a blend with what is under it (WPT's
    // compositing/mix-blend-mode-iframe-parent): a frame that blends is
    // drawn as a picture by the document, as one under a filter is
    if (
      filters &&
      (at.style.filter !== null || at.style.mixBlendMode !== 'normal')
    ) {
      return false;
    }
  }
  return true;
}

/** Whether the boxes around a frame keep it from being mounted by their
 *  filters alone, which the document can run over its picture instead
 *  (`EmbeddedRect.veiled`, `embeddedRectsOf`'s `filtered`). */
function filteredOnly(box: Box): boolean {
  return !mountable(box) && mountable(box, false);
}

/** Whether each filter a frame is under, its own or that of a box around
 *  it, names an SVG `<filter>`: what a browser leaves off a frame whose
 *  document is of another origin, while what else is in the box goes
 *  through it (`embeddedRectsOf`'s `filtered`). */
function referenceFilters(box: Box): boolean {
  for (let at: Box | null = box; at; at = at.topLayer ? null : at.parent) {
    const filter = at.style.filter;
    if (filter && !filter.some((step) => step.fn === 'url')) return false;
  }
  return true;
}

/** A box's content box on the pixels the document draws its image on,
 *  where `zoom` draws it. */
function pixelsOf(rect: Rect, zoom: Zoom): Rect {
  const r = zoomRect(zoom, rect);
  const x = Math.round(r.x);
  const y = Math.round(r.y);
  return {
    x,
    y,
    width: Math.round(r.x + r.width) - x,
    height: Math.round(r.y + r.height) - y,
  };
}

/**
 * The radius of a box's content corners: 0 where they are square, the one
 * radius where all four are the same circle, and null where they are not —
 * a picture the document trims to one rounded corner, or to an ellipse, is
 * nothing a box's one `borderRadius` cuts.
 */
function radiusOf(box: Box): number | null {
  const corners = contentCorners(box);
  if (!corners) return 0;
  // nor is a corner `corner-shape` draws otherwise than round
  if (corners.shape) return null;
  const r = corners.x[0];
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(corners.x[i] - r) > 0.5 || Math.abs(corners.y[i] - r) > 0.5) {
      return null;
    }
  }
  return r;
}
