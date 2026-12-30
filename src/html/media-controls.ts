// The control bar of a `<video>` or an `<audio>` that shows one (HTML
// 4.8.11.13: it has `controls`, or its document runs no script): play or
// pause, the time and where to go in it, how loud, picture-in-picture and
// fullscreen.
//
// It is a tree of real nodes mounted beside the document, after the player
// where there is one (`videos.ts`) and over the box the document drew where
// there is not (`sounds.ts`), so it takes presses as a widget does and says
// what it is to an assistive technology. What it shows is `PlaybackStore`'s,
// and what a press does goes to the view (`HtmlViewNode.controlMedia`), which
// has the page's element do it where scripts run.
//
// A video's is over its picture and goes while the video plays and the
// pointer rests; an audio's is all there is of it, and stays.
//
// None of a press or a click here is the page's: HTML has the user agent
// keep what happens in its controls to itself (`PlaybackStore.elementOf`).
import React from 'react';
import type { ReactNode } from 'react';
import type { DrawnNode, MouseEvent as X11MouseEvent } from 'react-x11';
import type { Style } from 'react-x11/style';

import { hx } from './hx.js';
import type { Element } from './dom.js';
import { formatTime } from './media-playback.js';
import type { PlaybackStore } from './media-playback.js';

/** What a press in a bar asks for. */
export type MediaAction =
  | { paused: boolean }
  | { currentTime: number }
  | { volume: number }
  | { muted: boolean }
  | { fullscreen: boolean }
  | { pictureInPicture: true };

export interface MediaControlsProps {
  store: PlaybackStore;
  element: Element;
  /** A video's, over its picture, or an audio's, which is its box. */
  video: boolean;
  /** Where the media's box is, in the coordinates of what the bar is in. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** An audio's colours, by its element's colour scheme. */
  dark?: boolean;
  /** Whether there is a button for each. */
  fullscreen: boolean;
  pictureInPicture: boolean;
  act: (action: MediaAction) => void;
}

/** How tall a video's bar is, in logical pixels. */
export const BAR_HEIGHT = 40;
/** A video smaller than this has no bar, which would be all of its picture:
 *  a press on it plays and pauses all the same. */
const VIDEO_MIN_WIDTH = 100;
const VIDEO_MIN_HEIGHT = 60;
const BUTTON = 32;
const ICON = 14;

interface Look {
  ground: string;
  ink: string;
  track: string;
  hover: string;
}
const OVER_PICTURE: Look = {
  ground: 'rgba(0, 0, 0, 0.65)',
  ink: '#ffffff',
  track: 'rgba(255, 255, 255, 0.35)',
  hover: 'rgba(255, 255, 255, 0.2)',
};
const LIGHT: Look = {
  ground: '#f1f3f4',
  ink: '#202124',
  track: '#c4c7c9',
  hover: '#dadce0',
};
const DARK: Look = {
  ground: '#292a2d',
  ink: '#e8eaed',
  track: '#5f6368',
  hover: '#3c4043',
};

export function MediaControls(props: MediaControlsProps): ReactNode {
  const { store, element, video, width, height, act } = props;
  const subscribe = React.useCallback(
    (listener: () => void) => store.subscribe(element, listener),
    [store, element],
  );
  const state = React.useSyncExternalStore(subscribe, () => store.get(element));
  const own = React.useCallback(
    (node: DrawnNode | null) => {
      if (node) store.own(node, element);
    },
    [store, element],
  );
  if (video && !(state.paused || state.active || state.held)) return null;
  if (video && (width < VIDEO_MIN_WIDTH || height < VIDEO_MIN_HEIGHT)) {
    return null;
  }
  if (width <= 0 || height <= 0) return null;
  const look = video ? OVER_PICTURE : props.dark ? DARK : LIGHT;
  const tall = video ? Math.min(BAR_HEIGHT, height) : height;
  const side = Math.min(BUTTON, tall, width);

  const known = Number.isFinite(state.duration) && state.duration > 0;
  const time =
    formatTime(state.time) +
    (known
      ? ` / ${formatTime(state.duration)}`
      : state.duration === Infinity
        ? ' · Live'
        : '');
  const silent = state.muted || state.volume === 0;

  const button = (label: string, icon: Icon, action: () => void): ReactNode =>
    hx(
      'box',
      {
        key: label.split(' ')[0],
        role: 'button',
        'aria-label': label,
        onClick: action,
        style: {
          width: side,
          height: side,
          flexShrink: 0,
          borderRadius: side / 2,
          alignItems: 'center',
          justifyContent: 'center',
          ':hover': { backgroundColor: look.hover },
        },
      },
      glyph(icon, look.ink),
    );

  return hx(
    'box',
    {
      ref: own,
      role: 'toolbar',
      'aria-label': video ? 'Video controls' : 'Audio controls',
      selectable: false,
      // the focus stays where it is, on the media element
      onMouseDown: (ev: X11MouseEvent<DrawnNode>) => {
        ev.preventDefault();
        ev.stopPropagation();
      },
      onMouseUp: stop,
      onClick: stop,
      onMouseMove: video ? () => store.poke(element) : undefined,
      style: {
        position: 'absolute',
        left: props.left,
        top: props.top + height - tall,
        width,
        height: tall,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingLeft: width >= 120 ? 8 : 0,
        paddingRight: width >= 120 ? 8 : 0,
        overflow: 'hidden',
        backgroundColor: look.ground,
        cursor: 'default',
        ...(!video && { borderRadius: Math.min(width, tall) / 2 }),
      },
    },
    button(
      state.paused ? 'Play' : 'Pause',
      state.paused ? 'play' : 'pause',
      () => act({ paused: !state.paused }),
    ),
    width >= 220
      ? hx('text', {
          key: 'time',
          style: { color: look.ink, fontSize: 12, flexShrink: 0 },
          children: time,
        })
      : null,
    width >= 150
      ? React.createElement(Track, {
          key: 'seek',
          label: 'Seek',
          look,
          value: known ? state.time : 0,
          max: known ? state.duration : 0,
          style: { flexGrow: 1, flexShrink: 1, flexBasis: 0, marginLeft: 6 },
          onChange: (currentTime: number) => act({ currentTime }),
          onHold: (held: boolean) => store.set(element, { held }),
        })
      : hx('box', { key: 'gap', style: { flexGrow: 1 } }),
    width >= 180
      ? button(silent ? 'Unmute' : 'Mute', silent ? 'silent' : 'sound', () => {
          act({ muted: !silent });
          if (silent && state.volume === 0) act({ volume: 1 });
        })
      : null,
    width >= 420
      ? React.createElement(Track, {
          key: 'volume',
          label: 'Volume',
          look,
          value: silent ? 0 : state.volume,
          max: 1,
          style: { width: 56, flexShrink: 0, marginRight: 6 },
          onChange: (volume: number) => {
            act({ volume });
            if (state.muted) act({ muted: false });
          },
          onHold: (held: boolean) => store.set(element, { held }),
        })
      : null,
    props.pictureInPicture && width >= 300
      ? button('Picture in picture', 'picture', () =>
          act({ pictureInPicture: true }),
        )
      : null,
    props.fullscreen && width >= 260
      ? button(
          state.fullscreen ? 'Exit full screen' : 'Full screen',
          state.fullscreen ? 'shrink' : 'grow',
          () => act({ fullscreen: !state.fullscreen }),
        )
      : null,
  );
}

function stop(ev: { stopPropagation(): void }): void {
  ev.stopPropagation();
}

/** A line with how far along it `value` is: pressed or dragged, it says
 *  where the pointer is as a value. Still where `max` is 0. */
function Track(props: {
  label: string;
  look: Look;
  value: number;
  max: number;
  style: Style;
  onChange: (value: number) => void;
  onHold: (held: boolean) => void;
}): ReactNode {
  const { look, value, max, onChange, onHold } = props;
  const dragging = React.useRef(false);
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const slide = (ev: X11MouseEvent<DrawnNode>): void => {
    const box = (ev.currentTarget as DrawnNode).getClientRects()[0];
    if (!box || !(box.width > 0)) return;
    onChange(Math.min(1, Math.max(0, (ev.x - box.x) / box.width)) * max);
  };
  return hx(
    'box',
    {
      role: 'slider',
      'aria-label': props.label,
      'aria-valuenow': value,
      'aria-valuemin': 0,
      'aria-valuemax': max,
      ...(max > 0 && {
        onMouseDown: (ev: X11MouseEvent<DrawnNode>) => {
          if (ev.button !== 1) return;
          ev.capturePointer();
          dragging.current = true;
          onHold(true);
          slide(ev);
        },
        onMouseMove: (ev: X11MouseEvent<DrawnNode>) => {
          if (dragging.current) slide(ev);
        },
        onMouseUp: () => {
          if (!dragging.current) return;
          dragging.current = false;
          onHold(false);
        },
      }),
      style: [{ height: 20, justifyContent: 'center' }, props.style],
    } as never,
    hx(
      'box',
      {
        style: {
          height: 4,
          borderRadius: 2,
          backgroundColor: look.track,
          pointerEvents: 'none',
          flexDirection: 'row',
          alignItems: 'center',
        },
      },
      hx('box', {
        style: {
          width: `${share * 100}%`,
          height: 4,
          borderRadius: 2,
          backgroundColor: look.ink,
        },
      }),
      max > 0
        ? hx('box', {
            style: {
              position: 'absolute',
              left: `${share * 100}%`,
              marginLeft: -5,
              top: -3,
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: look.ink,
            },
          })
        : null,
    ),
  );
}

type Icon =
  'play' | 'pause' | 'sound' | 'silent' | 'picture' | 'grow' | 'shrink';

interface GlyphContext {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  beginPath?(): void;
  moveTo?(x: number, y: number): void;
  lineTo?(x: number, y: number): void;
  closePath?(): void;
  fill?(): void;
  stroke?(): void;
  fillRect(x: number, y: number, width: number, height: number): void;
}

function glyph(icon: Icon, ink: string): ReactNode {
  return hx('canvas', {
    // a new icon is a new drawing
    key: icon,
    style: { width: ICON, height: ICON, pointerEvents: 'none' },
    onDraw: (ctx, box) =>
      drawGlyph(ctx as unknown as GlyphContext, icon, ink, box.width / ICON),
  });
}

/** An icon on a grid of 14 by 14, `u` device pixels a unit. */
export function drawGlyph(
  ctx: GlyphContext,
  icon: Icon,
  ink: string,
  u: number,
): void {
  if (!ctx.beginPath || !ctx.moveTo || !ctx.lineTo || !ctx.fill) return;
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5 * u;
  const path = (points: readonly number[]): void => {
    ctx.moveTo!(points[0] * u, points[1] * u);
    for (let i = 2; i < points.length; i += 2) {
      ctx.lineTo!(points[i] * u, points[i + 1] * u);
    }
  };
  const fill = (...points: number[]): void => {
    ctx.beginPath!();
    path(points);
    ctx.closePath?.();
    ctx.fill!();
  };
  const line = (...points: number[]): void => {
    ctx.beginPath!();
    path(points);
    ctx.stroke?.();
  };
  const rect = (x: number, y: number, w: number, h: number): void =>
    ctx.fillRect(x * u, y * u, w * u, h * u);
  switch (icon) {
    case 'play':
      fill(3, 1, 12.5, 7, 3, 13);
      break;
    case 'pause':
      rect(3, 1.5, 3, 11);
      rect(8, 1.5, 3, 11);
      break;
    case 'sound':
    case 'silent':
      fill(1, 4.5, 3.5, 4.5, 7.5, 1.5, 7.5, 12.5, 3.5, 9.5, 1, 9.5);
      if (icon === 'sound') {
        line(9.5, 4.5, 10.5, 7, 9.5, 9.5);
        line(11.5, 2.5, 13, 7, 11.5, 11.5);
      } else {
        line(9, 5, 13, 9);
        line(13, 5, 9, 9);
      }
      break;
    case 'picture':
      line(6, 11.5, 1, 11.5, 1, 2.5, 13, 2.5, 13, 6);
      rect(7.5, 7.5, 6, 4.75);
      break;
    case 'grow':
      line(1, 5, 1, 1, 5, 1);
      line(9, 1, 13, 1, 13, 5);
      line(13, 9, 13, 13, 9, 13);
      line(5, 13, 1, 13, 1, 9);
      break;
    case 'shrink':
      line(1, 5, 5, 5, 5, 1);
      line(9, 1, 9, 5, 13, 5);
      line(13, 9, 9, 9, 9, 13);
      line(5, 13, 5, 9, 1, 9);
      break;
  }
}
