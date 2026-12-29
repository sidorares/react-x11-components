// A headset that is a few fields: what `HtmlDevices.xr` is handed by a test,
// which sets where everything is and asks for each frame itself.

import type {
  HtmlXR,
  HtmlXRDevice,
  HtmlXRFrame,
  HtmlXRPicture,
  HtmlXRPose,
  HtmlXRSessionEvents,
  HtmlXRView,
} from '../src/html/webxr.js';

export const at = (x: number, y: number, z: number): HtmlXRPose => ({
  position: [x, y, z],
  orientation: [0, 0, 0, 1],
});

const eye = (name: 'left' | 'right', x: number): HtmlXRView => ({
  eye: name,
  offset: at(x, 0, 0),
  // a tangent of 1 each way but outwards, where it is 2
  fov: {
    left: Math.atan(name === 'left' ? 2 : 1),
    right: Math.atan(name === 'left' ? 1 : 2),
    up: Math.PI / 4,
    down: Math.PI / 4,
  },
  width: 100,
  height: 80,
});

export class FakeHeadset implements HtmlXR {
  frame: HtmlXRFrame = {
    viewer: at(0, 0, 0),
    views: [eye('left', -0.03), eye('right', 0.03)],
  };
  pictures: HtmlXRPicture[] = [];
  /** What each session asked for, and how many were ended by the page. */
  opened: { mode: string; features: readonly string[]; origin: string }[] = [];
  ended = 0;
  events: HtmlXRSessionEvents | null = null;
  /** The headset's owner says no. */
  refuses = false;
  onSubmit: ((picture: HtmlXRPicture) => void) | null = null;
  private _changed = new Set<() => void>();
  private _there: HtmlXRDevice | null = {
    modes: ['inline', 'immersive-vr'],
    features: ['local', 'local-floor', 'bounded-floor'],
    scale: 0.5,
    open: (mode, features, origin, events) => {
      if (this.refuses) return null;
      this.opened.push({ mode, features, origin });
      this.events = events;
      return {
        // a page keeps what it is told of a frame: said once a frame
        frame: () => {
          const now = this.frame;
          this.frame = {
            ...now,
            reset: false,
            inputs: now.inputs?.map((i) => ({
              ...i,
              selected: false,
              squeezed: false,
            })),
          };
          return now;
        },
        next: (draw) => draw(),
        submit: (picture) => {
          this.pictures.push(picture);
          this.onSubmit?.(picture);
        },
        end: () => {
          this.ended += 1;
        },
      };
    },
  };

  device(): HtmlXRDevice | null {
    return this._there;
  }
  watch(changed: () => void): () => void {
    this._changed.add(changed);
    return () => this._changed.delete(changed);
  }
  unplug(): void {
    this._there = null;
    this.events?.ended();
    for (const tell of this._changed) tell();
  }
}
