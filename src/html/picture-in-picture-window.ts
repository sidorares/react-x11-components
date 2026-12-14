// A host for Picture-in-Picture (`HtmlPictureInPicture`): an always-on-top
// `<window>` showing the video a page asked to show there, through core's
// own `<video>`, so it plays in the window on every backend core plays one.
//
//   const pip = usePictureInPictureWindow();
//   <>
//     <window>…<Html scripts={{ pictureInPicture: pip.pictureInPicture }} />…</window>
//     {pip.window}
//   </>
//
// A top-level window cannot be a child of the window the document is in —
// a `<window>` inside another is a child window — so the window is handed
// back for the application to render beside its own, at its root.

import React from 'react';
import type { ReactNode } from 'react';
import type { WindowResizeEvent } from 'react-x11';

import { hx } from './hx.js';
import type {
  HtmlPictureInPicture,
  HtmlPictureInPicturePicture,
  HtmlPictureInPictureSize,
} from './picture-in-picture.js';

export interface PictureInPictureWindowOptions {
  /** The window's width as it opens, in logical pixels; its height is the
   *  video's aspect at that width. Default 400. */
  width?: number;
  /** Its title. Default `'Picture in picture'`. */
  title?: string;
}

export interface PictureInPictureWindow {
  /** What `<Html scripts>` is handed as `pictureInPicture`. */
  pictureInPicture: HtmlPictureInPicture;
  /** The window while a video is in it, else null: render it at the root of
   *  the application's tree, beside its own window. */
  window: ReactNode;
}

interface Shown {
  picture: HtmlPictureInPicturePicture | null;
  size: HtmlPictureInPictureSize;
  /** Which opening it is: a new one is a new window. */
  n: number;
}

/** A Picture-in-Picture host whose window is core's `<window alwaysOnTop>`
 *  with the page's video in it. */
export function usePictureInPictureWindow(
  options: PictureInPictureWindowOptions = {},
): PictureInPictureWindow {
  const [shown, setShown] = React.useState<Shown | null>(null);
  const listeners = React.useRef(
    new Set<(size: HtmlPictureInPictureSize | null) => void>(),
  ).current;
  const opened = React.useRef(0);
  const width = options.width ?? 400;
  const pictureInPicture = React.useMemo<HtmlPictureInPicture>(
    () => ({
      async open(video) {
        const w = Math.max(80, Math.round(width));
        const h =
          video.width > 0 && video.height > 0
            ? Math.max(45, Math.round((w * video.height) / video.width))
            : Math.round((w * 9) / 16);
        const size = { width: w, height: h };
        opened.current += 1;
        setShown({ picture: video.picture ?? null, size, n: opened.current });
        return size;
      },
      close() {
        setShown(null);
      },
      watch(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    }),
    [width, listeners],
  );
  const tell = (size: HtmlPictureInPictureSize | null): void => {
    for (const listener of [...listeners]) listener(size);
  };
  const window = shown
    ? hx(
        'window',
        {
          key: `pip:${shown.n}`,
          title: options.title ?? 'Picture in picture',
          width: shown.size.width,
          height: shown.size.height,
          alwaysOnTop: true,
          windowType: 'utility',
          style: { backgroundColor: '#000' },
          // the user closed it: the page hears `leavepictureinpicture`
          onCloseRequest: () => {
            setShown(null);
            tell(null);
          },
          onResize: (ev: WindowResizeEvent) => {
            if (!ev.resized) return;
            const size = { width: ev.width, height: ev.height };
            setShown((was) => (was ? { ...was, size } : was));
            tell(size);
          },
        },
        React.createElement(PictureView, {
          picture: shown.picture,
          size: shown.size,
        }),
      )
    : null;
  return { pictureInPicture, window };
}

/** The picture, drawn again as it says it changed. */
function PictureView(props: {
  picture: HtmlPictureInPicturePicture | null;
  size: HtmlPictureInPictureSize;
}): ReactNode {
  const { picture, size } = props;
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => picture?.watch(redraw), [picture]);
  return hx(
    'box',
    { style: { width: size.width, height: size.height, flexGrow: 1 } },
    picture?.render(size) ?? null,
  );
}
