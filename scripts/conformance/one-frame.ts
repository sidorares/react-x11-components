// One frame at a time for a window the runner steps with `act()`.

/** What of a react-x11 window node this stands in for (its `src/nodes/
 *  window/flush.js`). */
export interface FrameNode {
  _scheduled: boolean;
  destroyed?: boolean;
  window: { requestAnimationFrame?(run: () => void): unknown } | null;
  _requestFrame(): void;
  flush(): void;
}

/**
 * Have a frame a window asks for take the place of the one on its way.
 *
 * `act()` ends by running each window's frame out of band, and clears
 * `_scheduled` to do it, so an animation that asks for its next frame from
 * inside that one asks beside the frame already coming. Both go on asking:
 * each `act()` over a page with a `<progress>` of no value left one more
 * endless run of frames, until a step took seconds and the page's tests ran
 * out of time (WPT's invalid-element-types). The fault is
 * `react-x11/test`'s; this goes once its frames do this themselves.
 */
export function oneFrameAtATime(node: FrameNode): void {
  let latest = 0;
  node._requestFrame = () => {
    if (node._scheduled || node.destroyed || !node.window) return;
    node._scheduled = true;
    latest += 1;
    const mine = latest;
    const run = (): void => {
      // another was asked for since, which draws what this would have
      if (mine !== latest) return;
      node._scheduled = false;
      node.flush();
    };
    if (node.window.requestAnimationFrame) {
      node.window.requestAnimationFrame(run);
    } else setImmediate(run);
  };
}
