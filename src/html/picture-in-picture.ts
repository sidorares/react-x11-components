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

/** A Picture-in-Picture window's size, in CSS pixels. */
export interface HtmlPictureInPictureSize {
  width: number;
  height: number;
}

export interface HtmlPictureInPicture {
  /** Open the window for a video of `video`'s size, the page's at `origin`:
   *  resolves with the window's size, rejects where it could not open. */
  open(
    video: HtmlPictureInPictureSize,
    origin: string,
  ): Promise<HtmlPictureInPictureSize>;
  /** Close it. */
  close(): void;
  /** Be told the user resized the window, with its new size, or closed it,
   *  with null. Answers how to stop. */
  watch?(listener: (size: HtmlPictureInPictureSize | null) => void): () => void;
}
