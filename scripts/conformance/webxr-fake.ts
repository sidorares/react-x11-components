// The headset the WebXR tests drive (WebXR Test API, `navigator.xr.test`): the
// half a page holds, which keeps what a test set and says it on the console as
// it is set, and the half the page's `<Html>` is handed as `devices.xr`.
//
// Chromium's own fake is `resources/chromium/webxr-test.js`, over Mojo, and
// what a test may lean on of it is kept: what it takes for each default, and
// that a gaze or a tap's ray goes with the viewer once it is set. Worlds,
// anchors, light, depth and the camera are left out, as `<Html>` has none.

import type {
  HtmlXR,
  HtmlXRDevice,
  HtmlXRFrame,
  HtmlXRInput,
  HtmlXRMode,
  HtmlXRPose,
  HtmlXRSessionEvents,
  HtmlXRView,
} from '../../src/html/webxr.js';

/** What a line of the page's half starts with on its console. */
export const XR_MARK = '\u0001XR';

/** The page's half, for a page under `/webxr/`, after the harness's report. */
export const XR_TEST = `(function () {
  if (!navigator.xr || navigator.xr.test) return;
  var ids = 0;
  function say(o) { console.log(${JSON.stringify(XR_MARK)} + JSON.stringify(o)); }
  // testdriver, which few of the tests load themselves
  var driven;
  function driver() {
    if (window.test_driver) return Promise.resolve();
    return driven || (driven = ['testdriver.js', 'testdriver-vendor.js'].reduce(function (before, name) {
      return before.then(function () {
        return new Promise(function (go, no) {
          var script = document.createElement('script');
          script.src = '/resources/' + name;
          script.onload = go;
          script.onerror = no;
          document.head.appendChild(script);
        });
      });
    }, Promise.resolve()));
  }
  function rigid(origin, emulated) {
    return { position: origin.position.slice(0, 3), orientation: origin.orientation.slice(0, 4), emulated: !!emulated };
  }
  function viewOf(secondary) {
    return function (v) {
      var fov = v.fieldOfView, m = v.projectionMatrix;
      if (fov) {
        fov = { left: fov.leftDegrees, right: fov.rightDegrees, up: fov.upDegrees, down: fov.downDegrees };
        for (var k in fov) fov[k] = fov[k] * Math.PI / 180;
      } else {
        fov = { left: Math.atan((1 - m[8]) / m[0]), right: Math.atan((1 + m[8]) / m[0]),
          up: Math.atan((1 + m[9]) / m[5]), down: Math.atan((1 - m[9]) / m[5]) };
      }
      return { eye: v.eye, offset: rigid(v.viewOffset), fov: fov, width: v.resolution.width, height: v.resolution.height,
        secondary: secondary, firstPersonObserver: !!v.isFirstPersonObserver, mask: v.visibilityMask || null };
    };
  }
  var BUTTONS = { grip: 1, touchpad: 2, thumbstick: 3, 'optional-button': 4, 'optional-thumbstick': 5 };
  var AXES = { touchpad: 0, thumbstick: 2, 'optional-thumbstick': 4 };

  function InputController(device, init) {
    if (!init.pointerOrigin) throw new TypeError('FakeXRInputSourceInit.pointerOrigin is required.');
    var self = this, on = true;
    var state = { id: ++ids, handedness: init.handedness, targetRayMode: init.targetRayMode, profiles: init.profiles || [],
      select: !!init.selectionStarted, selected: init.selectionClicked ? 1 : 0, squeeze: false, squeezed: 0,
      ray: null, from: null, grip: null, gamepad: null };
    var supported = {};
    function changed() { device.input(state, on); }
    function pad(type, b) {
      var i = BUTTONS[type];
      state.gamepad.buttons[i] = { pressed: !!b.pressed, touched: !!b.touched, value: b.pressedValue || 0 };
      if (type in AXES) {
        state.gamepad.axes[AXES[type]] = b.xValue || 0;
        state.gamepad.axes[AXES[type] + 1] = b.yValue || 0;
      }
    }
    function main() {
      if (state.gamepad) state.gamepad.buttons[0] = { pressed: state.select, touched: state.select, value: state.select ? 1 : 0 };
    }
    self.setHandedness = function (v) { state.handedness = v; changed(); };
    self.setTargetRayMode = function (v) { state.targetRayMode = v; changed(); };
    self.setProfiles = function (v) { state.profiles = v; changed(); };
    self.setGripOrigin = function (at, emulated) { state.grip = rigid(at, emulated); changed(); };
    self.clearGripOrigin = function () { state.grip = null; changed(); };
    self.setPointerOrigin = function (at, emulated) {
      state.ray = rigid(at, emulated);
      state.from = device.viewer();
      changed();
    };
    self.disconnect = function () { on = false; changed(); };
    self.reconnect = function () { on = true; changed(); };
    self.startSelection = function () { state.select = true; main(); changed(); };
    self.endSelection = function () {
      if (!state.select) throw new Error('Attempted to end selection which was not started');
      state.select = false;
      state.selected++;
      main();
      changed();
    };
    self.simulateSelect = function () { state.selected++; changed(); };
    self.setSupportedButtons = function (list) {
      state.gamepad = null;
      supported = {};
      if (list && list.length) {
        state.gamepad = { buttons: [], axes: [] };
        main();
        list.forEach(function (b) { supported[b.buttonType] = true; pad(b.buttonType, b); });
        var g = state.gamepad;
        for (var i = 0; i < g.buttons.length; i++) g.buttons[i] = g.buttons[i] || { pressed: false, touched: false, value: 0 };
        for (var j = 0; j < g.axes.length; j++) g.axes[j] = g.axes[j] || 0;
      }
      changed();
    };
    self.updateButtonState = function (b) {
      if (!supported[b.buttonType]) throw new Error('Tried to update state on an unsupported button');
      if (b.buttonType === 'grip') {
        if (!b.pressed && state.gamepad.buttons[1].pressed) state.squeezed++;
        state.squeeze = !!b.pressed;
      }
      pad(b.buttonType, b);
      changed();
    };
    self.setPointerOrigin(init.pointerOrigin);
    if (init.gripOrigin) self.setGripOrigin(init.gripOrigin);
    self.setSupportedButtons(init.supportedButtons);
  }

  function DeviceController(init) {
    var self = this;
    var modes = init.supportedModes ? init.supportedModes.slice() : ['inline'].concat(init.supportsImmersive ? ['immersive-vr'] : []);
    var state = { id: ++ids, modes: modes.length ? modes : ['inline'], features: (init.supportedFeatures || []).slice(),
      blendMode: init.environmentBlendMode, interactionMode: init.interactionMode,
      viewer: null, floor: null, bounds: null, views: [], inputs: [], resets: 0 };
    var made = false;
    function changed() { if (made) say({ state: state }); }
    // what a test reads of Chromium's fake to know the default scale
    self.defaultFramebufferScale_ = 0.7;
    self.setViews = function (primary, secondary) {
      state.views = (primary || []).map(viewOf(false)).concat((secondary || []).map(viewOf(true)));
      changed();
    };
    self.setViewerOrigin = function (at, emulated) { state.viewer = rigid(at, emulated); changed(); };
    self.clearViewerOrigin = function () { state.viewer = null; changed(); };
    self.setFloorOrigin = function (at) { state.floor = rigid(at); changed(); };
    self.clearFloorOrigin = function () { state.floor = null; changed(); };
    self.setBoundsGeometry = function (bounds) {
      if (bounds && bounds.length < 3) throw new Error('Bounds must have a length of at least 3');
      state.bounds = bounds ? bounds.map(function (p) { return [p.x, p.z]; }) : null;
      changed();
    };
    self.simulateResetPose = function () { state.resets++; changed(); };
    self.simulateVisibilityChange = function (to) { say({ id: state.id, visibility: to }); };
    self.simulateInputSourceConnection = function (input) {
      return new InputController({
        viewer: function () { return state.viewer; },
        input: function (now, on) {
          var i = state.inputs.findIndex(function (was) { return was.id === now.id; });
          if (on && i < 0) state.inputs.push(now);
          else if (!on && i >= 0) state.inputs.splice(i, 1);
          changed();
        }
      }, input);
    };
    self.disconnect = function () { say({ id: state.id, gone: true }); return Promise.resolve(); };
    if (init.viewerOrigin) self.setViewerOrigin(init.viewerOrigin);
    if (init.floorOrigin) self.setFloorOrigin(init.floorOrigin);
    self.setBoundsGeometry(init.boundsCoordinates);
    self.setViews(init.views, init.secondaryViews);
    made = true;
    changed();
  }

  navigator.xr.test = {
    simulateDeviceConnection: function (init) {
      return new Promise(function (go) { go(new DeviceController(init)); });
    },
    disconnectAllDevices: function () { say({ gone: true }); return Promise.resolve(); },
    simulateUserActivation: function (callback) {
      var button = document.createElement('button');
      button.textContent = 'click to continue test';
      button.style.cssText = 'display:block;font-size:20px;padding:10px';
      button.onclick = function () { callback(); button.remove(); };
      document.body.appendChild(button);
      driver().then(function () { return test_driver.click(button); });
    },
    Debug: function () {}
  };
})();`;

type Quad = readonly [number, number, number, number];
type Triple = readonly [number, number, number];

const turn = (q: Quad, v: Triple): [number, number, number] => {
  const [x, y, z, w] = q;
  const t = [
    2 * (y * v[2] - z * v[1]),
    2 * (z * v[0] - x * v[2]),
    2 * (x * v[1] - y * v[0]),
  ];
  return [
    v[0] + w * t[0] + y * t[2] - z * t[1],
    v[1] + w * t[1] + z * t[0] - x * t[2],
    v[2] + w * t[2] + x * t[1] - y * t[0],
  ];
};
/** `b`, which is in `a`'s space, in the space `a` is in. */
const within = (a: HtmlXRPose, b: HtmlXRPose): HtmlXRPose => {
  const [ax, ay, az, aw] = a.orientation;
  const [bx, by, bz, bw] = b.orientation;
  const p = turn(a.orientation, b.position);
  return {
    position: [
      a.position[0] + p[0],
      a.position[1] + p[1],
      a.position[2] + p[2],
    ],
    orientation: [
      aw * bx + ax * bw + ay * bz - az * by,
      aw * by - ax * bz + ay * bw + az * bx,
      aw * bz + ax * by - ay * bx + az * bw,
      aw * bw - ax * bx - ay * by - az * bz,
    ],
  };
};
const inverted = ({ position, orientation }: HtmlXRPose): HtmlXRPose => {
  const [x, y, z, w] = orientation;
  const p = turn([-x, -y, -z, w], position);
  return { position: [-p[0], -p[1], -p[2]], orientation: [-x, -y, -z, w] };
};

interface InputState {
  id: number;
  handedness: HtmlXRInput['handedness'];
  targetRayMode: HtmlXRInput['targetRayMode'];
  profiles: string[];
  select: boolean;
  /** How many times it was pressed and let go, ever. */
  selected: number;
  squeeze: boolean;
  squeezed: number;
  ray: HtmlXRPose;
  /** Where the viewer was as the ray was set. */
  from: HtmlXRPose | null;
  grip: HtmlXRPose | null;
  gamepad: NonNullable<HtmlXRInput['gamepad']> | null;
}
interface DeviceState {
  id: number;
  modes: HtmlXRMode[];
  features: string[];
  blendMode?: HtmlXRDevice['blendMode'];
  interactionMode?: HtmlXRDevice['interactionMode'];
  viewer: HtmlXRPose | null;
  floor: HtmlXRPose | null;
  bounds: [number, number][] | null;
  views: HtmlXRView[];
  inputs: InputState[];
  resets: number;
}

/** The host's half: the devices a page's tests connected. */
export class RunnerHeadsets implements HtmlXR {
  private readonly _states = new Map<number, DeviceState>();
  private readonly _open = new Map<HtmlXRSessionEvents, number>();
  private readonly _watchers = new Set<() => void>();

  /** A line of the page's half, or false for one that is not. */
  heard(text: string): boolean {
    if (!text.startsWith(XR_MARK)) return false;
    const said = JSON.parse(text.slice(XR_MARK.length)) as {
      state?: DeviceState;
      id?: number;
      visibility?: 'visible' | 'visible-blurred' | 'hidden';
      gone?: boolean;
    };
    if (said.state) {
      const known = this._states.has(said.state.id);
      this._states.set(said.state.id, said.state);
      if (!known) this._changed();
    } else if (said.gone) {
      const ids = said.id === undefined ? [...this._states.keys()] : [said.id];
      for (const id of ids) this._states.delete(id);
      for (const [events, id] of this._open) {
        if (ids.includes(id)) events.ended();
      }
      this._changed();
    } else if (said.visibility) {
      for (const [events, id] of this._open) {
        if (id === said.id) events.visibility(said.visibility);
      }
    }
    return true;
  }
  private _changed(): void {
    for (const tell of this._watchers) tell();
  }
  watch(changed: () => void): () => void {
    this._watchers.add(changed);
    return () => this._watchers.delete(changed);
  }

  device(): HtmlXRDevice | null {
    const [state] = this._states.values();
    if (!state) return null;
    const { id, modes, features, blendMode, interactionMode } = state;
    return {
      modes,
      features,
      blendMode: blendMode ?? undefined,
      interactionMode: interactionMode ?? undefined,
      scale: 0.7,
      open: (mode, _features, _origin, events) => {
        this._open.set(events, id);
        const told = { resets: state.resets, presses: new Map() } as Told;
        let last = state;
        return {
          frame: () => frameOf((last = this._states.get(id) ?? last), told),
          // a while after it is asked for, as Chromium's gives one
          next: (draw) => void setTimeout(draw, 3),
          end: () => void this._open.delete(events),
        };
      },
    };
  }
}

/** What a session has been told of already. */
interface Told {
  resets: number;
  presses: Map<number, [number, number]>;
}
function frameOf(state: DeviceState, told: Told): HtmlXRFrame {
  const { viewer, floor, bounds, views, resets } = state;
  const reset = resets > told.resets;
  told.resets = resets;
  return {
    viewer,
    floor,
    bounds,
    views,
    reset,
    inputs: state.inputs.map((input): HtmlXRInput => {
      const { id, targetRayMode, ray, from, grip, gamepad } = input;
      const [selects, squeezes] = told.presses.get(id) ?? [0, 0];
      told.presses.set(id, [input.selected, input.squeezed]);
      const pointing = targetRayMode === 'tracked-pointer';
      const targetRay =
        pointing || !from || !viewer
          ? ray
          : within(viewer, within(inverted(from), ray));
      return {
        id,
        handedness: input.handedness,
        targetRayMode,
        profiles: input.profiles,
        targetRay: {
          ...targetRay,
          emulated: !!(ray.emulated || grip?.emulated),
        },
        // a controller has a grip whether or not anyone knows where
        ...(grip || pointing ? { grip } : {}),
        select: input.select,
        selected: input.selected > selects,
        squeeze: input.squeeze,
        squeezed: input.squeezed > squeezes,
        gamepad,
      };
    }),
  };
}
