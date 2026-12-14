// What a tab emulates of the device and the reader, for its pages: one
// record a tab's page process holds, which both the developer tools'
// Emulation panel (`devtools/emulation.tsx`) and a remote debugging client
// (`remote/agent.ts`) change a part of at a time, and which `page.tsx` hands
// each document it draws: as `<Html>`'s props, where `<Html>` takes the
// value itself (the colour scheme, a turned or folding screen), and as the
// seams of `scripts.devices` where the page asks a device (where it is, how
// it is held, its battery, how hard it is working).
//
// Only what changes how a page behaves under development, and that a page
// cannot tell from a real device, is here. The window's size is the
// browser's (a remote client's `Emulation.setDeviceMetricsOverride` sizes
// the pane), and a time zone or a locale is the process's, which a page's
// `Intl` reads and nothing here can move for one tab.
import type {
  HtmlBatteryStatus,
  HtmlDevices,
  HtmlDisplay,
  HtmlGeolocationCoordinates,
  HtmlPressureState,
  HtmlScreenOrientation,
  HtmlSensorReading,
  HtmlSensorType,
} from '../../src/html/index.js';

/** A device's attitude in degrees, as `DeviceOrientationEvent` has it:
 *  about z (0 to 360), x (-180 to 180) and y (-90 to 90). */
export interface Attitude {
  alpha: number;
  beta: number;
  gamma: number;
}

/** What a tab emulates. A field left out is the machine's own answer. */
export interface Emulation {
  colorScheme?: 'light' | 'dark';
  reducedMotion?: boolean;
  scriptsDisabled?: boolean;
  userAgent?: string;
  /** `Page.addScriptToEvaluateOnNewDocument`'s scripts, in order. */
  preludes: string[];
  /** How the screen is turned (`<Html screenOrientation>`). */
  screenOrientation?: HtmlScreenOrientation;
  /** A folding screen (`<Html foldingScreen>`). */
  foldingScreen?: HtmlDisplay;
  /** Where the device is, or that it cannot be told. */
  geolocation?: HtmlGeolocationCoordinates | 'unavailable';
  /** How the device is held: what its orientation sensors, and so a
   *  page's `deviceorientation`, read. */
  attitude?: Attitude;
  /** Its battery. */
  battery?: { level: number; charging: boolean };
  /** How hard its processor is working (Compute Pressure). */
  pressure?: HtmlPressureState;
}

export const NO_EMULATION: Emulation = { preludes: [] };

/** How many fields of an emulation override the machine, for a badge. */
export function overrides(e: Emulation): number {
  let n = 0;
  for (const key of [
    'colorScheme',
    'reducedMotion',
    'scriptsDisabled',
    'userAgent',
    'screenOrientation',
    'foldingScreen',
    'geolocation',
    'attitude',
    'battery',
    'pressure',
  ] as const) {
    if (e[key] !== undefined && e[key] !== false) n += 1;
  }
  return n;
}

/** Places a developer tries a page in, as Chrome's Sensors panel lists
 *  them. */
export const LOCATIONS: readonly {
  name: string;
  latitude: number;
  longitude: number;
}[] = [
  { name: 'Berlin', latitude: 52.520007, longitude: 13.404954 },
  { name: 'London', latitude: 51.507351, longitude: -0.127758 },
  { name: 'Melbourne', latitude: -37.813628, longitude: 144.963058 },
  { name: 'Mountain View', latitude: 37.386052, longitude: -122.083851 },
  { name: 'Mumbai', latitude: 19.075984, longitude: 72.877656 },
  { name: 'San Francisco', latitude: 37.774929, longitude: -122.419416 },
  { name: 'Shanghai', latitude: 31.230416, longitude: 121.473701 },
  { name: 'São Paulo', latitude: -23.55052, longitude: -46.633309 },
  { name: 'Tokyo', latitude: 35.689487, longitude: 139.691706 },
];

/** Ways a phone is held, as Chrome's Sensors panel names them. */
export const ATTITUDES: readonly { name: string; attitude: Attitude }[] = [
  { name: 'Portrait', attitude: { alpha: 0, beta: 90, gamma: 0 } },
  {
    name: 'Portrait upside down',
    attitude: { alpha: 180, beta: -90, gamma: 0 },
  },
  { name: 'Landscape left', attitude: { alpha: 90, beta: 0, gamma: -90 } },
  { name: 'Landscape right', attitude: { alpha: 270, beta: 0, gamma: 90 } },
  { name: 'Display up', attitude: { alpha: 0, beta: 0, gamma: 0 } },
  { name: 'Display down', attitude: { alpha: 0, beta: 180, gamma: 0 } },
];

/** The four orientations a screen turns to. */
export const ORIENTATIONS: readonly HtmlScreenOrientation['type'][] = [
  'portrait-primary',
  'portrait-secondary',
  'landscape-primary',
  'landscape-secondary',
];

export const PRESSURE_STATES: readonly HtmlPressureState[] = [
  'nominal',
  'fair',
  'serious',
  'critical',
];

/** The orientation sensors an attitude answers for. */
const ATTITUDE_SENSORS: readonly HtmlSensorType[] = [
  'relative-orientation',
  'absolute-orientation',
];

/**
 * A page's devices under an emulation: each seam reads the emulation as it
 * is when the page asks, and its watchers are told as it changes (`moved`).
 * Where the emulation says nothing of a device, the seam answers as a
 * machine with none of it does: no position, no orientation sensor, a
 * battery it cannot tell, no pressure source.
 */
export function emulatedDevices(now: () => Emulation): {
  devices: HtmlDevices;
  /** The emulation changed from `before`: tell what reads what moved. */
  moved(before: Emulation): void;
} {
  const geolocationHeard = new Set<() => void>();
  const deviceHeard = new Set<(what: 'posture' | 'battery') => void>();
  const sensorHeard = new Map<
    string,
    Set<(reading: HtmlSensorReading, time: number) => void>
  >();
  const pressureHeard = new Set<
    (state: HtmlPressureState, time: number) => void
  >();
  const stamp = () => performance.timeOrigin + performance.now();
  const reading = (a: Attitude): HtmlSensorReading => ({ ...a });
  const devices: HtmlDevices = {
    battery: (): HtmlBatteryStatus | null => {
      const b = now().battery;
      if (!b) return null;
      return {
        level: b.level,
        charging: b.charging,
        chargingTime: b.charging && b.level >= 1 ? 0 : null,
        dischargingTime: null,
      };
    },
    watch: (listener) => {
      deviceHeard.add(listener);
      return () => void deviceHeard.delete(listener);
    },
    geolocation: {
      position: () => {
        const g = now().geolocation;
        return g && g !== 'unavailable' ? g : null;
      },
      watch: (listener) => {
        geolocationHeard.add(listener);
        return () => void geolocationHeard.delete(listener);
      },
    },
    sensors: {
      source: (type) =>
        now().attitude && ATTITUDE_SENSORS.includes(type)
          ? { connected: true }
          : null,
      watch: (type, _frequency, listener) => {
        let heard = sensorHeard.get(type);
        if (!heard) sensorHeard.set(type, (heard = new Set()));
        heard.add(listener);
        const a = now().attitude;
        if (a) listener(reading(a), stamp());
        return {
          frequency() {},
          stop: () => void heard.delete(listener),
        };
      },
    },
    pressure: {
      supported: (source) => source === 'cpu' && !!now().pressure,
      watch: (_source, listener) => {
        pressureHeard.add(listener);
        const p = now().pressure;
        if (p) listener(p, stamp());
        return () => void pressureHeard.delete(listener);
      },
    },
  };
  const moved = (before: Emulation): void => {
    const after = now();
    if (before.geolocation !== after.geolocation) {
      for (const l of [...geolocationHeard]) l();
    }
    if (before.battery !== after.battery) {
      for (const l of [...deviceHeard]) l('battery');
    }
    if (before.attitude !== after.attitude && after.attitude) {
      const r = reading(after.attitude);
      const time = stamp();
      for (const type of ATTITUDE_SENSORS) {
        for (const l of [...(sensorHeard.get(type) ?? [])]) l(r, time);
      }
    }
    if (before.pressure !== after.pressure && after.pressure) {
      const time = stamp();
      for (const l of [...pressureHeard]) l(after.pressure, time);
    }
  };
  return { devices, moved };
}
