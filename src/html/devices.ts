// What a page's small navigator interfaces ask of the machine it is shown on:
// the seam `<Html scripts>` asks for `navigator.devicePosture`,
// `navigator.getBattery()`, `navigator.keyboard.getLayoutMap()` and
// `navigator.share()` (`scripts/navigator-apis.ts`).
//
// Nothing here is a default a host gets without asking: with no
// `scripts.devices` a page is told what a machine with none of these answers
// — a screen that does not fold, a battery whose status cannot be told
// (Battery Status API 4.1's default values), a keyboard layout nobody named
// and no share target. A host that hands one says what it knows, and only
// that: each member is optional, and one left out is that thing unknown.

import type { HtmlPayments } from './payments.js';
import type { VirtualAuthenticator } from './webauthn.js';

/** A battery's status (Battery Status API, 4). A time that is not known is
 *  null, which a page reads as +Infinity. */
export interface HtmlBatteryStatus {
  charging: boolean;
  /** Seconds until full, 0 where it is full, null where it is not known. */
  chargingTime: number | null;
  /** Seconds until empty, null where it is not known or it is charging. */
  dischargingTime: number | null;
  /** From 0 to 1. A page is told it to two places at most. */
  level: number;
}

/** What a page shares (Web Share API, `ShareData`), its URL resolved. */
export interface HtmlShareData {
  title?: string;
  text?: string;
  url?: string;
  /** Each file shared, with its bytes. */
  files?: { name: string; type: string; bytes: Uint8Array }[];
}

export interface HtmlDevices {
  /** How a foldable screen is held now (Device Posture API). Absent, it is
   *  one that does not fold: `continuous`. */
  posture?(): 'continuous' | 'folded';
  /** The battery's status now. Absent, or null, it cannot be told. */
  battery?(): HtmlBatteryStatus | null;
  /** How much memory the machine has, in GiB (Device Memory API). It says
   *  something of the machine to every page that asks, so it is the host's to
   *  hand over: absent, `navigator.deviceMemory` is not there, and no request
   *  carries it. A page is told the nearest power of two from 0.25 to 8
   *  (`deviceMemoryOf`). */
  deviceMemory?(): number;
  /** The keyboard's layout (Keyboard Map): each physical key's `code` and
   *  what it types, `{ KeyA: 'a', … }`. Absent, nobody named one, and a page
   *  is handed an empty map. */
  keyboardLayout?(): Readonly<Record<string, string>>;
  /** Share what a page asked to, with a press of the user's behind it:
   *  resolves once shared, rejects where the user cancelled. Absent, there is
   *  no share target, and every share is aborted. */
  share?(data: HtmlShareData, origin: string): Promise<void>;
  /** Be told that the posture or the battery moved. Answers how to stop. */
  watch?(listener: (what: 'posture' | 'battery') => void): () => void;
  /** The device's motion and environment sensors (Generic Sensor API and
   *  its concrete sensors). Absent, the device has none, and a page's
   *  sensor fails to start with `NotReadableError`. */
  sensors?: HtmlSensors;
  /** How hard the device is working (Compute Pressure). Absent, no source is
   *  supported, and a page's `observe()` rejects with `NotSupportedError`. */
  pressure?: HtmlPressure;
  /** Where the device is (Geolocation API). Absent, it cannot be told, and a
   *  page's request that gets past its permission comes to
   *  `POSITION_UNAVAILABLE`. */
  geolocation?: HtmlGeolocation;
  /** The authenticators attached now (Web Authentication), first asked first:
   *  software ones, `VirtualAuthenticator`s of `@react-x11/components/html`'s
   *  WebAuthn module. Absent, or none, there is none attached, and a page's
   *  `navigator.credentials.create()` or `get()` waits for one until its
   *  timeout and fails with `NotAllowedError`. */
  authenticators?(): readonly VirtualAuthenticator[];
  /** Who confirms a payment with the user, and who is told of the payment
   *  apps a method names (`payments.ts`). Absent, a page's `PaymentRequest`
   *  supports no method. Nothing here charges anyone. */
  payments?: HtmlPayments;
}

/** What a page is told of the machine's memory (Device Memory API 3.1): the
 *  nearest power of two, held between 0.25 and 8 so that an uncommon machine
 *  says no more of itself; null where its host says nothing. */
export function deviceMemoryOf(devices?: HtmlDevices): number | null {
  const gib = devices?.deviceMemory?.();
  if (gib === undefined || !(gib > 0)) return null;
  const below = 2 ** Math.floor(Math.log2(gib));
  const nearest = gib - below < below * 2 - gib ? below : below * 2;
  return Math.min(8, Math.max(0.25, nearest));
}

/** Where a device is (Geolocation API, `GeolocationCoordinates`): degrees
 *  of latitude and longitude, and metres. What is not known is left out or
 *  null. */
export interface HtmlGeolocationCoordinates {
  latitude: number;
  longitude: number;
  /** How far the device may be from where it says, in metres. */
  accuracy: number;
  altitude?: number | null;
  altitudeAccuracy?: number | null;
  /** Degrees clockwise from true north. */
  heading?: number | null;
  /** Metres a second. */
  speed?: number | null;
}

/** A host's position source. */
export interface HtmlGeolocation {
  /** Where the device is now, or null where that cannot be told: what a
   *  page's request comes to, `POSITION_UNAVAILABLE` for null. An
   *  `approximate` request is the host's to coarsen to a larger area, as it
   *  sees fit; a page is handed no altitude, heading or speed with it. */
  position(mode: 'precise' | 'approximate'): HtmlGeolocationCoordinates | null;
  /** Be told that the position moved, which a page's watches acquire
   *  again. Answers how to stop. */
  watch?(listener: () => void): () => void;
}

/** A source of pressure (Compute Pressure, 4.1). */
export type HtmlPressureSource = 'cpu';
/** How hard it is working (Compute Pressure, 4.2). */
export type HtmlPressureState = 'nominal' | 'fair' | 'serious' | 'critical';

export interface HtmlPressure {
  /** Whether the device can tell a source's pressure. */
  supported(source: HtmlPressureSource): boolean;
  /**
   * Be told a source's state as it changes, with the time it was taken, in
   * milliseconds on `performance.timeOrigin`'s clock (`timeOrigin + now()`):
   * the newest state at once where there is one. Answers how to stop.
   */
  watch(
    source: HtmlPressureSource,
    listener: (state: HtmlPressureState, time: number) => void,
  ): () => void;
}

/** A sensor a host may have, by the name WebDriver's virtual sensors use
 *  (Generic Sensor, 9). */
export type HtmlSensorType =
  | 'accelerometer'
  | 'linear-acceleration'
  | 'gravity'
  | 'gyroscope'
  | 'magnetometer'
  | 'uncalibrated-magnetometer'
  | 'absolute-orientation'
  | 'relative-orientation'
  | 'geolocation'
  | 'ambient-light';

/** What a host says of one of its sensors. */
export interface HtmlSensorSource {
  /** Whether it can be read now: one that is not fails a page's `start()`
   *  with `NotReadableError`. */
  connected: boolean;
  /** The sampling frequencies it takes, in hertz: what a page asks for is
   *  held between them (and at most 60). */
  minSamplingFrequency?: number;
  maxSamplingFrequency?: number;
}

/**
 * A raw reading, as WebDriver's `update_virtual_sensor` writes one: `x`,
 * `y`, `z` for a motion sensor or a magnetometer (with `xBias`, `yBias`,
 * `zBias` uncalibrated), `alpha`, `beta`, `gamma` in degrees for an
 * orientation sensor, `illuminance` in lux. The page is handed it rounded,
 * as the specifications have it for privacy.
 */
export type HtmlSensorReading = Readonly<Record<string, number | null>>;

export interface HtmlSensors {
  /** What the sensor of a type is, or null where there is none. */
  source(type: HtmlSensorType): HtmlSensorSource | null;
  /**
   * Read a sensor at a sampling frequency, in hertz: the host hands each
   * reading to `listener` with the time it was taken, in milliseconds since
   * the epoch on `performance.timeOrigin`'s clock (`timeOrigin + now()`), and
   * hands the newest it has at once where it has one. Answers a way to ask
   * for another frequency and a way to stop.
   */
  watch(
    type: HtmlSensorType,
    frequency: number,
    listener: (reading: HtmlSensorReading, time: number) => void,
  ): { frequency(hz: number): void; stop(): void };
}
