// The WebXR Device API, as a page's scripts see it: `navigator.xr`, its
// sessions, their frames, spaces, poses, views and input sources, and
// `XRWebGLLayer`, over the device an application handed in
// (`HtmlDevices.xr`, `src/html/webxr.ts`). Hands, hit tests, anchors, depth,
// light, planes, DOM overlays, the camera and the layers module are not here,
// and a session that requires one is refused.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and unlike
// the rest of the realm's it is no part of what a realm starts with: the host
// hands its text over the first time a page touches `navigator.xr` or an
// interface of it (`xr` op, `source`), and the realm compiles it then. A page
// that never does pays for the names.
//
// The host is asked by the `xr` op and tells the realm through `__xr`, both in
// JSON. What it says of a frame is where everything is in the device's space;
// what each is from another is worked out here.
//
// **A session's order is the page's to rely on.** As a frame starts, what
// `updateRenderState` was given comes to be, then the input sources change and
// their events fire, then spaces reset, then the callbacks run, and what they
// gave `updateRenderState` comes to be after the last of them.

/** What `installDom` hands this. */
export interface WebXRDeps {
  call(op: string, ...args: unknown[]): unknown;
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  DOMPointReadOnly: unknown;
  idlAttributes(Interface: unknown): void;
  idlOperations(
    Interface: unknown,
    required?: Record<string, number>,
    promised?: readonly string[],
  ): void;
  handlerProperty(proto: unknown, type: string): void;
  /** Dispatch a trusted event at a target. */
  fire(target: unknown, event: unknown): void;
  /** Queue a task. */
  task(fn: () => void): void;
  /** The window's `requestAnimationFrame`, unseen by the page. */
  windowFrame(fn: (time: number) => void): void;
  /** Whether the document is hidden, and a hook for when that changes. */
  hidden(): boolean;
  onVisible(fn: () => void): void;
  now(): number;
  activated(): boolean;
  /** Whether the document may use `xr-spatial-tracking`. */
  allowed(quiet?: boolean): boolean;
  /** Report what a page's callback threw. */
  report(fn: unknown, error: unknown): void;
  /** A `Gamepad`, and what sets what it reads: null once it is gone. */
  gamepad(): { gamepad: unknown; set(state: unknown): void };
  /** The WebGL facade's half (`webgl.ts`). */
  webgl: unknown;
}

/** What `installDom` has of this. */
export interface WebXRInternals {
  /** `navigator.xr`. */
  xr: unknown;
  /** The interfaces, by name. */
  classes: Record<string, unknown>;
  /** What the host says (`__xr`). */
  told(message: unknown): void;
}

/** The interfaces, which a realm names before it has them. */
export const XR_INTERFACES = [
  'XRSystem',
  'XRSession',
  'XRRenderState',
  'XRFrame',
  'XRSpace',
  'XRReferenceSpace',
  'XRBoundedReferenceSpace',
  'XRView',
  'XRViewport',
  'XRRigidTransform',
  'XRPose',
  'XRViewerPose',
  'XRInputSource',
  'XRInputSourceArray',
  'XRLayer',
  'XRWebGLLayer',
  'XRSessionEvent',
  'XRInputSourceEvent',
  'XRInputSourcesChangeEvent',
  'XRReferenceSpaceEvent',
  'XRVisibilityMaskChangeEvent',
] as const;

export function installWebXR(deps: WebXRDeps): WebXRInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const { call, EventTarget, Event, DOMException, DOMPointReadOnly, webgl } = D;
  const { fire, task } = D;
  const freeze = Object.freeze;
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const define = Object.defineProperty;

  const S = new WeakMap<object, Any>();
  /** What only this file constructs is constructed with. */
  const TOKEN = {};
  let making: Any = null;
  const make = (Class: Any, state: Any): Any => {
    making = TOKEN;
    try {
      const o = new Class();
      S.set(o, state);
      return o;
    } finally {
      making = null;
    }
  };
  const illegal = (): void => {
    if (making !== TOKEN) throw new TypeError('Illegal constructor');
    making = null;
  };
  const invalid = (message: string, name = 'InvalidStateError'): Any =>
    new DOMException(message, name);
  const enumOf = (name: string, values: string[], v: Any): string => {
    const s = `${v}`;
    if (!values.includes(s)) {
      throw new TypeError(
        `The provided value '${s}' is not a valid enum value of type ${name}.`,
      );
    }
    return s;
  };
  const finite = (v: Any): number => {
    const n = +v;
    if (!Number.isFinite(n)) {
      throw new TypeError('The provided double value is non-finite.');
    }
    return n;
  };
  const dictionary = (v: Any): Any => {
    if (v === undefined || v === null) return {};
    if (typeof v !== 'object' && typeof v !== 'function') {
      throw new TypeError('The provided value is not of type dictionary.');
    }
    return v;
  };

  // --- rigid transforms: a position and a unit quaternion ---------------------

  interface Rigid {
    p: number[];
    q: number[];
  }
  const IDENTITY: Rigid = { p: [0, 0, 0], q: [0, 0, 0, 1] };
  const turn = (q: number[], v: readonly number[]): number[] => {
    const [x, y, z, w] = q;
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [
      v[0] + w * tx + (y * tz - z * ty),
      v[1] + w * ty + (z * tx - x * tz),
      v[2] + w * tz + (x * ty - y * tx),
    ];
  };
  /** `b`, which is in `a`'s space, in the space `a` is in. */
  const within = (a: Rigid, b: Rigid): Rigid => {
    const [ax, ay, az, aw] = a.q;
    const [bx, by, bz, bw] = b.q;
    const p = turn(a.q, b.p);
    return {
      p: [a.p[0] + p[0], a.p[1] + p[1], a.p[2] + p[2]],
      q: [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
      ],
    };
  };
  const inverted = (a: Rigid): Rigid => {
    const q = [-a.q[0], -a.q[1], -a.q[2], a.q[3]];
    const p = turn(q, a.p);
    return { p: [-p[0], -p[1], -p[2]], q };
  };
  const unit = (q: readonly number[]): number[] => {
    const length = Math.hypot(q[0], q[1], q[2], q[3]);
    return q.map((n) => n / length);
  };
  const rigidOf = (pose: Any): Rigid => ({
    p: [...pose.position],
    q: unit(pose.orientation),
  });
  const matrixOf = ({ p, q }: Rigid): Float32Array => {
    const [x, y, z, w] = q;
    return new Float32Array([
      1 - 2 * (y * y + z * z),
      2 * (x * y + z * w),
      2 * (x * z - y * w),
      0,
      2 * (x * y - z * w),
      1 - 2 * (x * x + z * z),
      2 * (y * z + x * w),
      0,
      2 * (x * z + y * w),
      2 * (y * z - x * w),
      1 - 2 * (x * x + y * y),
      0,
      p[0],
      p[1],
      p[2],
      1,
    ]);
  };

  class XRRigidTransform {
    constructor(position: Any = {}, orientation: Any = {}) {
      if (making === TOKEN) {
        making = null;
        return;
      }
      const read = (point: Any): number[] => {
        const v = dictionary(point);
        const of = (key: string, initial: number): number =>
          v[key] === undefined ? initial : +v[key];
        // in the order Web IDL reads a dictionary's members
        const w = of('w', 1);
        return [of('x', 0), of('y', 0), of('z', 0), w];
      };
      const p = read(position);
      const q = read(orientation);
      if (p[3] !== 1) {
        throw new TypeError(
          "Failed to construct 'XRRigidTransform': W component of position must be 1.0",
        );
      }
      if (![...p, ...q].every(Number.isFinite)) {
        throw new TypeError(
          "Failed to construct 'XRRigidTransform': Position and orientation values must be finite.",
        );
      }
      // the squares as they are added up, which every engine normalizes by
      const square = q.reduce((sum, v) => sum + v * v, 0);
      if (!square || !Number.isFinite(square)) {
        throw invalid(
          "Failed to construct 'XRRigidTransform': Orientation cannot be normalized.",
        );
      }
      S.set(this, { rigid: { p: p.slice(0, 3), q: unit(q) } });
    }
    get position(): Any {
      const s = S.get(this);
      const [x, y, z] = s.rigid.p;
      return (s.position ??= new DOMPointReadOnly(x, y, z, 1));
    }
    get orientation(): Any {
      const s = S.get(this);
      const [x, y, z, w] = s.rigid.q;
      return (s.orientation ??= new DOMPointReadOnly(x, y, z, w));
    }
    get matrix(): Any {
      const s = S.get(this);
      // a page that handed its buffer to a worker is given another
      if (!s.matrix?.length) s.matrix = matrixOf(s.rigid);
      return s.matrix;
    }
    get inverse(): Any {
      const s = S.get(this);
      if (!s.inverse) {
        s.inverse = transformOf(inverted(s.rigid));
        S.get(s.inverse).inverse = this;
      }
      return s.inverse;
    }
  }
  const transformOf = (rigid: Rigid): Any => make(XRRigidTransform, { rigid });

  // --- spaces -------------------------------------------------------------------
  //
  // A space is an origin the device tracks and an offset from it. Two of one
  // origin are told apart by their offsets alone, whether or not the device
  // knows where that origin is.

  const FLOORS = ['local-floor', 'bounded-floor'];
  /** A standing viewer's height, for a device that knows no floor. */
  const STANDING = 1.65;

  class XRSpace extends EventTarget {
    constructor() {
      illegal();
      super();
    }
  }
  class XRReferenceSpace extends XRSpace {
    getOffsetReferenceSpace(originOffset: Any): Any {
      if (!(originOffset instanceof XRRigidTransform)) {
        throw new TypeError(
          "Failed to execute 'getOffsetReferenceSpace' on 'XRReferenceSpace': parameter 1 is not of type 'XRRigidTransform'.",
        );
      }
      const s = S.get(this);
      return referenceSpace(
        s.session,
        s.origin,
        within(s.offset, S.get(originOffset).rigid),
      );
    }
  }
  class XRBoundedReferenceSpace extends XRReferenceSpace {
    get boundsGeometry(): Any {
      const s = S.get(this);
      const bounds = S.get(s.session).state?.bounds ?? null;
      if (s.bounds !== bounds || !s.geometry) {
        s.bounds = bounds;
        const back = inverted(s.offset);
        // to the nearest five centimetres, which is all a page is told of a
        // room (WebXR, "bounds geometry")
        const near = (n: number): number => Math.round(n * 20) / 20;
        s.geometry = freeze(
          (bounds ?? []).map(([x, z]: number[]) => {
            const { p } = within(back, {
              p: [near(x), 0, near(z)],
              q: IDENTITY.q,
            });
            return new DOMPointReadOnly(p[0], p[1], p[2], 1);
          }),
        );
      }
      return s.geometry;
    }
  }
  const referenceSpace = (session: Any, type: string, offset: Rigid): Any => {
    const space = make(
      type === 'bounded-floor' ? XRBoundedReferenceSpace : XRReferenceSpace,
      { session, origin: type, offset },
    );
    // held weakly: a page may take an offset space at every frame
    const spaces = S.get(session).spaces;
    if (spaces.length > 64) {
      S.get(session).spaces = spaces.filter((ref: Any) => ref.deref());
    }
    S.get(session).spaces.push(new WeakRef(space));
    return space;
  };
  /** Where a space's origin is in the device's, or null while nobody knows:
   *  a pose as the device wrote it, or a place of its own. */
  const originOf = (s: Any, state: Any): Any => {
    const { origin } = s;
    if (origin === 'viewer') return state.viewer;
    if (FLOORS.includes(origin)) {
      return (
        state.floor ?? { position: [0, -STANDING, 0], orientation: IDENTITY.q }
      );
    }
    if (typeof origin === 'string') {
      return { position: IDENTITY.p, orientation: IDENTITY.q };
    }
    // an input source's: gone with it
    const now = S.get(origin.source).input;
    return now ? (now[origin.of] ?? null) : null;
  };
  const sameOrigin = (a: Any, b: Any): boolean =>
    a.origin === b.origin ||
    (FLOORS.includes(a.origin) && FLOORS.includes(b.origin));

  /** What `space` is in `base`, or null. */
  const relate = (space: Any, base: Any, state: Any): Any => {
    if (sameOrigin(space, base)) {
      return {
        rigid: within(inverted(base.offset), space.offset),
        emulated: false,
      };
    }
    const from = originOf(base, state);
    const to = originOf(space, state);
    if (!from || !to) return null;
    const back = inverted(within(rigidOf(from), base.offset));
    const turned = (v: Any): Any => (v ? turn(back.q, v) : null);
    return {
      rigid: within(back, within(rigidOf(to), space.offset)),
      emulated: !!from.emulated || !!to.emulated,
      linear: turned(to.linearVelocity),
      angular: turned(to.angularVelocity),
    };
  };

  class XRPose {
    constructor() {
      illegal();
    }
    get transform(): Any {
      return S.get(this).transform;
    }
    get linearVelocity(): Any {
      return S.get(this).linear;
    }
    get angularVelocity(): Any {
      return S.get(this).angular;
    }
    get emulatedPosition(): Any {
      return S.get(this).emulated;
    }
  }
  class XRViewerPose extends XRPose {
    get views(): Any {
      return S.get(this).views;
    }
  }
  const velocity = (v: Any): Any =>
    v ? new DOMPointReadOnly(v[0], v[1], v[2], 0) : null;
  const poseOf = (Class: Any, at: Any, more: Any = {}): Any =>
    make(Class, {
      transform: transformOf(at.rigid),
      linear: velocity(at.linear),
      angular: velocity(at.angular),
      emulated: at.emulated,
      ...more,
    });

  // --- views --------------------------------------------------------------------

  class XRView {
    constructor() {
      illegal();
    }
    get eye(): Any {
      return S.get(this).view.eye;
    }
    get index(): Any {
      return S.get(this).index;
    }
    get projectionMatrix(): Any {
      const s = S.get(this);
      if (!s.projection?.length) s.projection = projectionOf(s.view.fov, s);
      return s.projection;
    }
    get transform(): Any {
      return S.get(this).transform;
    }
    get recommendedViewportScale(): Any {
      return null;
    }
    get isFirstPersonObserver(): Any {
      return !!S.get(this).view.firstPersonObserver;
    }
    requestViewportScale(scale: Any): void {
      if (scale === null || scale === undefined) return;
      const n = finite(scale);
      const s = S.get(this);
      if (n > 0) s.slot.asked = Math.min(1, Math.max(0.1, n));
    }
  }
  const projectionOf = (fov: Any, { near, far }: Any): Float32Array => {
    const l = Math.tan(fov.left);
    const r = Math.tan(fov.right);
    const u = Math.tan(fov.up);
    const d = Math.tan(fov.down);
    const deep = Number.isFinite(far);
    return new Float32Array([
      2 / (l + r),
      0,
      0,
      0,
      0,
      2 / (u + d),
      0,
      0,
      (r - l) / (l + r),
      (u - d) / (u + d),
      deep ? (far + near) / (near - far) : -1,
      -1,
      0,
      0,
      deep ? (2 * far * near) / (near - far) : -2 * near,
      0,
    ]);
  };
  class XRViewport {
    constructor() {
      illegal();
    }
    get x(): Any {
      return S.get(this).x;
    }
    get y(): Any {
      return S.get(this).y;
    }
    get width(): Any {
      return S.get(this).width;
    }
    get height(): Any {
      return S.get(this).height;
    }
  }
  /** What a session shows: the device's views, or an inline one's, which is
   *  the canvas's shape and the angle the page asked for. */
  const viewsOf = (s: Any): Any[] => {
    if (s.immersive) {
      const all = s.enabled.includes('secondary-views');
      return s.state.views.filter((view: Any) => all || !view.secondary);
    }
    const layer = S.get(s.active).baseLayer;
    const canvas = layer && webgl.canvas(S.get(layer).context);
    const up = S.get(s.active).fov / 2;
    const across = Math.atan(
      (Math.tan(up) * (canvas?.width || 1)) / (canvas?.height || 1),
    );
    const fov = { left: across, right: across, up, down: up };
    const offset = { position: IDENTITY.p, orientation: IDENTITY.q };
    return [{ eye: 'none', offset, fov, width: 1, height: 1 }];
  };

  // --- frames -------------------------------------------------------------------

  class XRFrame {
    constructor() {
      illegal();
    }
    get session(): Any {
      return S.get(this).session;
    }
    get predictedDisplayTime(): Any {
      return S.get(this).time;
    }
    getViewerPose(referenceSpace: Any): Any {
      const base = usable(this, referenceSpace, XRReferenceSpace);
      const f = S.get(this);
      if (!f.animation) {
        throw invalid(
          "Failed to execute 'getViewerPose' on 'XRFrame': getViewerPose can only be called on XRFrame objects passed to XRSession.requestAnimationFrame callbacks.",
        );
      }
      const s = S.get(f.session);
      const viewer = { origin: 'viewer', offset: IDENTITY };
      const at = relate(viewer, base, s.state);
      if (!at) return null;
      const { near, far } = S.get(s.active);
      const views = viewsOf(s).map((view: Any, index: number) =>
        make(XRView, {
          frame: this,
          view,
          index,
          near,
          far,
          slot: (s.slots[index] ??= { scale: 1, asked: null, open: true }),
          transform: transformOf(within(at.rigid, rigidOf(view.offset))),
        }),
      );
      return poseOf(XRViewerPose, at, { views: freeze(views) });
    }
    getPose(space: Any, baseSpace: Any): Any {
      const of = usable(this, space, XRSpace);
      const base = usable(this, baseSpace, XRSpace);
      const at = relate(of, base, S.get(S.get(this).session).state);
      return at && poseOf(XRPose, at);
    }
  }
  /** A space a frame may be asked of (WebXR, "populate the pose"). */
  const usable = (frame: Any, space: Any, Class: Any): Any => {
    if (!(space instanceof Class)) {
      throw new TypeError(`The provided value is not of type '${Class.name}'.`);
    }
    const f = S.get(frame);
    if (!f.active) {
      throw invalid(
        'XRFrame access outside the callback that produced it is invalid.',
      );
    }
    const s = S.get(space);
    if (s.session !== f.session) {
      throw invalid('XRSpace and XRFrame sessions do not match.');
    }
    return s;
  };
  const frameOf = (session: Any, time: number, animation: boolean): Any =>
    make(XRFrame, { session, time, animation, active: true });

  // --- input sources ------------------------------------------------------------

  class XRInputSource {
    constructor() {
      illegal();
    }
    get handedness(): Any {
      return S.get(this).said.handedness;
    }
    get targetRayMode(): Any {
      return S.get(this).said.targetRayMode;
    }
    get targetRaySpace(): Any {
      return S.get(this).ray;
    }
    get gripSpace(): Any {
      return S.get(this).grip;
    }
    get profiles(): Any {
      return S.get(this).profiles;
    }
    get skipRendering(): Any {
      return false;
    }
    get gamepad(): Any {
      return S.get(this).pad?.gamepad ?? null;
    }
  }
  class XRInputSourceArray {
    constructor() {
      illegal();
    }
    get length(): Any {
      return S.get(this).items.length;
    }
  }
  for (const name of ['entries', 'keys', 'values', 'forEach'] as const) {
    define(XRInputSourceArray.prototype, name, {
      value: Array.prototype[name],
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  define(XRInputSourceArray.prototype, Symbol.iterator, {
    value: Array.prototype.values,
    writable: true,
    configurable: true,
  });
  const listed = (list: Any, items: Any[]): void => {
    const s = S.get(list);
    for (let i = items.length; i < s.items.length; i += 1) delete list[i];
    items.forEach((value, i) =>
      define(list, i, { value, enumerable: true, configurable: true }),
    );
    s.items = items;
  };
  /** Whether what the device says of a source is of the one there was: what
   *  a page reads of one never changes (WebXR, "input sources"). */
  const sameSource = (a: Any, b: Any): boolean =>
    a.handedness === b.handedness &&
    a.targetRayMode === b.targetRayMode &&
    (a.grip === undefined) === (b.grip === undefined) &&
    !a.gamepad === !b.gamepad &&
    a.profiles.length === b.profiles.length &&
    a.profiles.every((name: string, i: number) => name === b.profiles[i]);
  const sourceOf = (session: Any, input: Any): Any => {
    const source = make(XRInputSource, {
      said: input,
      input,
      profiles: freeze([...input.profiles]),
      pad: input.gamepad ? D.gamepad() : null,
    });
    const s = S.get(source);
    const space = (of: string): Any =>
      make(XRSpace, { session, origin: { source, of }, offset: IDENTITY });
    s.ray = space('targetRay');
    s.grip = input.grip === undefined ? null : space('grip');
    return source;
  };

  /** The sources as this frame has them, and what came of it: the change,
   *  then each one's presses. */
  const updateInputs = (session: Any, time: number): void => {
    const s = S.get(session);
    // one shown under something of the system's hears no input
    if (s.visibility !== 'visible') return;
    const removed: Any[] = [];
    const added: Any[] = [];
    const was = new Map<number, Any>(
      S.get(s.sources).items.map((source: Any) => [
        S.get(source).said.id,
        source,
      ]),
    );
    const items: Any[] = [];
    for (const input of s.state.inputs ?? []) {
      let source = was.get(input.id);
      if (source && !sameSource(S.get(source).said, input)) source = undefined;
      if (source) was.delete(input.id);
      else added.push((source = sourceOf(session, input)));
      S.get(source).input = input;
      S.get(source).pad?.set({ ...input.gamepad, time });
      items.push(source);
    }
    const tell = (type: string, source: Any): void => {
      const frame = frameOf(session, time, false);
      fire(
        session,
        new XRInputSourceEvent(type, { frame, inputSource: source }),
      );
      S.get(frame).active = false;
    };
    for (const source of was.values()) {
      const t = S.get(source);
      // what it held is let go of, and chose nothing
      for (const kind of ['select', 'squeeze']) {
        if (t[kind]) tell(`${kind}end`, source);
      }
      t.input = null;
      t.pad?.set(null);
      removed.push(source);
    }
    listed(s.sources, items);
    if (added.length || removed.length) {
      const init = { session, added, removed };
      fire(session, new XRInputSourcesChangeEvent('inputsourceschange', init));
    }
    for (const source of items) {
      const t = S.get(source);
      for (const [kind, done] of [
        ['select', 'selected'],
        ['squeeze', 'squeezed'],
      ]) {
        if (s.ended) return;
        const down = !!t.input[kind];
        const pressed = !!t.input[done];
        if ((down || pressed) && !t[kind]) {
          t[kind] = true;
          tell(`${kind}start`, source);
        }
        if (!t[kind] || (down && !pressed)) continue;
        // one a listener ended the session from is ended and not done
        if (pressed && !s.ended) tell(kind, source);
        t[kind] = false;
        tell(`${kind}end`, source);
      }
    }
  };

  // --- the layer a session draws in ---------------------------------------------

  class XRLayer extends EventTarget {
    constructor() {
      illegal();
      super();
    }
  }
  class XRWebGLLayer extends XRLayer {
    constructor(session: Any, context: Any, layerInit: Any = {}) {
      const where = "Failed to construct 'XRWebGLLayer'";
      if (!(session instanceof XRSession)) {
        throw new TypeError(
          `${where}: parameter 1 is not of type 'XRSession'.`,
        );
      }
      if (!webgl.is(context)) {
        throw new TypeError(
          `${where}: The provided value is not of type '(WebGL2RenderingContext or WebGLRenderingContext)'.`,
        );
      }
      const given = dictionary(layerInit);
      const flag = (key: string, initial: boolean): boolean =>
        given[key] === undefined ? initial : !!given[key];
      const alpha = flag('alpha', true);
      const antialias = flag('antialias', true);
      const depth = flag('depth', true);
      const asked = given.framebufferScaleFactor;
      const factor = asked === undefined ? 1 : finite(asked);
      const ignoreDepthValues = flag('ignoreDepthValues', false);
      const stencil = flag('stencil', false);
      const s = S.get(session);
      if (s.ended) {
        throw invalid(
          `${where}: Cannot create an XRWebGLLayer for an XRSession which has already ended.`,
        );
      }
      if (webgl.lost(context)) {
        throw invalid(
          `${where}: Cannot create an XRWebGLLayer with a lost WebGL context.`,
        );
      }
      if (s.immersive && !webgl.compatible(context)) {
        throw invalid(
          `${where}: The specified context is not marked as XR compatible.`,
        );
      }
      making = TOKEN;
      super();
      const state: Any = { session, context, framebuffer: null };
      S.set(this, state);
      if (!s.immersive) {
        state.antialias = webgl.antialias(context);
        state.ignoreDepth = true;
        return;
      }
      state.antialias = antialias;
      // no depth of a page's goes to a device
      state.ignoreDepth = true;
      void ignoreDepthValues;
      const [width, height] = wholeOf(viewsOf(s));
      const scale =
        s.device.scale *
        Math.min(Math.max(factor, 0.2), Math.max(2, 1 / s.device.scale));
      const most = Math.min(1, 8192 / (Math.max(width, height) * scale));
      state.width = Math.max(1, Math.floor(width * scale * most));
      state.height = Math.max(1, Math.floor(height * scale * most));
      const { width: w, height: h } = state;
      state.framebuffer = webgl.framebuffer(context, {
        width: w,
        height: h,
        alpha,
        antialias,
        depth,
        stencil,
      });
    }
    get antialias(): Any {
      return S.get(this).antialias;
    }
    get ignoreDepthValues(): Any {
      return S.get(this).ignoreDepth;
    }
    get fixedFoveation(): Any {
      return null;
    }
    set fixedFoveation(_v: Any) {
      // no device here draws the edge of a view coarser
    }
    get framebuffer(): Any {
      return S.get(this).framebuffer;
    }
    get framebufferWidth(): Any {
      const s = S.get(this);
      return s.framebuffer ? s.width : webgl.canvas(s.context).width;
    }
    get framebufferHeight(): Any {
      const s = S.get(this);
      return s.framebuffer ? s.height : webgl.canvas(s.context).height;
    }
    getViewport(view: Any): Any {
      if (!(view instanceof XRView)) {
        throw new TypeError(
          "Failed to execute 'getViewport' on 'XRWebGLLayer': parameter 1 is not of type 'XRView'.",
        );
      }
      const v = S.get(view);
      const f = S.get(v.frame);
      if (f.session !== S.get(this).session) {
        throw invalid('View is from a different session than the layer.');
      }
      if (!f.active || !f.animation) {
        throw invalid('The view is of a frame that is over.');
      }
      // the scale a page asks for is taken until it reads the viewport, and
      // after that at the next frame
      if (v.slot.open) {
        v.slot.open = false;
        if (v.slot.asked !== null) v.slot.scale = v.slot.asked;
      }
      return make(XRViewport, viewportOf(this, v.index, v.slot.scale));
    }
    static getNativeFramebufferScaleFactor(session: Any): Any {
      if (!(session instanceof XRSession)) {
        throw new TypeError(
          "Failed to execute 'getNativeFramebufferScaleFactor' on 'XRWebGLLayer': parameter 1 is not of type 'XRSession'.",
        );
      }
      const s = S.get(session);
      if (s.ended) return 0;
      return s.immersive ? 1 / s.device.scale : 1;
    }
  }
  /** Views side by side: how large all of them are. */
  const wholeOf = (views: Any[]): number[] => [
    views.reduce((sum, view) => sum + view.width, 0) || 1,
    Math.max(1, ...views.map((view) => view.height)),
  ];
  const viewportOf = (layer: Any, index: number, scale: number): Any => {
    const s = S.get(S.get(layer).session);
    const views = viewsOf(s);
    const [width, height] = wholeOf(views);
    const across = layer.framebufferWidth / width;
    const down = layer.framebufferHeight / height;
    const before = views
      .slice(0, index)
      .reduce((sum, view) => sum + view.width, 0);
    const x = Math.floor(before * across);
    const right = Math.floor((before + views[index].width) * across);
    return {
      x,
      y: 0,
      width: Math.max(1, Math.floor((right - x) * scale)),
      height: Math.max(1, Math.floor(views[index].height * down * scale)),
    };
  };

  class XRRenderState {
    constructor() {
      illegal();
    }
    get depthNear(): Any {
      return S.get(this).near;
    }
    get depthFar(): Any {
      return S.get(this).far;
    }
    get passthroughFullyObscured(): Any {
      return S.get(this).obscured;
    }
    get inlineVerticalFieldOfView(): Any {
      return S.get(this).fov;
    }
    get baseLayer(): Any {
      return S.get(this).baseLayer;
    }
  }

  // --- the session --------------------------------------------------------------

  const MODES = ['inline', 'immersive-vr', 'immersive-ar'];
  const SPACES = [
    'viewer',
    'local',
    'local-floor',
    'bounded-floor',
    'unbounded',
  ];
  const FEATURES = [...SPACES, 'secondary-views'];
  /** The sessions the host knows, by number, and the immersive one. */
  const sessions = new Map<number, Any>();
  let immersive: Any = null;
  /** The inline sessions, which show as their page does. */
  const inlines = new Set<Any>();
  let ids = 0;

  class XRSession extends EventTarget {
    constructor() {
      illegal();
      super();
    }
    get visibilityState(): Any {
      return S.get(this).visibility;
    }
    get frameRate(): Any {
      return null;
    }
    get supportedFrameRates(): Any {
      return null;
    }
    get renderState(): Any {
      return S.get(this).active;
    }
    get inputSources(): Any {
      return S.get(this).sources;
    }
    get trackedSources(): Any {
      return S.get(this).tracked;
    }
    get enabledFeatures(): Any {
      return S.get(this).enabled;
    }
    get isSystemKeyboardSupported(): Any {
      return false;
    }
    get environmentBlendMode(): Any {
      return S.get(this).device.blendMode;
    }
    get interactionMode(): Any {
      return S.get(this).device.interactionMode;
    }
    updateRenderState(state: Any = {}): void {
      const given = dictionary(state);
      const { baseLayer, layers } = given;
      const number = (key: string): number | undefined =>
        given[key] === undefined ? undefined : finite(given[key]);
      if (
        baseLayer !== undefined &&
        baseLayer !== null &&
        !(baseLayer instanceof XRWebGLLayer)
      ) {
        throw new TypeError(
          "Failed to read the 'baseLayer' property from 'XRRenderStateInit': Failed to convert value to 'XRWebGLLayer'.",
        );
      }
      const far = number('depthFar');
      const near = number('depthNear');
      const fov = number('inlineVerticalFieldOfView');
      const s = S.get(this);
      const where = "Failed to execute 'updateRenderState' on 'XRSession'";
      if (s.ended) throw invalid(`${where}: XRSession has already ended.`);
      if (baseLayer && S.get(baseLayer).session !== this) {
        throw invalid(
          `${where}: Can't use an XRLayer from a different XRSession.`,
        );
      }
      if (fov !== undefined && s.immersive) {
        throw invalid(
          `${where}: Can't set inlineVerticalFieldOfView for an immersive session.`,
        );
      }
      if (layers !== undefined && layers !== null) {
        throw invalid(
          `${where}: Session support for multiple layers must be enabled.`,
          'NotSupportedError',
        );
      }
      const next = { ...(s.pending ?? S.get(s.active)) };
      if (near !== undefined) next.near = Math.max(0, near);
      if (far !== undefined) next.far = Math.max(0, far);
      if (fov !== undefined) {
        next.fov = Math.min(Math.PI - 0.01, Math.max(0.01, fov));
      }
      if (given.passthroughFullyObscured !== undefined) {
        next.obscured = !!given.passthroughFullyObscured;
      }
      if (baseLayer !== undefined) next.baseLayer = baseLayer;
      s.pending = next;
      schedule(this);
    }
    updateTargetFrameRate(rate: Any): Any {
      finite(rate);
      throw invalid(
        "Failed to execute 'updateTargetFrameRate' on 'XRSession': The session has no frame rates to choose from.",
      );
    }
    requestReferenceSpace(type: Any): Any {
      const wanted = enumOf('XRReferenceSpaceType', SPACES, type);
      const s = S.get(this);
      if (s.ended) throw invalid('XRSession has already ended.');
      if (!s.enabled.includes(wanted)) {
        throw invalid(
          'This device does not support the requested reference space type.',
          'NotSupportedError',
        );
      }
      return Promise.resolve(referenceSpace(this, wanted, IDENTITY));
    }
    requestAnimationFrame(callback: Any): Any {
      if (typeof callback !== 'function') {
        throw new TypeError(
          "Failed to execute 'requestAnimationFrame' on 'XRSession': parameter 1 is not of type 'Function'.",
        );
      }
      const s = S.get(this);
      if (s.ended) return 0;
      s.handles += 1;
      s.callbacks.set(s.handles, callback);
      schedule(this);
      return s.handles;
    }
    cancelAnimationFrame(handle: Any): void {
      const s = S.get(this);
      s.callbacks.delete(handle >>> 0);
      s.running?.delete(handle >>> 0);
    }
    end(): Any {
      const s = S.get(this);
      if (s.ended) throw invalid('XRSession has already ended.');
      return finish(this);
    }
  }

  /** Ends a session, and tells it so in a task. */
  const finish = (session: Any): Any => {
    const s = S.get(session);
    s.ended = true;
    s.callbacks.clear();
    s.running?.clear();
    if (immersive === session) immersive = null;
    inlines.delete(session);
    if (s.id) {
      sessions.delete(s.id);
      call('xr', 'end', s.id);
    }
    return new Promise<void>((resolve) => {
      task(() => {
        for (const source of S.get(s.sources).items) {
          S.get(source).input = null;
          S.get(source).pad?.set(null);
        }
        fire(session, new XRSessionEvent('end', { session }));
        resolve();
      });
    });
  };

  /** Asks for a session's next frame, where it has callbacks to run, shows,
   *  and has a layer to draw them in. */
  const schedule = (session: Any): void => {
    const s = S.get(session);
    if (s.asked || s.ended || !s.callbacks.size) return;
    if (s.visibility === 'hidden') return;
    if (!(s.pending ?? S.get(s.active)).baseLayer) return;
    s.asked = true;
    if (s.immersive) call('xr', 'next', s.id);
    else {
      D.windowFrame((time: number) => {
        s.asked = false;
        if (s.ended) return;
        if (s.id) {
          const said = call('xr', 'frame', s.id);
          if (typeof said === 'string') s.state = parse(said);
        }
        drawFrame(session, time);
      });
    }
  };
  const settleState = (s: Any): void => {
    if (!s.pending) return;
    s.active = make(XRRenderState, s.pending);
    s.pending = null;
  };

  const drawFrame = (session: Any, time: number): void => {
    const s = S.get(session);
    settleState(s);
    const layer = S.get(s.active).baseLayer;
    if (s.ended || s.visibility === 'hidden' || !layer) return;
    for (const slot of s.slots) slot.open = true;
    updateInputs(session, time);
    if (s.ended) return;
    // the origin moved, or a bounded space's room did
    const { state } = s;
    const bounds = stringify(state.bounds ?? null);
    const moved = s.bounds !== undefined && s.bounds !== bounds;
    s.bounds = bounds;
    if (state.reset || moved) {
      for (const ref of [...s.spaces]) {
        const space = ref.deref();
        if (!space) continue;
        const { origin } = S.get(space);
        if (
          (state.reset && origin !== 'viewer') ||
          (moved && origin === 'bounded-floor')
        ) {
          const init = { referenceSpace: space };
          fire(space, new XRReferenceSpaceEvent('reset', init));
        }
      }
      state.reset = false;
    }
    if (s.immersive) tellMasks(session);
    if (s.ended) return;
    const { context, framebuffer } = S.get(layer);
    if (framebuffer) webgl.open(context, framebuffer);
    const frame = frameOf(session, time, true);
    s.running = s.callbacks;
    s.callbacks = new Map();
    for (const [handle, callback] of s.running) {
      s.running.delete(handle);
      try {
        callback.call(undefined, time, frame);
      } catch (error) {
        D.report(callback, error);
      }
    }
    s.running = null;
    S.get(frame).active = false;
    if (framebuffer) {
      const drawn = webgl.close(context, framebuffer);
      if (!s.ended) {
        const views = viewsOf(s).map((view: Any, i: number) => ({
          eye: view.eye,
          ...viewportOf(layer, i, s.slots[i]?.scale ?? 1),
        }));
        const { width, height } = S.get(layer);
        call(
          'xr',
          'submit',
          s.id,
          stringify({ ...drawn, width, height, views }),
        );
      }
    }
    if (s.ended) return;
    settleState(s);
    schedule(session);
  };
  /** `visibilitymaskchange`, for each view whose lens shows another part. */
  const tellMasks = (session: Any): void => {
    const s = S.get(session);
    viewsOf(s).forEach((view: Any, index: number) => {
      const said = stringify(view.mask ?? null);
      if (said === (s.masks[index] ?? 'null') || s.ended) return;
      s.masks[index] = said;
      const init = {
        session,
        eye: view.eye,
        index,
        vertices: new Float32Array(view.mask?.vertices ?? []),
        indices: new Uint32Array(view.mask?.indices ?? []),
      };
      fire(
        session,
        new XRVisibilityMaskChangeEvent('visibilitymaskchange', init),
      );
    });
  };

  // --- `navigator.xr` -----------------------------------------------------------

  /** The device as the host has it now, or null. */
  const deviceNow = (): Any => {
    const said = call('xr', 'device');
    return typeof said === 'string' ? parse(said) : null;
  };
  /** Sessions asked for and not answered yet, by number. */
  const opening = new Map<number, (state: Any) => void>();
  let pendingImmersive = false;

  const names = (list: Any): string[] => {
    if (list === undefined) return [];
    if (list === null || typeof list !== 'object') {
      throw new TypeError(
        'The provided value cannot be converted to a sequence.',
      );
    }
    return Array.from(list as Iterable<Any>, (item) => {
      // anything else names no feature
      return typeof item === 'string' ? item : `${item}`;
    });
  };

  class XRSystem extends EventTarget {
    constructor() {
      illegal();
      super();
    }
    isSessionSupported(mode: Any): Any {
      const wanted = enumOf('XRSessionMode', MODES, mode);
      if (wanted === 'inline') return Promise.resolve(true);
      if (!D.allowed()) {
        throw invalid(
          'Access to the feature "xr" is disallowed by permissions policy.',
          'SecurityError',
        );
      }
      return Promise.resolve(!!deviceNow()?.modes.includes(wanted));
    }
    requestSession(mode: Any, options: Any = {}): Any {
      const wanted = enumOf('XRSessionMode', MODES, mode);
      const given = dictionary(options);
      const optional = names(given.optionalFeatures);
      const required = names(given.requiredFeatures);
      const inline = wanted === 'inline';
      if (!inline) {
        if (immersive || pendingImmersive) {
          throw invalid('There is already an active, immersive XRSession.');
        }
      }
      // an inline session's page asks nothing of the user while all it wants
      // is to be shown (WebXR, "inline session request is allowed")
      if (
        (!inline || [...required, ...optional].some((f) => f !== 'viewer')) &&
        !D.activated()
      ) {
        throw invalid(
          "Failed to execute 'requestSession' on 'XRSystem': The requested session requires user activation.",
          'SecurityError',
        );
      }
      const unsupported = (): Any =>
        invalid(
          'The specified session configuration is not supported.',
          'NotSupportedError',
        );
      const device = D.allowed() ? deviceNow() : null;
      if (!inline && !device?.modes.includes(wanted)) throw unsupported();
      const enabled = inline ? ['viewer'] : ['viewer', 'local'];
      const can = (feature: string): boolean =>
        enabled.includes(feature) ||
        (FEATURES.includes(feature) &&
          !!device?.modes.includes(wanted) &&
          device.features.includes(feature) &&
          // a page in a window has no room of its user's to be told of, and
          // is told where they are only at their word
          (!inline ||
            !['bounded-floor', 'unbounded', 'secondary-views'].includes(
              feature,
            )));
      if (!required.every(can)) throw unsupported();
      for (const feature of [...required, ...optional]) {
        if (can(feature) && !enabled.includes(feature)) enabled.push(feature);
      }
      const about = {
        scale: 1,
        blendMode: 'opaque',
        interactionMode: inline ? 'screen-space' : 'world-space',
        ...(inline ? {} : device),
      };
      const begin = (id: number, state: Any): Any => {
        const session = make(XRSession, {
          id,
          immersive: !inline,
          device: about,
          enabled: freeze(enabled),
          state,
          visibility: inline && D.hidden() ? 'hidden' : 'visible',
          sources: make(XRInputSourceArray, { items: [] }),
          tracked: make(XRInputSourceArray, { items: [] }),
          active: make(XRRenderState, {
            near: 0.1,
            far: 1000,
            fov: inline ? Math.PI / 2 : null,
            obscured: null,
            baseLayer: null,
          }),
          pending: null,
          callbacks: new Map(),
          running: null,
          handles: 0,
          asked: false,
          ended: false,
          slots: [],
          spaces: [],
          masks: [],
        });
        if (id) sessions.set(id, session);
        if (inline) inlines.add(session);
        else immersive = session;
        return session;
      };
      // nothing of the device's is asked for: none is opened
      if (inline && enabled.length === 1) {
        return Promise.resolve(begin(0, { viewer: null, views: [] }));
      }
      pendingImmersive ||= !inline;
      ids += 1;
      const id = ids;
      return new Promise((resolve, reject) => {
        opening.set(id, (state) => {
          if (!inline) pendingImmersive = false;
          if (state) resolve(begin(id, state));
          else reject(unsupported());
        });
        call('xr', 'open', id, wanted, stringify(enabled));
      });
    }
  }

  /** What a session's `visibilityState` comes to. */
  const shows = (session: Any, state: string): void => {
    const s = S.get(session);
    if (s.ended || s.visibility === state) return;
    s.visibility = state;
    fire(session, new XRSessionEvent('visibilitychange', { session }));
    schedule(session);
  };
  const told = (message: Any): void => {
    const { id, what } = message;
    if (what === 'devicechange') {
      if (D.allowed(true)) fire(xr, new Event('devicechange'));
      return;
    }
    if (what === 'opened') {
      const settle = opening.get(id);
      opening.delete(id);
      settle?.(message.state);
      return;
    }
    const session = sessions.get(id);
    if (!session) return;
    const s = S.get(session);
    if (what === 'frame') {
      s.asked = false;
      s.state = message.state;
      drawFrame(session, D.now());
    } else if (what === 'ended') void finish(session);
    else if (what === 'visibility') shows(session, message.state);
  };
  // an inline session is seen as its page is
  D.onVisible(() => {
    for (const session of [...inlines]) {
      shows(session, D.hidden() ? 'hidden' : 'visible');
    }
  });

  // --- events -------------------------------------------------------------------

  /** An event interface whose members are its dictionary's, each held to its
   *  type (Web IDL, 3.2.17). */
  const eventOf = (
    name: string,
    members: Record<string, (v: Any) => Any>,
    optional: Record<string, Any> = {},
  ): Any => {
    const Class: Any = {
      [name]: class extends Event {
        constructor(type: Any, init: Any) {
          if (arguments.length < 2) {
            throw new TypeError(
              `Failed to construct '${name}': 2 arguments required, but only ${arguments.length} present.`,
            );
          }
          super(type, init);
          const given = dictionary(init);
          const state: Any = {};
          for (const key of Object.keys(members)) {
            if (given[key] === undefined) {
              if (!(key in optional)) {
                throw new TypeError(
                  `Failed to construct '${name}': Failed to read the '${key}' property from '${name}Init': Required member is undefined.`,
                );
              }
              state[key] = optional[key];
            } else state[key] = members[key](given[key]);
          }
          S.set(this, state);
        }
      },
    }[name];
    for (const key of Object.keys(members)) {
      define(Class.prototype, key, {
        get(this: Any) {
          return S.get(this)[key];
        },
        enumerable: true,
        configurable: true,
      });
    }
    return Class;
  };
  const a =
    (Class: Any) =>
    (v: Any): Any => {
      if (v instanceof Class) return v;
      throw new TypeError(`Failed to convert value to '${Class.name}'.`);
    };
  const listOf =
    (Class: Any) =>
    (v: Any): Any =>
      freeze(Array.from(v as Iterable<Any>, a(Class)));
  const XRSessionEvent = eventOf('XRSessionEvent', { session: a(XRSession) });
  const XRInputSourceEvent = eventOf('XRInputSourceEvent', {
    frame: a(XRFrame),
    inputSource: a(XRInputSource),
  });
  const XRInputSourcesChangeEvent = eventOf('XRInputSourcesChangeEvent', {
    session: a(XRSession),
    added: listOf(XRInputSource),
    removed: listOf(XRInputSource),
  });
  const XRReferenceSpaceEvent = eventOf(
    'XRReferenceSpaceEvent',
    {
      referenceSpace: a(XRReferenceSpace),
      transform: (v) => (v === null ? null : a(XRRigidTransform)(v)),
    },
    { transform: null },
  );
  const XRVisibilityMaskChangeEvent = eventOf('XRVisibilityMaskChangeEvent', {
    session: a(XRSession),
    eye: (v) => enumOf('XREye', ['none', 'left', 'right'], v),
    index: (v) => v >>> 0,
    vertices: a(Float32Array),
    indices: a(Uint32Array),
  });

  // --- the interfaces' shapes ---------------------------------------------------

  const handlers = (Class: Any, types: string[]): void => {
    for (const type of types) D.handlerProperty(Class.prototype, type);
  };
  handlers(XRSystem, ['devicechange']);
  handlers(XRReferenceSpace, ['reset']);
  handlers(XRSession, [
    'end',
    'inputsourceschange',
    'select',
    'selectstart',
    'selectend',
    'squeeze',
    'squeezestart',
    'squeezeend',
    'visibilitychange',
    'visibilitymaskchange',
    'frameratechange',
  ]);
  const classes: Record<string, Any> = {
    XRSystem,
    XRSession,
    XRRenderState,
    XRFrame,
    XRSpace,
    XRReferenceSpace,
    XRBoundedReferenceSpace,
    XRView,
    XRViewport,
    XRRigidTransform,
    XRPose,
    XRViewerPose,
    XRInputSource,
    XRInputSourceArray,
    XRLayer,
    XRWebGLLayer,
    XRSessionEvent,
    XRInputSourceEvent,
    XRInputSourcesChangeEvent,
    XRReferenceSpaceEvent,
    XRVisibilityMaskChangeEvent,
  };
  const OPERATIONS: Record<string, [Record<string, number>, string[]?]> = {
    XRSystem: [
      { isSessionSupported: 1, requestSession: 1 },
      ['isSessionSupported', 'requestSession'],
    ],
    XRSession: [
      {
        requestReferenceSpace: 1,
        requestAnimationFrame: 1,
        cancelAnimationFrame: 1,
        updateTargetFrameRate: 1,
      },
      ['requestReferenceSpace', 'updateTargetFrameRate', 'end'],
    ],
    XRFrame: [{ getViewerPose: 1, getPose: 2 }],
    XRReferenceSpace: [{ getOffsetReferenceSpace: 1 }],
    XRView: [{ requestViewportScale: 1 }],
    XRWebGLLayer: [{ getViewport: 1 }],
  };
  const LENGTHS: Record<string, number> = {
    XRWebGLLayer: 2,
    XRRigidTransform: 0,
  };
  for (const name of Object.keys(classes)) {
    const Class = classes[name];
    D.idlAttributes(Class);
    if (OPERATIONS[name]) D.idlOperations(Class, ...OPERATIONS[name]);
    define(Class.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
    if (name in LENGTHS) {
      define(Class, 'length', { value: LENGTHS[name], configurable: true });
    } else if (name.endsWith('Event')) {
      define(Class, 'length', { value: 2, configurable: true });
    }
  }
  define(XRWebGLLayer, 'getNativeFramebufferScaleFactor', { enumerable: true });

  const xr = make(XRSystem, {});
  call('xr', 'watch');
  return { xr, classes, told };
}
