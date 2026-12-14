// What shows a page's video in a window of its own: the seam `<Html scripts>`
// asks when a page calls `video.requestPictureInPicture()`
// (Picture-in-Picture, W3C).
//
// With no `scripts.pictureInPicture` a document's `pictureInPictureEnabled` is
// false and every request is refused with `NotSupportedError`, as in a browser
// that has no such window. A host that hands one opens a window the size it
// chooses for a video of the size the page's is, says how big it came out, and
// says when the user closes or resizes it. One window at a time: a second
// `open` replaces the first, as a browser shows one.
//
// What the window shows is the video itself: `open` is handed its picture
// (`HtmlPictureInPicturePicture`), core's `<video>` with the source and the
// state the document's player had, which the host renders in a window of
// its own. The document's player moves there, so the video plays on in the
// window, and the document shows where it went. `usePictureInPictureWindow`
// is a host that does all of it: an always-on-top `<window>` with the
// picture in it.

import type { ReactNode } from 'react';

/** A Picture-in-Picture window's size, in CSS pixels. */
export interface HtmlPictureInPictureSize {
  width: number;
  height: number;
}

/** A video's picture for a Picture-in-Picture window. */
export interface HtmlPictureInPicturePicture {
  /** The video as core's elements, filling a box of `size`: a host renders
   *  it in its window, and again whenever `watch` says it changed. Null
   *  while there is nothing to show — a video whose element is not laid
   *  out — or once the picture went back to the document. */
  render(size: HtmlPictureInPictureSize): ReactNode;
  /** Be told the picture changed: its source, its state, or that it went
   *  back. Answers how to stop. */
  watch(listener: () => void): () => void;
}

/** What `open` is told of the video: its size, and its picture where the
 *  document draws it. */
export interface HtmlPictureInPictureVideo extends HtmlPictureInPictureSize {
  picture?: HtmlPictureInPicturePicture;
}

export interface HtmlPictureInPicture {
  /** Open the window for a video of `video`'s size, the page's at `origin`:
   *  resolves with the window's size, rejects where it could not open. */
  open(
    video: HtmlPictureInPictureVideo,
    origin: string,
  ): Promise<HtmlPictureInPictureSize>;
  /** Close it. */
  close(): void;
  /** Be told the user resized the window, with its new size, or closed it,
   *  with null. Answers how to stop. */
  watch?(listener: (size: HtmlPictureInPictureSize | null) => void): () => void;
}
