// The Generic Sensor API and its concrete sensors, in a page's realm: what a
// device's motion and environment sensors read, as the host's sensors seam
// (`HtmlDevices.sensors`) hands it over. With no seam, or no sensor of a
// type, there is none: a sensor's `start()` fires `error` with a
// `NotReadableError` once the permission and the policy let it through.
//
// - `Sensor`, `SensorErrorEvent` (Generic Sensor API), in a window and a
//   dedicated worker; the concrete sensors in a window alone.
// - `Accelerometer`, `LinearAccelerationSensor`, `GravitySensor`,
//   `Gyroscope`, `Magnetometer`, `UncalibratedMagnetometer`,
//   `AbsoluteOrientationSensor`, `RelativeOrientationSensor` (with the
//   `OrientationSensor` base) and `AmbientLightSensor`.
//
// One platform sensor a type, shared by every sensor of the realm that
// reads it (Generic Sensor, 4.1): the host is asked for the greatest
// frequency they ask for, and a reading it hands over is every one's at once,
// with the time the host took it. A reading is held back from a document
// that is hidden, or whose top-level traversable's focus is in a document of
// another origin, and handed over as that changes, with the time it had.
//
// What crosses is primitives and JSON: the host's half is the `sensor` op
// and the `__sensor` entry.

/** What `installDom` hands this. */
export interface SensorDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  idlAttributes(Interface: unknown): void;
  handlerProperty(proto: unknown, type: string): void;
  /** Dispatch a trusted event at a target. */
  fire(target: unknown, event: unknown): void;
  /** Queue a task. */
  task(fn: () => void): void;
  /** Where a permission stands for the realm's document. */
  permission(name: string): string;
  /** Ask the host for a permission, and be told where it stands after. */
  askPermission(name: string, answer: (state: string) => void): void;
  /** Whether the realm's document may use a policy-controlled feature. */
  allowed(feature: string): boolean;
  /** Whether the realm's document is fully active. */
  active(): boolean;
  /** Whether the realm's document is hidden. */
  hidden(): boolean;
  /** The realm's `performance.timeOrigin`. */
  timeOrigin(): number;
  /** Be told the document's visibility or focus changed. */
  onVisible(fn: () => void): void;
  /** Whether a typed array's buffer is shared. */
  isShared(view: unknown): boolean;
  /** The realm's `DOMMatrix`, or undefined. */
  DOMMatrix(): unknown;
  /** The angle the screen is turned to (`screen.orientation.angle`). */
  screenAngle(): number;
  /** Dispatch a trusted event at the realm's window. */
  fireWindow(event: unknown): void;
  /** Whether the realm's window has a listener of a type. */
  listened(type: string): boolean;
  hasTransientActivation(): boolean;
  /** Run a function every `ms` milliseconds, until the answer is called. */
  every(fn: () => void, ms: number): () => void;
}

/** What `installDom` has of this. */
export interface SensorInternals {
  /** The interfaces this global has, by name. */
  interfaces(worker: boolean, secure: boolean): Record<string, unknown>;
  /** Every interface name this may define. */
  names: readonly string[];
  /** A listener of `devicemotion`, `deviceorientation` or
   *  `deviceorientationabsolute` was added to the window. */
  listening(type: string): void;
}

export function installSensors(deps: SensorDeps): SensorInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const call: Any = D.call;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const DOMException: Any = D.DOMException;
  const idlAttributes: Any = D.idlAttributes;
  const handlerProperty: Any = D.handlerProperty;
  const fire: Any = D.fire;
  const task: Any = D.task;
  const freeze: Any = Object.freeze;
  const parse: Any = JSON.parse;
  const PI = Math.PI;

  /** The highest frequency a page is given, in hertz (Generic Sensor, 7.1:
   *  "an implementation-defined maximum"; Chromium's). */
  const MAX_FREQUENCY = 60;
  /** What a sensor that names no frequency asks for. */
  const DEFAULT_FREQUENCY = 10;

  /** How each concrete sensor reads: the host's type, the permissions and
   *  policy features it needs, its reading's attributes, and how a raw
   *  reading is rounded for the page. */
  interface Kind {
    type: string;
    permissions: string[];
    features: string[];
    keys: string[];
    /** The page's reading of a raw one, or null where it is none. */
    round(raw: Any, platform: Platform): Any;
  }
  const num = (v: Any): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  /** Rounded to a multiple of `step`, as the specifications round for
   *  privacy (Accelerometer 5.1, Magnetometer 6, …). */
  const toStep = (v: Any, step: number): number | null => {
    const n = num(v);
    return n === null ? null : Math.round(n / step) * step;
  };
  const xyz = (step: number) => (raw: Any) => ({
    x: toStep(raw.x, step),
    y: toStep(raw.y, step),
    z: toStep(raw.z, step),
  });
  /** A gyroscope's rates, rounded to 0.1 degree a second (Gyroscope 4). */
  const rate = (v: Any): number | null => {
    const n = num(v);
    if (n === null) return null;
    return ((Math.round(((n * 180) / PI) * 10) / 10) * PI) / 180;
  };
  /** A quaternion of Euler angles in degrees (Orientation Sensor, "create a
   *  quaternion from Euler angles"), each rounded to 0.1 degree first. */
  const quaternionOf = (raw: Any): number[] | null => {
    const a = num(raw.alpha);
    const b = num(raw.beta);
    const g = num(raw.gamma);
    if (a === null || b === null || g === null) return null;
    const half = (deg: number) => ((Math.round(deg * 10) / 10) * PI) / 360;
    const cz = Math.cos(half(a));
    const sz = Math.sin(half(a));
    const cx = Math.cos(half(b));
    const sx = Math.sin(half(b));
    const cy = Math.cos(half(g));
    const sy = Math.sin(half(g));
    return [
      sx * cy * cz - cx * sy * sz,
      cx * sy * cz + sx * cy * sz,
      cx * cy * sz + sx * sy * cz,
      cx * cy * cz - sx * sy * sz,
    ];
  };
  /** A reading in the screen's coordinates (Generic Sensor, "reference
   *  frame"; Accelerometer 4.2, Orientation Sensor 6.2): turned about the
   *  device's z axis by the screen's angle, as Chromium turns it. A vector's
   *  x and y, and a bias's, go round; a quaternion is multiplied by the turn
   *  back. What has neither is as it was. */
  const inScreenFrame = (values: Any, angle: number): Any => {
    if (!values || !angle) return values;
    const turn = (x: Any, y: Any): [Any, Any] => {
      if (typeof x !== 'number' || typeof y !== 'number') return [x, y];
      if (angle === 90) return [-y, x];
      if (angle === 180) return [-x, -y];
      if (angle === 270) return [y, -x];
      return [x, y];
    };
    const out = { ...values };
    if ('x' in values && 'y' in values) {
      [out.x, out.y] = turn(values.x, values.y);
    }
    if ('xBias' in values && 'yBias' in values) {
      [out.xBias, out.yBias] = turn(values.xBias, values.yBias);
    }
    const q = values.quaternion;
    if (Array.isArray(q) && q.length === 4) {
      // q × the turn about z by -angle
      const h = (-angle * PI) / 360;
      const s = Math.sin(h);
      const c = Math.cos(h);
      const [x, y, z, w] = q as number[];
      const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v);
      out.quaternion = [
        clean(w * 0 + x * c + y * s - z * 0),
        clean(w * 0 - x * s + y * c + z * 0),
        clean(w * s + x * 0 - y * 0 + z * c),
        clean(w * c - x * 0 - y * 0 - z * s),
      ];
    }
    return out;
  };
  /** What a sensor is handed of a platform reading: as it is, or in the
   *  screen's coordinates where it was made with `referenceFrame:
   *  'screen'`, at the angle the screen is at as it is handed over. */
  const valuesFor = (s: Any, values: Any): Any =>
    s.referenceFrame === 'screen'
      ? inScreenFrame(values, D.screenAngle())
      : values;

  /** Ambient light, to the nearest 50 lux, and only where it moved by at
   *  least 25 lux from the last one taken (Ambient Light Sensor, 5). */
  const ALS_STEP = 50;
  const ALS_THRESHOLD = 25;
  const KINDS: Record<string, Kind> = {
    Accelerometer: {
      type: 'accelerometer',
      permissions: ['accelerometer'],
      features: ['accelerometer'],
      keys: ['x', 'y', 'z'],
      round: xyz(0.1),
    },
    LinearAccelerationSensor: {
      type: 'linear-acceleration',
      permissions: ['accelerometer'],
      features: ['accelerometer'],
      keys: ['x', 'y', 'z'],
      round: xyz(0.1),
    },
    GravitySensor: {
      type: 'gravity',
      permissions: ['accelerometer'],
      features: ['accelerometer'],
      keys: ['x', 'y', 'z'],
      round: xyz(0.1),
    },
    Gyroscope: {
      type: 'gyroscope',
      permissions: ['gyroscope'],
      features: ['gyroscope'],
      keys: ['x', 'y', 'z'],
      round: (raw: Any) => ({ x: rate(raw.x), y: rate(raw.y), z: rate(raw.z) }),
    },
    Magnetometer: {
      type: 'magnetometer',
      permissions: ['magnetometer'],
      features: ['magnetometer'],
      keys: ['x', 'y', 'z'],
      round: xyz(0.1),
    },
    UncalibratedMagnetometer: {
      type: 'uncalibrated-magnetometer',
      permissions: ['magnetometer'],
      features: ['magnetometer'],
      keys: ['x', 'y', 'z', 'xBias', 'yBias', 'zBias'],
      round: (raw: Any) => ({
        ...xyz(0.1)(raw),
        xBias: toStep(raw.xBias, 0.1),
        yBias: toStep(raw.yBias, 0.1),
        zBias: toStep(raw.zBias, 0.1),
      }),
    },
    AbsoluteOrientationSensor: {
      type: 'absolute-orientation',
      permissions: ['accelerometer', 'gyroscope', 'magnetometer'],
      features: ['accelerometer', 'gyroscope', 'magnetometer'],
      keys: ['quaternion'],
      round: (raw: Any) => {
        const q = quaternionOf(raw);
        return { quaternion: q ? freeze(q) : null };
      },
    },
    RelativeOrientationSensor: {
      type: 'relative-orientation',
      permissions: ['accelerometer', 'gyroscope'],
      features: ['accelerometer', 'gyroscope'],
      keys: ['quaternion'],
      round: (raw: Any) => {
        const q = quaternionOf(raw);
        return { quaternion: q ? freeze(q) : null };
      },
    },
    AmbientLightSensor: {
      type: 'ambient-light',
      permissions: ['ambient-light-sensor'],
      features: ['ambient-light-sensor'],
      keys: ['illuminance'],
      round: (raw: Any, platform: Platform) => {
        const lux = num(raw.illuminance);
        if (lux === null) return { illuminance: null };
        if (
          platform.lastRaw !== null &&
          Math.abs(lux - platform.lastRaw) < ALS_THRESHOLD
        ) {
          return null;
        }
        platform.lastRaw = lux;
        const rounded = Math.round(lux / ALS_STEP) * ALS_STEP;
        // a value the page has already is no new reading
        if (platform.latest?.values.illuminance === rounded) return null;
        return { illuminance: rounded };
      },
    },
  };

  /** One platform sensor a type: the realm's sensors that read it, its
   *  newest reading, and the host's watch of it. */
  interface Platform {
    type: string;
    kind: Kind;
    id: number;
    sensors: Set<Any>;
    latest: { values: Any; time: number } | null;
    lastRaw: number | null;
    frequency: number;
  }
  const platforms = new Map<string, Platform>();
  const byId = new Map<number, Platform>();
  let nextId = 1;

  const slots = new WeakMap<object, Any>();
  const slot = (self: Any): Any => {
    const s = slots.get(self);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };

  /** Whether readings may reach the realm's document now (Generic Sensor,
   *  "can expose sensor readings"): visible, and the focus of its top-level
   *  traversable in a document of its origin. */
  const exposing = (): boolean =>
    !D.hidden() && call('sensor', 'exposing') === true;

  /** Hand a sensor the platform's newest reading, where the document may be
   *  told it, and tell it. */
  const deliver = (sensor: Any): void => {
    const s = slots.get(sensor);
    const p: Platform | undefined = s?.platform;
    if (!s || !p || s.state !== 'activated' || !p.latest) return;
    if (s.delivered === p.latest) return;
    if (!exposing()) return;
    s.delivered = p.latest;
    s.values = valuesFor(s, p.latest.values);
    s.timestamp = p.latest.time - D.timeOrigin();
    fire(sensor, new Event('reading'));
  };
  /** Readings held back from a hidden or unfocused document go once it may
   *  be told them, in a task after the change. */
  let watching = false;
  const watchVisibility = (): void => {
    if (watching) return;
    watching = true;
    D.onVisible(() =>
      task(() => {
        for (const p of platforms.values()) {
          for (const sensor of [...p.sensors]) deliver(sensor);
        }
        if (visible()) deviceShown();
      }),
    );
  };

  /** The frequency the host is asked for: the greatest any sensor asks. */
  const retune = (p: Platform): void => {
    let hz = 0;
    for (const sensor of p.sensors) hz = Math.max(hz, slot(sensor).frequency);
    if (hz === p.frequency) return;
    p.frequency = hz;
    call('sensor', 'frequency', p.id, hz);
  };
  const attach = (sensor: Any): Platform => {
    const s = slot(sensor);
    const kind: Kind = s.kind;
    let p = platforms.get(kind.type);
    if (!p) {
      p = {
        type: kind.type,
        kind,
        id: nextId++,
        sensors: new Set(),
        latest: null,
        lastRaw: null,
        frequency: s.frequency,
      };
      platforms.set(kind.type, p);
      byId.set(p.id, p);
      p.sensors.add(sensor);
      call('sensor', 'watch', kind.type, s.frequency, p.id);
    } else {
      p.sensors.add(sensor);
      retune(p);
    }
    s.platform = p;
    return p;
  };
  const detach = (sensor: Any): void => {
    const s = slot(sensor);
    const p: Platform | undefined = s.platform;
    s.platform = null;
    if (!p) return;
    p.sensors.delete(sensor);
    if (p.sensors.size) {
      retune(p);
      return;
    }
    platforms.delete(p.type);
    byId.delete(p.id);
    call('sensor', 'stop', p.id);
  };

  D.entry('__sensor', (): void => {
    const { id, reading, time } = D.input();
    if (deviceReading(Number(id), reading, Number(time))) return;
    const p = byId.get(Number(id));
    if (!p) return;
    const values = p.kind.round(
      reading && typeof reading === 'object' ? reading : {},
      p,
    );
    if (!values) return;
    p.latest = { values, time: Number(time) };
    for (const sensor of [...p.sensors]) deliver(sensor);
  });

  const errorEvent = (name: string, message: string): Any =>
    new SensorErrorEvent('error', { error: new DOMException(message, name) });
  /** A sensor fails to start, or to go on: back to idle, with `error`. */
  const fail = (sensor: Any, name: string, message: string): void => {
    const s = slots.get(sensor);
    if (!s || s.state === 'idle') return;
    detach(sensor);
    s.state = 'idle';
    s.values = null;
    s.timestamp = null;
    s.delivered = null;
    fire(sensor, errorEvent(name, message));
  };

  /** A `SensorOptions`' frequency: a `double`, so what is not finite is a
   *  `TypeError` (Web IDL 3.2.4.6). */
  const frequencyOf = (options: Any): number | undefined => {
    if (options === undefined || options === null) return undefined;
    if (typeof options !== 'object' && typeof options !== 'function') {
      throw new TypeError(
        "Failed to construct 'Sensor': The provided value is not of type 'SensorOptions'.",
      );
    }
    const f = options.frequency;
    if (f === undefined) return undefined;
    const n = Number(f);
    if (!Number.isFinite(n)) {
      throw new TypeError(
        "Failed to construct 'Sensor': Failed to read the 'frequency' property from 'SensorOptions': The provided double value is non-finite.",
      );
    }
    return n;
  };
  const frameOf = (options: Any): string => {
    const r = options?.referenceFrame;
    if (r === undefined) return 'device';
    const v = String(r);
    if (v !== 'device' && v !== 'screen') {
      throw new TypeError(
        `Failed to read the 'referenceFrame' property: The provided value '${v}' is not a valid enum value.`,
      );
    }
    return v;
  };

  let constructing: Kind | null = null;
  class Sensor extends EventTarget {
    constructor() {
      // an interface of its own has no constructor (`Sensor`,
      // `OrientationSensor`): only a concrete sensor's makes one
      const kind = constructing;
      constructing = null;
      if (!kind) throw new TypeError('Illegal constructor');
      super();
    }
    get activated(): boolean {
      return slot(this).state === 'activated';
    }
    get hasReading(): boolean {
      const s = slot(this);
      return s.state === 'activated' && s.timestamp !== null;
    }
    get timestamp(): number | null {
      const s = slot(this);
      return s.state === 'activated' ? s.timestamp : null;
    }
    start(): void {
      const s = slot(this);
      if (s.state !== 'idle') return;
      // a document that is not fully active has nothing to read with
      if (!D.active()) return;
      s.state = 'activating';
      const sensor = this;
      const kind: Kind = s.kind;
      // each permission the sensor needs, asked where it is yet to be decided
      const decided = (i: number): void => {
        if (s.state !== 'activating') return;
        if (i === kind.permissions.length) {
          started();
          return;
        }
        const name = kind.permissions[i];
        const state = D.permission(name);
        if (state === 'granted') {
          decided(i + 1);
        } else if (state === 'denied') {
          fail(sensor, 'NotAllowedError', 'Permission denied.');
        } else {
          D.askPermission(name, (answer: string) => {
            if (answer === 'granted') decided(i + 1);
            else fail(sensor, 'NotAllowedError', 'Permission denied.');
          });
        }
      };
      const started = (): void => {
        if (s.state !== 'activating') return;
        for (const feature of kind.features) {
          if (!D.allowed(feature)) {
            fail(sensor, 'NotAllowedError', 'Permissions policy denied.');
            return;
          }
        }
        const told = call('sensor', 'info', kind.type);
        const info = typeof told === 'string' ? parse(told) : null;
        if (!info || !info.connected) {
          fail(sensor, 'NotReadableError', 'Could not connect to a sensor.');
          return;
        }
        const min = Math.max(0, num(info.minSamplingFrequency) ?? 1);
        const max = Math.min(
          MAX_FREQUENCY,
          num(info.maxSamplingFrequency) ?? MAX_FREQUENCY,
        );
        const asked = s.asked ?? DEFAULT_FREQUENCY;
        s.frequency = Math.max(min, Math.min(max, asked));
        const p = attach(sensor);
        watchVisibility();
        s.state = 'activated';
        // what the platform read already is this one's as it activates, and
        // told after `activate` (Generic Sensor, 8.4, "activate a sensor
        // object")
        const had = p.latest && exposing() ? p.latest : null;
        if (had) {
          s.delivered = had;
          s.values = valuesFor(s, had.values);
          s.timestamp = had.time - D.timeOrigin();
        }
        fire(sensor, new Event('activate'));
        if (had) {
          task(() => {
            if (s.state === 'activated' && s.delivered === had) {
              fire(sensor, new Event('reading'));
            }
          });
        }
      };
      task(() => decided(0));
    }
    stop(): void {
      const s = slot(this);
      if (s.state === 'idle') return;
      detach(this);
      s.state = 'idle';
      s.values = null;
      s.timestamp = null;
      s.delivered = null;
    }
  }
  handlerProperty(Sensor.prototype, 'reading');
  handlerProperty(Sensor.prototype, 'activate');
  handlerProperty(Sensor.prototype, 'error');
  idlAttributes(Sensor);

  class SensorErrorEvent extends Event {
    declare _error: Any;
    constructor(type: Any, init: Any) {
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to construct 'SensorErrorEvent': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      if (
        !init ||
        typeof init !== 'object' ||
        !(init.error instanceof DOMException)
      ) {
        throw new TypeError(
          "Failed to construct 'SensorErrorEvent': Failed to read the 'error' property from 'SensorErrorEventInit': Required member is undefined.",
        );
      }
      super(type, init);
      Object.defineProperty(this, '_error', { value: init.error });
    }
    get error(): Any {
      if (!(this instanceof SensorErrorEvent)) {
        throw new TypeError('Illegal invocation');
      }
      return this._error;
    }
  }
  idlAttributes(SensorErrorEvent);

  /** A concrete sensor's constructor: its policy features checked first,
   *  a `SecurityError` where one is not allowed (Generic Sensor, 8.1). */
  const construct = (self: Any, name: string, options: Any): void => {
    const kind = KINDS[name];
    for (const feature of kind.features) {
      if (!D.allowed(feature)) {
        throw new DOMException(
          `Failed to construct '${name}': Access to the feature "${feature}" is disallowed by permissions policy.`,
          'SecurityError',
        );
      }
    }
    slots.set(self, {
      kind,
      state: 'idle',
      asked: frequencyOf(options),
      referenceFrame: frameOf(options),
      frequency: 0,
      values: null,
      timestamp: null,
      delivered: null,
      platform: null,
    });
  };
  const reading = (self: Any, key: string): Any => {
    const s = slot(self);
    if (s.state !== 'activated' || !s.values) return null;
    const v = s.values[key];
    return v === undefined ? null : v;
  };
  class Accelerometer extends Sensor {
    constructor(options: Any = undefined) {
      const named = new.target?.name;
      const name =
        named === 'LinearAccelerationSensor' || named === 'GravitySensor'
          ? named
          : 'Accelerometer';
      constructing = KINDS[name];
      super();
      construct(this, name, options);
    }
    get x(): number | null {
      return reading(this, 'x');
    }
    get y(): number | null {
      return reading(this, 'y');
    }
    get z(): number | null {
      return reading(this, 'z');
    }
  }
  idlAttributes(Accelerometer);
  class LinearAccelerationSensor extends Accelerometer {
    constructor(options: Any = undefined) {
      super(options);
    }
  }
  class GravitySensor extends Accelerometer {
    constructor(options: Any = undefined) {
      super(options);
    }
  }
  class Gyroscope extends Sensor {
    constructor(options: Any = undefined) {
      constructing = KINDS.Gyroscope;
      super();
      construct(this, 'Gyroscope', options);
    }
    get x(): number | null {
      return reading(this, 'x');
    }
    get y(): number | null {
      return reading(this, 'y');
    }
    get z(): number | null {
      return reading(this, 'z');
    }
  }
  idlAttributes(Gyroscope);
  class Magnetometer extends Sensor {
    constructor(options: Any = undefined) {
      constructing = KINDS.Magnetometer;
      super();
      construct(this, 'Magnetometer', options);
    }
    get x(): number | null {
      return reading(this, 'x');
    }
    get y(): number | null {
      return reading(this, 'y');
    }
    get z(): number | null {
      return reading(this, 'z');
    }
  }
  idlAttributes(Magnetometer);
  class UncalibratedMagnetometer extends Sensor {
    constructor(options: Any = undefined) {
      constructing = KINDS.UncalibratedMagnetometer;
      super();
      construct(this, 'UncalibratedMagnetometer', options);
    }
    get x(): number | null {
      return reading(this, 'x');
    }
    get y(): number | null {
      return reading(this, 'y');
    }
    get z(): number | null {
      return reading(this, 'z');
    }
    get xBias(): number | null {
      return reading(this, 'xBias');
    }
    get yBias(): number | null {
      return reading(this, 'yBias');
    }
    get zBias(): number | null {
      return reading(this, 'zBias');
    }
  }
  idlAttributes(UncalibratedMagnetometer);

  /** A rotation matrix of a quaternion (Orientation Sensor, "populate
   *  rotation matrix"), column-major, as `DOMMatrix` keeps one. */
  const matrixOf = (q: number[]): number[] => {
    const [x, y, z, w] = q;
    return [
      1 - 2 * (y * y + z * z),
      2 * (x * y - z * w),
      2 * (x * z + y * w),
      0,
      2 * (x * y + z * w),
      1 - 2 * (x * x + z * z),
      2 * (y * z - x * w),
      0,
      2 * (x * z - y * w),
      2 * (y * z + x * w),
      1 - 2 * (x * x + y * y),
      0,
      0,
      0,
      0,
      1,
    ];
  };
  const MATRIX_KEYS = [
    'm11',
    'm12',
    'm13',
    'm14',
    'm21',
    'm22',
    'm23',
    'm24',
    'm31',
    'm32',
    'm33',
    'm34',
    'm41',
    'm42',
    'm43',
    'm44',
  ];
  class OrientationSensor extends Sensor {
    constructor() {
      super();
    }
    get quaternion(): number[] | null {
      return reading(this, 'quaternion');
    }
    populateMatrix(target: Any): void {
      slot(this);
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'populateMatrix' on 'OrientationSensor': 1 argument required, but only 0 present.",
        );
      }
      const DOMMatrix = D.DOMMatrix();
      const isMatrix =
        typeof DOMMatrix === 'function' && target instanceof DOMMatrix;
      const typed =
        target instanceof Float32Array || target instanceof Float64Array;
      if (!isMatrix && !typed) {
        throw new TypeError(
          "Failed to execute 'populateMatrix' on 'OrientationSensor': The provided value is not of type '(DOMMatrix or Float32Array or Float64Array)'.",
        );
      }
      if (typed && D.isShared(target)) {
        throw new TypeError(
          "Failed to execute 'populateMatrix' on 'OrientationSensor': The provided ArrayBufferView value must not be shared.",
        );
      }
      if (typed && target.length < 16) {
        throw new TypeError(
          "Failed to execute 'populateMatrix' on 'OrientationSensor': Target buffer must have at least 16 elements.",
        );
      }
      const q = reading(this, 'quaternion');
      if (!q) {
        throw new DOMException(
          "Failed to execute 'populateMatrix' on 'OrientationSensor': Sensor data is not available.",
          'NotReadableError',
        );
      }
      const m = matrixOf(q);
      if (typed) {
        for (let i = 0; i < 16; i += 1) target[i] = m[i];
      } else {
        for (let i = 0; i < 16; i += 1) target[MATRIX_KEYS[i]] = m[i];
      }
    }
  }
  idlAttributes(OrientationSensor);
  class AbsoluteOrientationSensor extends OrientationSensor {
    constructor(options: Any = undefined) {
      constructing = KINDS.AbsoluteOrientationSensor;
      super();
      construct(this, 'AbsoluteOrientationSensor', options);
    }
  }
  class RelativeOrientationSensor extends OrientationSensor {
    constructor(options: Any = undefined) {
      constructing = KINDS.RelativeOrientationSensor;
      super();
      construct(this, 'RelativeOrientationSensor', options);
    }
  }
  class AmbientLightSensor extends Sensor {
    constructor(options: Any = undefined) {
      constructing = KINDS.AmbientLightSensor;
      super();
      construct(this, 'AmbientLightSensor', options);
    }
    get illuminance(): number | null {
      return reading(this, 'illuminance');
    }
  }
  idlAttributes(AmbientLightSensor);

  // --- Device Orientation and Motion events ------------------------------------
  //
  // `deviceorientation`, `deviceorientationabsolute` and `devicemotion` on
  // the window (DeviceOrientation Event), read from the same host sensors:
  // relative orientation, falling back to absolute; absolute orientation;
  // and the accelerometer, linear acceleration and gyroscope together. A
  // sensor a host does not have, or a permission not granted, gives one
  // event of nulls; one that comes and goes gives its values or nulls.

  /** A `double?` member of a dictionary, read as Web IDL reads it. */
  const nullableDouble = (dict: Any, key: string): number | null => {
    const v = dict[key];
    if (v === undefined || v === null) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) {
      throw new TypeError(`The provided double value is non-finite.`);
    }
    return n;
  };
  const dictOf = (value: Any): Any => {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' && typeof value !== 'function') {
      throw new TypeError('The provided value is not of type dictionary.');
    }
    return value;
  };
  let makingPart = false;
  class DeviceMotionEventAcceleration {
    declare _x: number | null;
    declare _y: number | null;
    declare _z: number | null;
    constructor() {
      if (!makingPart) throw new TypeError('Illegal constructor');
    }
    get x(): number | null {
      return this._x;
    }
    get y(): number | null {
      return this._y;
    }
    get z(): number | null {
      return this._z;
    }
  }
  idlAttributes(DeviceMotionEventAcceleration);
  class DeviceMotionEventRotationRate {
    declare _alpha: number | null;
    declare _beta: number | null;
    declare _gamma: number | null;
    constructor() {
      if (!makingPart) throw new TypeError('Illegal constructor');
    }
    get alpha(): number | null {
      return this._alpha;
    }
    get beta(): number | null {
      return this._beta;
    }
    get gamma(): number | null {
      return this._gamma;
    }
  }
  idlAttributes(DeviceMotionEventRotationRate);
  const part = (Kind: Any, fields: Record<string, number | null>): Any => {
    makingPart = true;
    let made: Any;
    try {
      made = new Kind();
    } finally {
      makingPart = false;
    }
    for (const key of Object.keys(fields)) {
      Object.defineProperty(made, `_${key}`, { value: fields[key] });
    }
    return made;
  };
  /** An acceleration of a `DeviceMotionEventAccelerationInit`, its members
   *  read in their order (`x`, `y`, `z`), or null where it was not given. */
  const accelerationOf = (init: Any, key: string): Any => {
    const given = init[key];
    if (given === undefined) return null;
    const d = dictOf(given);
    const x = nullableDouble(d, 'x');
    const y = nullableDouble(d, 'y');
    const z = nullableDouble(d, 'z');
    return part(DeviceMotionEventAcceleration, { x, y, z });
  };
  const rotationOf = (init: Any): Any => {
    const given = init.rotationRate;
    if (given === undefined) return null;
    const d = dictOf(given);
    const alpha = nullableDouble(d, 'alpha');
    const beta = nullableDouble(d, 'beta');
    const gamma = nullableDouble(d, 'gamma');
    return part(DeviceMotionEventRotationRate, { alpha, beta, gamma });
  };

  /** `requestPermission()` (DeviceOrientation Event, 9): granted where every
   *  permission the events need is, asked of the host where one is yet to
   *  be decided and the user's gesture is behind it. */
  const requestFor = (names: string[]): Promise<string> =>
    new Promise((resolve, reject) => {
      const states = names.map((n) => D.permission(n));
      if (states.every((s: string) => s === 'granted'))
        return resolve('granted');
      if (states.some((s: string) => s === 'denied')) return resolve('denied');
      if (!D.hasTransientActivation()) {
        reject(
          new DOMException(
            'requestPermission() requires a user gesture.',
            'NotAllowedError',
          ),
        );
        return;
      }
      const next = (i: number): void => {
        if (i === names.length) return resolve('granted');
        if (D.permission(names[i]) === 'granted') return next(i + 1);
        D.askPermission(names[i], (answer: string) =>
          answer === 'granted' ? next(i + 1) : resolve('denied'),
        );
      };
      next(0);
    });
  const MOTION_PERMISSIONS = ['accelerometer', 'gyroscope'];
  const ORIENTATION_PERMISSIONS = ['accelerometer', 'gyroscope'];
  const ABSOLUTE_PERMISSIONS = ['accelerometer', 'gyroscope', 'magnetometer'];

  class DeviceOrientationEvent extends Event {
    declare _o: Any;
    constructor(type: Any, init: Any = undefined) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'DeviceOrientationEvent': 1 argument required, but only 0 present.",
        );
      }
      const d = dictOf(init);
      const absolute = !!d.absolute;
      const alpha = nullableDouble(d, 'alpha');
      const beta = nullableDouble(d, 'beta');
      const gamma = nullableDouble(d, 'gamma');
      super(type, d);
      Object.defineProperty(this, '_o', {
        value: { alpha, beta, gamma, absolute },
      });
    }
    get alpha(): number | null {
      return this._o.alpha;
    }
    get beta(): number | null {
      return this._o.beta;
    }
    get gamma(): number | null {
      return this._o.gamma;
    }
    get absolute(): boolean {
      return this._o.absolute;
    }
    static requestPermission(absolute: Any = false): Promise<string> {
      return requestFor(
        absolute ? ABSOLUTE_PERMISSIONS : ORIENTATION_PERMISSIONS,
      );
    }
  }
  idlAttributes(DeviceOrientationEvent);
  class DeviceMotionEvent extends Event {
    declare _m: Any;
    constructor(type: Any, init: Any = undefined) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'DeviceMotionEvent': 1 argument required, but only 0 present.",
        );
      }
      const d = dictOf(init);
      // the members in their order: acceleration,
      // accelerationIncludingGravity, interval, rotationRate
      const acceleration = accelerationOf(d, 'acceleration');
      const withGravity = accelerationOf(d, 'accelerationIncludingGravity');
      const interval = d.interval === undefined ? 0 : Number(d.interval);
      if (!Number.isFinite(interval)) {
        throw new TypeError(
          "Failed to construct 'DeviceMotionEvent': The provided double value is non-finite.",
        );
      }
      const rotationRate = rotationOf(d);
      super(type, d);
      Object.defineProperty(this, '_m', {
        value: { acceleration, withGravity, rotationRate, interval },
      });
    }
    get acceleration(): Any {
      return this._m.acceleration;
    }
    get accelerationIncludingGravity(): Any {
      return this._m.withGravity;
    }
    get rotationRate(): Any {
      return this._m.rotationRate;
    }
    get interval(): number {
      return this._m.interval;
    }
    static requestPermission(): Promise<string> {
      return requestFor(MOTION_PERMISSIONS);
    }
  }
  idlAttributes(DeviceMotionEvent);
  for (const Kind of [DeviceOrientationEvent, DeviceMotionEvent]) {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    Object.defineProperty(Kind, 'requestPermission', { enumerable: true });
  }

  /** Values to 0.1, as the events give them (DeviceOrientation Event, 10). */
  const tenth = (v: Any): number | null => {
    const n = num(v);
    return n === null ? null : Math.round(n / 0.1) * 0.1;
  };
  const MOTION_INTERVAL = 16;

  /** One of the window's events while something listens to it: the host
   *  sensors it reads, by the realm's number for each watch. */
  interface DeviceSource {
    type: string;
    ids: Map<number, string>;
    latest: Map<string, { reading: Any; time: number }>;
    /** The sensors that are there to read. */
    sensors: string[];
    /** The time of each sensor's reading the last event was made of. */
    used: Map<string, number>;
    /** The last event's values, which a motion repeats at its interval. */
    snapshot: Any;
    timer: (() => void) | null;
    /** Whether the last snapshot was told since the document was hidden. */
    told: boolean;
    absolute: boolean;
  }
  const devices = new Map<string, DeviceSource>();
  const deviceIds = new Map<number, DeviceSource>();

  const visible = (): boolean => !D.hidden();
  /** Fire one of the window's events of what the source last read, or the
   *  nulls of one that reads nothing. */
  const fireDevice = (src: DeviceSource): void => {
    if (!visible() || !src.snapshot) return;
    src.told = true;
    const v = src.snapshot;
    if (src.type === 'devicemotion') {
      D.fireWindow(
        new DeviceMotionEvent('devicemotion', {
          acceleration: v.acceleration,
          accelerationIncludingGravity: v.withGravity,
          rotationRate: v.rotationRate,
          interval: MOTION_INTERVAL,
        }),
      );
    } else {
      D.fireWindow(new DeviceOrientationEvent(src.type, v));
    }
    // a listener that went with the event — `once` — leaves nothing to
    // tell, and the next one starts the sensors again, as they are then
    if (!D.listened(src.type) && devices.get(src.type) === src) {
      stopDevice(src);
    }
  };
  /** The source's values of its sensors' newest readings, where each sensor
   *  that is there has one newer than the last event's. */
  const snapshotOf = (src: DeviceSource): Any => {
    for (const sensor of src.sensors) {
      const at = src.latest.get(sensor);
      if (!at) return null;
      if (src.used.get(sensor) === at.time) return null;
    }
    for (const sensor of src.sensors) {
      src.used.set(sensor, src.latest.get(sensor)!.time);
    }
    const r = (sensor: string): Any => src.latest.get(sensor)?.reading ?? null;
    if (src.type === 'devicemotion') {
      const lin = r('linear-acceleration');
      const acc = r('accelerometer');
      const gyr = r('gyroscope');
      const deg = (v: Any): number | null => {
        const n = num(v);
        return n === null ? null : tenth((n * 180) / PI);
      };
      return {
        acceleration: lin
          ? { x: tenth(lin.x), y: tenth(lin.y), z: tenth(lin.z) }
          : { x: null, y: null, z: null },
        withGravity: acc
          ? { x: tenth(acc.x), y: tenth(acc.y), z: tenth(acc.z) }
          : { x: null, y: null, z: null },
        rotationRate: gyr
          ? { alpha: deg(gyr.x), beta: deg(gyr.y), gamma: deg(gyr.z) }
          : { alpha: null, beta: null, gamma: null },
      };
    }
    const o = src.sensors.length ? r(src.sensors[0]) : null;
    return {
      alpha: o ? tenth(o.alpha) : null,
      beta: o ? tenth(o.beta) : null,
      gamma: o ? tenth(o.gamma) : null,
      absolute: src.absolute,
    };
  };
  const NULL_MOTION = {
    acceleration: { x: null, y: null, z: null },
    withGravity: { x: null, y: null, z: null },
    rotationRate: { alpha: null, beta: null, gamma: null },
  };
  /** A sensor of a type the host has connected now. */
  const connected = (type: string): boolean => {
    const told = call('sensor', 'info', type);
    const info = typeof told === 'string' ? parse(told) : null;
    return !!info?.connected;
  };
  const stopDevice = (src: DeviceSource): void => {
    devices.delete(src.type);
    for (const id of src.ids.keys()) {
      deviceIds.delete(id);
      call('sensor', 'stop', id);
    }
    src.timer?.();
    src.timer = null;
  };
  /** Start an event's sensors as something comes to listen for it. */
  const startDevice = (type: string): void => {
    if (devices.has(type) || !D.active()) return;
    const absoluteEvent = type === 'deviceorientationabsolute';
    const src: DeviceSource = {
      type,
      ids: new Map(),
      latest: new Map(),
      sensors: [],
      used: new Map(),
      snapshot: null,
      timer: null,
      told: false,
      absolute: absoluteEvent,
    };
    devices.set(type, src);
    const names =
      type === 'devicemotion'
        ? MOTION_PERMISSIONS
        : absoluteEvent
          ? ABSOLUTE_PERMISSIONS
          : ORIENTATION_PERMISSIONS;
    const granted = names.every((n) => D.permission(n) === 'granted');
    if (granted) {
      if (type === 'devicemotion') {
        src.sensors = [
          'accelerometer',
          'linear-acceleration',
          'gyroscope',
        ].filter(connected);
      } else if (absoluteEvent) {
        src.sensors = connected('absolute-orientation')
          ? ['absolute-orientation']
          : [];
      } else if (connected('relative-orientation')) {
        src.sensors = ['relative-orientation'];
      } else if (connected('absolute-orientation')) {
        // relative orientation falls back to absolute (8.1)
        src.sensors = ['absolute-orientation'];
        src.absolute = true;
      }
    }
    if (!src.sensors.length) {
      // a UA that can never say fires one event of nulls (8.1, 8.3)
      src.snapshot =
        type === 'devicemotion'
          ? NULL_MOTION
          : { alpha: null, beta: null, gamma: null, absolute: absoluteEvent };
      task(() => {
        if (devices.get(type) === src) fireDevice(src);
      });
      return;
    }
    for (const sensor of src.sensors) {
      const id = nextId++;
      src.ids.set(id, sensor);
      deviceIds.set(id, src);
      call(
        'sensor',
        'watch',
        sensor,
        type === 'devicemotion' ? 1000 / MOTION_INTERVAL : DEFAULT_FREQUENCY,
        id,
      );
    }
    if (type === 'devicemotion') {
      // a motion is told at its interval, of the newest values it has
      src.timer = D.every(() => {
        if (!D.listened(type)) return stopDevice(src);
        fireDevice(src);
      }, MOTION_INTERVAL);
    }
    watchVisibility();
  };
  const deviceReading = (id: number, reading: Any, time: number): boolean => {
    const src = deviceIds.get(id);
    if (!src) return false;
    if (!D.listened(src.type)) {
      stopDevice(src);
      return true;
    }
    src.latest.set(src.ids.get(id)!, { reading: reading ?? {}, time });
    const made = snapshotOf(src);
    if (!made) return true;
    src.snapshot = made;
    src.told = false;
    // never from inside the call that brought it
    if (src.type !== 'devicemotion') {
      task(() => {
        if (devices.get(src.type) === src) fireDevice(src);
      });
    }
    return true;
  };
  /** A document shown again tells what it holds back. */
  const deviceShown = (): void => {
    for (const src of devices.values()) {
      if (!D.listened(src.type)) {
        stopDevice(src);
        continue;
      }
      if (src.type !== 'devicemotion' && src.snapshot) fireDevice(src);
    }
  };

  type Exposure = { window: boolean; worker: boolean };
  const exposed = new Map<string, [Any, Exposure]>();
  const expose = (Kind: Any, e: Exposure): void => {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    for (const key of Object.getOwnPropertyNames(Kind.prototype)) {
      if (key === 'constructor' || key.startsWith('_')) continue;
      const d = Object.getOwnPropertyDescriptor(Kind.prototype, key)!;
      if ('value' in d && typeof d.value === 'function') {
        Object.defineProperty(Kind.prototype, key, { ...d, enumerable: true });
      }
    }
    exposed.set(Kind.name, [Kind, e]);
  };
  const ANY = { window: true, worker: true };
  const WINDOW = { window: true, worker: false };
  // a constructor's `length` is its required arguments', none of these'
  for (const Kind of [
    Accelerometer,
    LinearAccelerationSensor,
    GravitySensor,
    Gyroscope,
    Magnetometer,
    UncalibratedMagnetometer,
    AbsoluteOrientationSensor,
    RelativeOrientationSensor,
    AmbientLightSensor,
  ]) {
    Object.defineProperty(Kind, 'length', { value: 0 });
  }
  expose(Sensor, ANY);
  expose(SensorErrorEvent, ANY);
  expose(Accelerometer, WINDOW);
  expose(LinearAccelerationSensor, WINDOW);
  expose(GravitySensor, WINDOW);
  expose(Gyroscope, WINDOW);
  expose(Magnetometer, WINDOW);
  expose(UncalibratedMagnetometer, WINDOW);
  expose(OrientationSensor, WINDOW);
  expose(AbsoluteOrientationSensor, WINDOW);
  expose(RelativeOrientationSensor, WINDOW);
  expose(AmbientLightSensor, WINDOW);
  expose(DeviceOrientationEvent, WINDOW);
  expose(DeviceMotionEvent, WINDOW);
  expose(DeviceMotionEventAcceleration, WINDOW);
  expose(DeviceMotionEventRotationRate, WINDOW);

  return {
    names: [...exposed.keys()],
    listening(type: string): void {
      startDevice(type);
    },
    interfaces(worker: boolean, secure: boolean): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      if (!secure) return out;
      for (const [name, [Kind, e]] of exposed) {
        if (worker ? e.worker : e.window) out[name] = Kind;
      }
      return out;
    },
  };
}
