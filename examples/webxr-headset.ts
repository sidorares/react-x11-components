// A headset that is a window: what `HtmlDevices.xr` is handed where there is no
// real one. Where the wearer looks and stands is what the application sets
// (`look`, `walk`), one controller points where they look, and what a page
// draws is handed to `show`. A device of OpenXR's is this shape with its own
// poses, and shows `picture.surface` rather than read it.

import type {
  HtmlXR,
  HtmlXRDevice,
  HtmlXRPicture,
  HtmlXRPose,
  HtmlXRView,
} from '../src/html/index.js';

/** Half of how far apart a wearer's eyes are, in metres. */
const EYE = 0.032;
const HEIGHT = 1.6;

export class SimulatedHeadset implements HtmlXR {
  /** A page's frame, once it is drawn. */
  show: (picture: HtmlXRPicture) => void = () => {};
  /** Whether a page has a session. */
  onSession: (on: boolean) => void = () => {};
  /** Frames a second: the headset sets the pace. */
  rate = 60;

  private _yaw = 0;
  private _pitch = 0;
  private _at: [number, number] = [0, 0];
  private _held = false;
  private _clicked = false;
  private _over: (() => void) | null = null;

  constructor(
    readonly eyeWidth: number,
    readonly eyeHeight: number,
  ) {}

  /** Turns the wearer's head, in radians. */
  look(right: number, up: number): void {
    this._yaw -= right;
    this._pitch = Math.min(1.5, Math.max(-1.5, this._pitch + up));
  }
  /** Walks, in metres, the way the wearer faces. */
  walk(right: number, forward: number): void {
    const [s, c] = [Math.sin(this._yaw), Math.cos(this._yaw)];
    this._at = [
      this._at[0] + right * c - forward * s,
      this._at[1] - right * s - forward * c,
    ];
  }
  /** The controller's trigger. */
  trigger(down: boolean): void {
    if (this._held && !down) this._clicked = true;
    this._held = down;
  }
  /** The wearer takes it off. */
  takeOff(): void {
    this._over?.();
  }

  private _head(): HtmlXRPose {
    const [sy, cy] = [Math.sin(this._yaw / 2), Math.cos(this._yaw / 2)];
    const [sx, cx] = [Math.sin(this._pitch / 2), Math.cos(this._pitch / 2)];
    return {
      // the origin is where the wearer's head began
      position: [this._at[0], 0, this._at[1]],
      orientation: [cy * sx, sy * cx, -sy * sx, cy * cx],
    };
  }
  private _view(eye: 'left' | 'right'): HtmlXRView {
    const up = Math.PI / 4;
    const across = Math.atan(this.eyeWidth / this.eyeHeight);
    return {
      eye,
      offset: {
        position: [eye === 'left' ? -EYE : EYE, 0, 0],
        orientation: [0, 0, 0, 1],
      },
      fov: { left: across, right: across, up, down: up },
      width: this.eyeWidth,
      height: this.eyeHeight,
    };
  }

  device(): HtmlXRDevice {
    return {
      modes: ['inline', 'immersive-vr'],
      features: ['local', 'local-floor'],
      open: (mode, _features, _origin, events) => {
        // a real one asks its wearer here
        const immersive = mode !== 'inline';
        let timer: ReturnType<typeof setTimeout> | undefined;
        if (immersive) {
          this._over = () => events.ended();
          this.onSession(true);
        }
        return {
          frame: () => {
            const viewer = this._head();
            const selected = this._clicked;
            this._clicked = false;
            const [x, , z] = viewer.position;
            // held a little below, pointing where the wearer looks
            const hand: HtmlXRPose = {
              position: [x + 0.1, -0.2, z],
              orientation: viewer.orientation,
            };
            return {
              viewer,
              views: [this._view('left'), this._view('right')],
              floor: { position: [0, -HEIGHT, 0], orientation: [0, 0, 0, 1] },
              inputs: [
                {
                  id: 1,
                  handedness: 'right',
                  targetRayMode: 'tracked-pointer',
                  profiles: ['generic-trigger'],
                  targetRay: hand,
                  grip: hand,
                  select: this._held,
                  selected,
                },
              ],
            };
          },
          next: (draw) => {
            timer = setTimeout(draw, 1000 / this.rate);
          },
          submit: (picture) => this.show(picture),
          end: () => {
            clearTimeout(timer);
            if (!immersive) return;
            this._over = null;
            this.onSession(false);
          },
        };
      },
    };
  }
}
