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
}

/** What `installDom` has of this. */
export interface SensorInternals {
  /** The interfaces this global has, by name. */
  interfaces(worker: boolean, secure: boolean): Record<string, unknown>;
  /** Every interface name this may define. */
  names: readonly string[];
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
    s.values = p.latest.values;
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
          s.values = had.values;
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

  return {
    names: [...exposed.keys()],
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
