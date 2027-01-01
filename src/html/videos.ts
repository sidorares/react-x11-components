// The players `<Html>` mounts over its videos: core's `<video>`, one for each
// rect the element reports (`onMedia`, `media.ts`), absolutely placed beside
// the document as a form control's widget is (`widgets.ts`).
//
// Three boxes a video, always, so that one the document comes to cut, or
// round, or fade, is the same `<video>` in the same place in the tree — a
// new one would be a new player, and the video would start again:
//
//  - the **port**, what the video shows through: its own rectangle, or what
//    the boxes that clip it and the boxes fixed over it leave of it, its
//    corners rounded where a rounded box is what clips it, and faded by the
//    opacity the document fades it by;
//  - the **frame**, the video's content box, its corners rounded where the
//    document rounds them;
//  - the **video**, filling the frame, the picture fitted into it by the
//    element's `object-fit`.
//
// And after the port, where the document paints over the video — a play
// button in its corner, the controls fixed over it — a `<canvas>` it is
// painted on again (`HtmlViewNode.paintCovers`), cut to the port: a sibling
// after the player is over it, as the box is over the video in the document.
// It draws at each repaint that reaches it, so a fade of what is on it needs
// no telling.
//
// All of it in a box core keeps with a sticky box the viewport keeps, where
// the video is in one (`MediaRect.held`, `keptMount` in `widgets.ts`).
//
// A press goes through to the document — a drag across a video selects the
// text around it — unless it shows controls (`MediaRect.controls`): a press
// plays and pauses then, as a browser's video does, and its bar
// (`media-controls.ts`) is mounted in the port after it. An `<audio>`'s bar
// is mounted here too, with no player under it. A video that takes the
// press shows the arrow over it, as a browser's does: the boxes it is in say
// nothing, and the document's root, a selectable surface, would have it
// show the I-beam.
//
// A video whose stream is a page's `MediaSource` (`MediaRect.reports`) says
// what its player does — its time, its end, a failure — as a sound does, and
// the page's clock follows it.
//
// What a page's script asks of a video — `play()`, `pause()`, `muted`,
// `volume`, `playbackRate` — is in its rect (`HtmlViewNode.setMediaState`),
// and goes to the player as core's props, which tell the player that is
// playing rather than make another: none of them is in the key. A seek is
// a count in the rect, and the player is sought once each time it moves.
import React from 'react';
import type { ReactNode } from 'react';
import { useVideoFrames } from 'react-x11';
import type {
  DrawnNode,
  VideoColorSpace,
  VideoFormat,
  VideoNode,
} from 'react-x11';
import type { Style } from 'react-x11/style';

import { hx } from './hx.js';
import { coverPosition, cutWindows, keptMount } from './widgets.js';
import type { Element } from './dom.js';
import type { EmbeddedRect, MediaEventKind, MediaRect } from './media.js';
import { MediaControls } from './media-controls.js';
import type { MediaAction } from './media-controls.js';
import type { MediaVideoFrame, ShownSource } from './media-devices.js';
import type {
  HtmlPictureInPicturePicture,
  HtmlPictureInPictureSize,
} from './picture-in-picture.js';
import type { HtmlViewNode } from './node.js';

export interface Videos {
  /** What the element reports to. */
  onMedia: (rects: MediaRect[]) => void;
  /** The players, in the order the document has the videos. */
  render(): ReactNode[];
  /** A video's picture for a Picture-in-Picture window
   *  (`HtmlPictureInPicturePicture`): its player moves there, playing on
   *  from where it was, and the document shows where it went. */
  pictureOf(el: Element): HtmlPictureInPicturePicture;
  /** The picture is back in the document, its player mounted there again,
   *  from where the window's had come to. */
  release(el: Element): void;
}

/** A video shown in a Picture-in-Picture window: the latest rect the
 *  element reported for it, and who draws it there. */
interface Picture {
  rect: MediaRect | null;
  listeners: Set<() => void>;
}

/** The players over a document, kept as the rects the element reported. */
export function useVideos(view: {
  readonly current: HtmlViewNode | null;
}): Videos {
  const [rects, setRects] = React.useState<MediaRect[]>([]);
  const ids = React.useRef(new WeakMap<Element, number>()).current;
  const next = React.useRef(0);
  const idOf = (el: Element): number => {
    let id = ids.get(el);
    if (id === undefined) ids.set(el, (id = ++next.current));
    return id;
  };
  // each element's player, and the seek it was last sought by: a seek
  // asked while no player was mounted is the next one's
  const players = React.useRef(new Map<Element, VideoNode>()).current;
  const sought = React.useRef(new WeakMap<Element, number>()).current;
  React.useEffect(() => {
    for (const { element, seek } of rects) {
      const node = seek && players.get(element);
      if (!node || sought.get(element) === seek.count) continue;
      sought.set(element, seek.count);
      node.seek(seek.time);
    }
  }, [rects, players, sought]);
  // the time a player was at as its picture moved to a window or back,
  // which the player mounted in its place is sought to
  const handoff = React.useRef(new WeakMap<Element, number>()).current;
  // one ref an element, so that it hears a player go only when one does
  const refs = React.useRef(
    new WeakMap<Element, (node: VideoNode | null) => void>(),
  ).current;
  const urls = React.useRef(new WeakMap<Element, string>()).current;
  const playerOf = (el: Element) => {
    let ref = refs.get(el);
    if (!ref) {
      ref = (node: VideoNode | null) => {
        if (!node) {
          players.delete(el);
          const url = urls.get(el);
          // told once the commit is over, since it runs the page's code,
          // and not where another player took its place in it
          if (url !== undefined) {
            void Promise.resolve().then(() => {
              if (!players.has(el)) view.current?.playerGone(el, url);
            });
          }
          return;
        }
        players.set(el, node);
        const at = handoff.get(el);
        if (at !== undefined) {
          handoff.delete(el);
          node.seek(at);
        }
      };
      refs.set(el, ref);
    }
    return ref;
  };
  const pictures = React.useRef(new Map<Element, Picture>()).current;
  const [, setMoved] = React.useState(0);
  const moving = (el: Element): void => {
    const time = players.get(el)?.currentTime;
    if (time !== undefined && time > 0) handoff.set(el, time);
    setMoved((n) => n + 1);
  };
  // a window's picture told it changed, once the rects it draws are in
  React.useLayoutEffect(() => {
    for (const [el, picture] of pictures) {
      const rect = rects.find((r) => r.element === el) ?? null;
      if (rect === picture.rect) continue;
      picture.rect = rect;
      for (const listener of [...picture.listeners]) listener();
    }
  });
  return {
    onMedia: React.useCallback((reported: MediaRect[]) => {
      setRects(reported);
    }, []),
    pictureOf(el) {
      let picture = pictures.get(el);
      if (!picture) {
        picture = {
          rect: rects.find((r) => r.element === el) ?? null,
          listeners: new Set(),
        };
        pictures.set(el, picture);
        moving(el);
      }
      const held = picture;
      return {
        render: (size) =>
          held.rect && pictures.get(el) === held
            ? renderPicture(held.rect, `${idOf(el)}`, size, view, playerOf(el))
            : null,
        watch(listener) {
          held.listeners.add(listener);
          return () => void held.listeners.delete(listener);
        },
      };
    },
    release(el) {
      const picture = pictures.get(el);
      if (!picture) return;
      pictures.delete(el);
      moving(el);
      for (const listener of [...picture.listeners]) listener();
    },
    render: () =>
      rects.flatMap((rect) => {
        const id = `${idOf(rect.element)}`;
        if (rect.audio) {
          return keptMount(
            rect,
            `audio-bar:${id}`,
            renderAudioBar(rect, id, view),
            renderCovers(rect, id, view),
          );
        }
        // a `MediaSource`'s stream has its own way of going (`showClip`)
        if (rect.reports || !('src' in rect.source)) urls.delete(rect.element);
        else urls.set(rect.element, rect.url);
        // a video shown in a window of its own is shown there alone, and
        // the document says where it went, as a browser's does
        if (pictures.has(rect.element)) {
          return keptMount(
            rect,
            `video-kept:${id}`,
            renderElsewhere(rect, id),
            null,
          );
        }
        const over = renderCovers(rect, id, view);
        const video = renderVideo(rect, id, view, playerOf(rect.element));
        return keptMount(rect, `video-kept:${id}`, video, over);
      }),
  };
}

/** The `<canvas>` what the document paints over a player is painted on
 *  again, where it shows: over what the player shows, and nowhere a press
 *  stops, which is the document's. Not at the video's opacity, which fades
 *  the video and not what is painted over it: a box that fades both keeps
 *  the poster (`coversOf`), and a cover's own is painted with it. */
export function renderCovers(
  rect: MediaRect | EmbeddedRect,
  id: string,
  view: { readonly current: HtmlViewNode | null },
  /** Whether what is mounted under it takes presses, as a frame does, so
   *  that a press has to be handed to the document here: it finds what is
   *  under the point itself, and what is over a frame is the page's, whose
   *  close button a press through the canvas would never reach. */
  takesPresses = false,
): ReactNode {
  // where boxes fixed or held can cut the mount, the canvas is cut with it,
  // in the pass a scroll runs: placed by the rect's `clip`, which arrives a
  // render later, it drew a play button over a header for a frame
  const cuts = rect.cuts;
  const movers = 'movers' in rect ? rect.movers : undefined;
  if ((!rect.over && !movers) || (cuts ? cuts.hidden : rect.hidden)) {
    return null;
  }
  const el = rect.element;
  const port = cuts?.port ?? rect.clip ?? rect;
  const over = rect.over ?? port;
  const x = Math.max(over.x, port.x);
  const y = Math.max(over.y, port.y);
  const width = Math.min(over.x + over.width, port.x + port.width) - x;
  const height = Math.min(over.y + over.height, port.y + port.height) - y;
  const still = !!rect.over && width > 0 && height > 0;
  if (!still && !movers) return null;
  // in a port as round as the player's, where a rounded box cuts both: a
  // cover is let through only where it is that box that rounds it
  const round = 'clipRadius' in rect ? rect.clipRadius : undefined;
  const boxed = !!round || !!cuts || !!movers;
  const from = boxed ? port : { x: 0, y: 0 };
  const canvas = hx('canvas', {
    key: `over:${id}`,
    ref: takesPresses ? (node: Cover | null) => coverOf(node, view) : undefined,
    style: {
      position: 'absolute',
      left: x - from.x,
      top: y - from.y,
      width,
      height,
      ...(!takesPresses && { pointerEvents: 'none' as const }),
    },
    onDraw: (ctx, info) => view.current?.paintCovers(el, ctx, info.node.abs),
  });
  if (!boxed) return canvas;
  // what the scroll moves against the player, each on a canvas its own size,
  // which core moves with it (`MOVES_COVER`) and the port cuts
  const inside = movers
    ? hx(
        'box',
        {
          selectable: false,
          style: {
            width: port.width,
            height: port.height,
            pointerEvents: 'box-none',
          },
        },
        still ? canvas : null,
        ...movers.map((mover, i) =>
          hx(
            'box',
            {
              key: `mover:${i}`,
              selectable: false,
              style: {
                position: 'absolute',
                left: mover.x - port.x,
                top: mover.y - port.y,
                width: mover.width,
                height: mover.height,
                pointerEvents: 'box-none',
              },
            },
            hx(
              'box',
              {
                selectable: false,
                style: {
                  position: coverPosition(el, mover.box),
                  width: mover.width,
                  height: mover.height,
                  pointerEvents: 'box-none',
                },
              },
              hx('canvas', {
                style: {
                  width: mover.width,
                  height: mover.height,
                  pointerEvents: 'none',
                },
                onDraw: (ctx, info) =>
                  view.current?.paintCovers(el, ctx, info.node.abs, mover.box),
              }),
            ),
          ),
        ),
      )
    : canvas;
  return hx(
    'box',
    {
      key: `over:${id}`,
      selectable: false,
      style: {
        position: 'absolute',
        left: port.x,
        top: port.y,
        width: port.width,
        height: port.height,
        ...(round && { borderRadius: round }),
        overflow: 'hidden',
        pointerEvents: 'box-none',
      },
    },
    cuts
      ? cutWindows(
          el,
          true,
          0,
          { width: port.width, height: port.height },
          inside,
        )
      : inside,
  );
}

/** What core asks of a node for the node under a point, which `DrawnNode`
 *  does not declare. */
type Cover = DrawnNode & {
  hitTest?: (x: number, y: number) => DrawnNode | null;
};

/** A press on a cover is the document's, which every path a press takes
 *  goes by: what is under the point it finds for itself. */
function coverOf(
  node: Cover | null,
  view: { readonly current: HtmlViewNode | null },
): void {
  if (!node) return;
  node.hitTest = (x, y) => {
    const { abs } = node;
    const inside =
      x >= abs.x &&
      y >= abs.y &&
      x < abs.x + abs.width &&
      y < abs.y + abs.height;
    return inside ? (view.current as DrawnNode | null) : null;
  };
}

function renderVideo(
  rect: MediaRect,
  id: string,
  view: { readonly current: HtmlViewNode | null },
  ref: (node: VideoNode | null) => void,
): ReactNode {
  const el = rect.element;
  // a stream's clock and a sink's frames are not a player's to say: the
  // page hears a `src`'s player alone, and the bar shows any
  const tell = (kind: MediaEventKind, value = '') =>
    'src' in rect.source
      ? view.current?.videoEvent(el, rect.url, kind, value, !!rect.reports)
      : view.current?.playerShows(el, kind, value);
  // on the device pixels the document drew the box on already: rounded
  // again in logical ones, a rect at 2x moved a device pixel off the box,
  // and the document's background showed in the row it left
  const { x: left, y: top, width, height } = rect;
  // where boxes fixed or held can cut it, the mount cuts itself
  // (`cutWindows`), and goes where the document laid it out
  const cuts = rect.cuts;
  const port = cuts?.port ?? rect.clip ?? { x: left, y: top, width, height };
  const opacity = (cuts ? cuts.hidden : rect.hidden) ? 0 : rect.opacity;
  const stream = 'stream' in rect.source ? rect.source.stream : null;
  const source =
    'stream' in rect.source
      ? {}
      : 'frames' in rect.source
        ? { frames: rect.source.frames }
        : { src: rect.source.src };
  const style: Style = {
    width,
    height,
    // `cover scale-down`, which core has no word for, is the larger of its two
    objectFit: rect.fit === 'cover scale-down' ? 'cover' : rect.fit,
    ...(rect.controls && { cursor: 'default' }),
    // the bars beside a fullscreen picture are the player's to fill: left to
    // what is under it, a repaint of part of one showed the window's ground
    ...(view.current?.playback.get(el).fullscreen && {
      backgroundColor: '#000',
    }),
  };
  return hx(
    'box',
    {
      // a new source is a new player, and where the element changes its
      // source a new one is what HTML has too
      key: `video:${id}:${rect.url}`,
      selectable: false,
      style: {
        position: 'absolute',
        left: port.x,
        top: port.y,
        width: port.width,
        height: port.height,
        ...((rect.clip || cuts) && { overflow: 'hidden' }),
        ...(rect.clipRadius && { borderRadius: rect.clipRadius }),
        ...(opacity !== undefined && { opacity }),
        pointerEvents: rect.controls && !rect.passedOver ? 'box-none' : 'none',
      },
      ...(rect.controls && {
        // the bar shows while the pointer is over the video, or its bar
        onMouseMove: () => view.current?.playback.poke(el),
        onMouseLeave: () => view.current?.playback.rest(el),
      }),
    },
    cutWindows(
      rect.element,
      !!cuts,
      0,
      { width: port.width, height: port.height },
      // the player and its bar, which a header that cuts one cuts the other
      React.createElement(
        React.Fragment,
        null,
        hx(
          'box',
          {
            key: 'frame',
            selectable: false,
            style: {
              position: 'absolute',
              left: left - port.x,
              top: top - port.y,
              width,
              height,
              ...(rect.radius && {
                borderRadius: rect.radius,
                overflow: 'hidden',
              }),
            },
          },
          playerOf(stream, {
            ...source,
            ref,
            autoPlay: rect.autoPlay,
            loop: rect.loop,
            muted: rect.muted,
            // controlled once something said, and left to `autoPlay` until
            ...(rect.paused !== undefined && { paused: rect.paused }),
            ...(rect.volume !== undefined && { volume: rect.volume }),
            ...(rect.playbackRate !== undefined && {
              playbackRate: rect.playbackRate,
            }),
            style,
            ...(rect.label && { 'aria-label': rect.label }),
            onLoadedMetadata: (ev) => {
              view.current?.mediaLoaded(el, ev.width, ev.height);
              tell('metadata', `${ev.duration}`);
            },
            onTimeUpdate: ({ currentTime }: { currentTime: number }) =>
              tell('time', `${currentTime}`),
            onEnded: () => tell('ended'),
            // a `MediaSource`'s stream: a failure is the host's to start
            // again
            onError: (err: Error | null) => {
              if (rect.reports) tell('error', err?.message);
              else view.current?.mediaFailed(el, rect.url);
            },
            ...(rect.controls && {
              onClick: (ev: { currentTarget: VideoNode | null }) => {
                const node = ev.currentTarget;
                if (!node) return;
                // at once, which plays an ended video from its start, and
                // kept as what the player was last told: a script's
                // `pause()` after a press that played it changes the prop
                // again
                const paused = !node.paused;
                if (paused) node.pause();
                else node.play();
                view.current?.controlMedia(el, { paused });
              },
            }),
          }),
        ),
        rect.controls
          ? renderBar(rect, view, {
              video: true,
              left: left - port.x,
              top: top - port.y,
              width,
              height,
            })
          : null,
      ),
    ),
  );
}

/** A media element's bar, at `at` in the box it is mounted in. */
function renderBar(
  rect: MediaRect,
  view: { readonly current: HtmlViewNode | null },
  at: {
    video: boolean;
    left: number;
    top: number;
    width: number;
    height: number;
  },
): ReactNode {
  const node = view.current;
  if (!node) return null;
  const el = rect.element;
  return React.createElement(MediaControls, {
    key: 'bar',
    store: node.playback,
    element: el,
    ...at,
    dark: rect.colorScheme === 'dark',
    fullscreen: !!rect.fullscreen,
    pictureInPicture: !!rect.pictureInPicture && node.offersPictureInPicture,
    act: (action: MediaAction) => view.current?.controlMedia(el, action),
  });
}

/** An `<audio>`'s bar, over the box the document drew for it: its player is
 *  `sounds.ts`'s. */
function renderAudioBar(
  rect: MediaRect,
  id: string,
  view: { readonly current: HtmlViewNode | null },
): ReactNode {
  const cuts = rect.cuts;
  if (cuts ? cuts.hidden : rect.hidden) return null;
  const port = cuts?.port ?? rect.clip ?? rect;
  return hx(
    'box',
    {
      key: `audio-bar:${id}`,
      selectable: false,
      style: {
        position: 'absolute',
        left: port.x,
        top: port.y,
        width: port.width,
        height: port.height,
        ...((rect.clip || cuts) && { overflow: 'hidden' }),
        ...(rect.clipRadius && { borderRadius: rect.clipRadius }),
        ...(rect.opacity !== undefined && { opacity: rect.opacity }),
        pointerEvents: rect.passedOver ? 'none' : 'box-none',
      },
    },
    cutWindows(
      rect.element,
      !!cuts,
      0,
      { width: port.width, height: port.height },
      renderBar(rect, view, {
        video: false,
        left: rect.x - port.x,
        top: rect.y - port.y,
        width: rect.width,
        height: rect.height,
      }),
    ),
  );
}

/** Where a video in a Picture-in-Picture window was: a black box the
 *  size of the port, saying so. */
function renderElsewhere(rect: MediaRect, id: string): ReactNode {
  const port = rect.clip ?? rect;
  return hx(
    'box',
    {
      key: `video:${id}:elsewhere`,
      selectable: false,
      style: {
        position: 'absolute',
        left: port.x,
        top: port.y,
        width: port.width,
        height: port.height,
        backgroundColor: '#000',
        justifyContent: 'center',
        alignItems: 'center',
        pointerEvents: 'none',
        ...(rect.clipRadius && {
          borderRadius: rect.clipRadius,
          overflow: 'hidden',
        }),
      },
    },
    port.width >= 120 && port.height >= 40
      ? hx('text', {
          style: { color: '#bbb', fontSize: 13 },
          children: 'Playing in picture-in-picture',
        })
      : null,
  );
}

/** A video's player for a Picture-in-Picture window, filling `size`: the
 *  player the document would mount, with the same source and the same
 *  state, its picture fitted into the window whole. */
function renderPicture(
  rect: MediaRect,
  id: string,
  size: HtmlPictureInPictureSize,
  view: { readonly current: HtmlViewNode | null },
  ref: (node: VideoNode | null) => void,
): ReactNode {
  return renderVideo(
    {
      ...rect,
      x: 0,
      y: 0,
      width: size.width,
      height: size.height,
      fit: 'contain',
      clip: undefined,
      clipRadius: undefined,
      radius: undefined,
      opacity: undefined,
      hidden: false,
      // nothing of the document is over the window: no box fixed there cuts
      // its player, and no press passes it over
      cuts: undefined,
      passedOver: undefined,
      // a press in the window plays and pauses, as a browser's does
      controls: true,
      fullscreen: false,
      pictureInPicture: false,
    },
    `${id}:pip`,
    view,
    ref,
  );
}

type VideoProps = NonNullable<Parameters<typeof hx<'video'>>[1]>;

/** The player a video is handed: core's `<video>`, or what shows a
 *  stream's picture where its `srcObject` is one. */
function playerOf(stream: ShownSource | null, props: VideoProps): ReactNode {
  return stream
    ? React.createElement(StreamPicture, { stream, video: props })
    : hx('video', props);
}

/** Video range black, Y then Cb and Cr. */
const BLACK = [16, 128, 128];

/**
 * A `<video srcObject>`'s picture: core's own `<video srcObject>` where the
 * source shows itself (a camera, on a layer of its own on macOS), and
 * otherwise a `VideoFrames` sink its frames are pushed into, a sink of the
 * size and format they come in, made again as those change. A track the
 * page disabled is black, at the size its frames have; a paused video
 * holds the frame it had.
 */
function StreamPicture(props: {
  stream: ShownSource;
  video: VideoProps;
}): ReactNode {
  const { stream, video } = props;
  const present = stream.enabled ? stream.present() : null;
  const settings = stream.settings();
  const [shape, setShape] = React.useState<{
    width: number;
    height: number;
    format: VideoFormat;
    colorSpace: VideoColorSpace;
  }>(() => ({
    width: Math.max(2, Math.round(settings.width ?? 2)),
    height: Math.max(2, Math.round(settings.height ?? 2)),
    format: 'I420',
    colorSpace: 'bt601',
  }));
  const sink = useVideoFrames(shape);
  const live = React.useRef({ sink, paused: !!video.paused });
  live.current = { sink, paused: !!video.paused };
  React.useEffect(() => {
    if (present) return;
    let black: Uint8Array[] | null = null;
    return stream.read((data) => {
      const frame = data as MediaVideoFrame;
      const format: VideoFormat = stream.enabled
        ? (frame.format ?? 'I420')
        : 'I420';
      const colorSpace = frame.colorSpace ?? 'bt601';
      const { sink, paused } = live.current;
      if (
        sink.width !== frame.width ||
        sink.height !== frame.height ||
        sink.format !== format ||
        sink.colorSpace !== colorSpace
      ) {
        black = null;
        setShape({
          width: frame.width,
          height: frame.height,
          format,
          colorSpace,
        });
        return;
      }
      if (paused || sink.closed) return;
      if (stream.enabled) {
        sink.push(frame.planes, {
          strides: frame.strides,
          time: frame.timestamp / 1e6,
        });
        return;
      }
      if (!black) {
        const cw = (frame.width + 1) >> 1;
        const ch = (frame.height + 1) >> 1;
        black = [
          new Uint8Array(frame.width * frame.height).fill(BLACK[0]),
          new Uint8Array(cw * ch).fill(BLACK[1]),
          new Uint8Array(cw * ch).fill(BLACK[2]),
        ];
        sink.push(black);
      }
    });
  }, [stream, present]);
  return present
    ? hx('video', { ...video, srcObject: present })
    : hx('video', { ...video, frames: sink });
}
