// The headset a page's WebXR runs on: the seam an application hands in
// (`HtmlDevices.xr`), which this package has nothing behind. OpenXR, a
// simulator, a phone over a socket: whichever it is, it says what it can do,
// where the viewer and its controllers are as each frame starts, and takes the
// frame a page drew. With none handed in a page has no `navigator.xr`.
//
// Poses are in the device's own space: a right-handed one of metres, y up and
// forward at -z, whose origin is where a page's `local` space has its own.

/** A session's kind (WebXR Device API, `XRSessionMode`). */
export type HtmlXRMode = 'inline' | 'immersive-vr' | 'immersive-ar';

/** Where something is, and which way it faces. */
export interface HtmlXRPose {
  /** Metres: x, y, z. */
  position: readonly [number, number, number];
  /** A quaternion: x, y, z, w. */
  orientation: readonly [number, number, number, number];
  /** The position is a guess and no measurement, as a neck model's is. */
  emulated?: boolean;
  /** Metres a second, where the device measures it. */
  linearVelocity?: readonly [number, number, number];
  /** Radians a second about each axis, where the device measures it. */
  angularVelocity?: readonly [number, number, number];
}

/** One picture of a frame: an eye's, or an observer's. */
export interface HtmlXRView {
  eye: 'none' | 'left' | 'right';
  /** Where the view is from the viewer. */
  offset: HtmlXRPose;
  /** How far the view reaches from straight ahead, in radians, each angle
   *  counted outwards. */
  fov: { left: number; right: number; up: number; down: number };
  /** The pixels it is best drawn at. */
  width: number;
  height: number;
  /** One a session has only where the page asked for `secondary-views`. */
  secondary?: boolean;
  /** What someone else is shown of an `immersive-ar` session. */
  firstPersonObserver?: boolean;
  /** The part of the view the lenses show, as triangles at z = -1: a page is
   *  told as it changes. */
  mask?: {
    /** x and y of each corner. */
    vertices: readonly number[];
    /** Three corners a triangle. */
    indices: readonly number[];
  } | null;
}

/** A controller, a gaze, or a touch of the screen. */
export interface HtmlXRInput {
  /** The same for as long as it is the same one. */
  id: number;
  handedness: 'none' | 'left' | 'right';
  targetRayMode: 'gaze' | 'tracked-pointer' | 'screen' | 'transient-pointer';
  /** What it is, the most specific name first (the WebXR input profiles
   *  registry): `['oculus-touch-v3', 'generic-trigger-squeeze-thumbstick']`. */
  profiles: readonly string[];
  /** Where it points from, or null while that is not known. */
  targetRay: HtmlXRPose | null;
  /** Where it is held; null while that is not known, and left out for what is
   *  not held. */
  grip?: HtmlXRPose | null;
  /** Its main button is down. */
  select?: boolean;
  /** Its main button was pressed and let go since the frame before, whether
   *  or not that frame saw it down. */
  selected?: boolean;
  /** Its grip button, the same two ways. */
  squeeze?: boolean;
  squeezed?: boolean;
  /** Its buttons and sticks, in the order of Gamepad's `xr-standard`. */
  gamepad?: {
    buttons: readonly { pressed: boolean; touched: boolean; value: number }[];
    axes: readonly number[];
  } | null;
}

/** How everything stands as a frame starts. */
export interface HtmlXRFrame {
  /** Where the viewer is, or null while tracking is lost. */
  viewer: HtmlXRPose | null;
  /** The views, side by side in the page's frame in this order. */
  views: readonly HtmlXRView[];
  inputs?: readonly HtmlXRInput[];
  /** The floor under the origin, where the device knows it: else a page's
   *  floor is a standing height below. */
  floor?: HtmlXRPose | null;
  /** The room to move in: x and z of each corner, about the floor. */
  bounds?: readonly (readonly [number, number])[] | null;
  /** The origin moved since the frame before, as a user recentred. */
  reset?: boolean;
}

/** A page's finished frame, handed over once its callbacks have run. */
export interface HtmlXRPicture {
  width: number;
  height: number;
  /** Which part each view was drawn in, in pixels, the origin at the bottom
   *  left as GL has it. */
  views: readonly {
    eye: 'none' | 'left' | 'right';
    x: number;
    y: number;
    width: number;
    height: number;
  }[];
  /** The frame where it was drawn, on the GPU: on a Mac an IOSurface any
   *  process may look up by its id, its bottom row first, and one of three
   *  taken in turn, so it stands until the second frame after this one. Null
   *  where the page's GL cannot share one, or draws nothing. */
  surface: { kind: 'iosurface'; id: number } | null;
  /** The frame's pixels, straight RGBA with the top row first: a copy off the
   *  GPU, for an application that has no other use for it. Only while
   *  `submit` runs, and null after or where the page has no GL. */
  read(): Uint8ClampedArray | null;
}

/** What a session tells the page of. */
export interface HtmlXRSessionEvents {
  /** The page's frames show, show under something of the system's, or do
   *  not. */
  visibility(state: 'visible' | 'visible-blurred' | 'hidden'): void;
  /** The session is over: the user took the headset off or it went. */
  ended(): void;
}

/** A page's hold on the device. */
export interface HtmlXRSession {
  /** How everything stands now, asked as each frame starts. */
  frame(): HtmlXRFrame;
  /** Calls back once, when the device wants the next frame started: the
   *  headset's rate is the session's. An inline session is never asked, since
   *  its frames are the window's. */
  next(draw: () => void): void;
  /** A finished frame of an immersive session. */
  submit?(picture: HtmlXRPicture): void;
  /** The page let the device go, or went. */
  end(): void;
}

/** The device. */
export interface HtmlXRDevice {
  modes: readonly HtmlXRMode[];
  /** What it can do of what a page asks for by name: `local`, `local-floor`,
   *  `bounded-floor`, `unbounded`, `secondary-views`. */
  features: readonly string[];
  /** How the page's pixels meet the world: `opaque` where left out. */
  blendMode?: 'opaque' | 'alpha-blend' | 'additive';
  /** Where a page's controls belong: `world-space` where left out. */
  interactionMode?: 'screen-space' | 'world-space';
  /** What a page's frame is drawn at unless it asks, as a part of the views'
   *  own pixels: 1 where left out. */
  scale?: number;
  /** Starts a session for a page of `origin`, or refuses with null. **This is
   *  where a user is asked**: a page has pressed something, and no more, by the
   *  time this runs, and what the device then says is where the user's head and
   *  hands are. */
  open(
    mode: HtmlXRMode,
    features: readonly string[],
    origin: string,
    events: HtmlXRSessionEvents,
  ): HtmlXRSession | null | Promise<HtmlXRSession | null>;
}

/** What an application hands in. */
export interface HtmlXR {
  /** The device there is now, or null. */
  device(): HtmlXRDevice | null;
  /** Be told that it came, went or changed. Answers how to stop. */
  watch?(changed: () => void): () => void;
}
