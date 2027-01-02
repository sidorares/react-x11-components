// What a page's small navigator interfaces ask of the machine it is shown on:
// the seam `<Html scripts>` asks for `navigator.devicePosture`,
// `navigator.getBattery()`, `navigator.keyboard.getLayoutMap()` and
// `navigator.share()` (`scripts/navigator-apis.ts`), and for what tells a page
// of the machine or its user: idleness, fonts, contacts, screens
// (`scripts/machine-apis.ts`), and its USB devices (`scripts/usb-apis.ts`).
//
// Nothing here is a default a host gets without asking: with no
// `scripts.devices` a page is told what a machine with none of these answers
// — a screen that does not fold, a battery whose status cannot be told
// (Battery Status API 4.1's default values), a keyboard layout nobody named
// and no share target. A host that hands one says what it knows, and only
// that: each member is optional, and one left out is that thing unknown.

import type { HtmlFile } from './files.js';
import type { HtmlPayments } from './payments.js';
import type { HtmlBluetooth } from './bluetooth.js';
import type { HtmlUsb } from './usb.js';
import type { HtmlXR } from './webxr.js';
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

/** A picture a page asks about: its pixels, four bytes each, straight sRGB. */
export interface HtmlShapeImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface HtmlShapePoint {
  x: number;
  y: number;
}

/** What was found in a picture, in its pixels. */
export interface HtmlShape {
  boundingBox: { x: number; y: number; width: number; height: number };
}

export interface HtmlDetectedFace extends HtmlShape {
  landmarks?: readonly {
    type?: 'mouth' | 'eye' | 'nose';
    locations: readonly HtmlShapePoint[];
  }[];
}

export interface HtmlDetectedText extends HtmlShape {
  rawValue: string;
  /** Its corners, clockwise from its top left. */
  cornerPoints: readonly HtmlShapePoint[];
}

export interface HtmlDetectedBarcode extends HtmlDetectedText {
  /** One of the API's formats, `qr_code` or `ean_13` say. */
  format: string;
}

/** What a page's `FaceDetector`, `BarcodeDetector` and `TextDetector` ask,
 *  each there only where its member is. */
export interface HtmlShapes {
  faces?: {
    detect(
      image: HtmlShapeImage,
      options: { maxDetectedFaces: number; fastMode: boolean },
    ): Promise<readonly HtmlDetectedFace[]>;
  };
  barcodes?: {
    /** The formats it reads. */
    formats(): Promise<readonly string[]>;
    /** `formats` is what the page looks for, none for any. */
    detect(
      image: HtmlShapeImage,
      options: { formats: readonly string[] },
    ): Promise<readonly HtmlDetectedBarcode[]>;
  };
  text?: {
    /** Whether it can be used, which may have a model to load first. Absent,
     *  it can. */
    ready?(): Promise<boolean>;
    detect(image: HtmlShapeImage): Promise<readonly HtmlDetectedText[]>;
  };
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
  /** Be told that the posture, the battery, the screens or the managed
   *  configuration moved. Answers how to stop. */
  watch?(
    listener: (what: 'posture' | 'battery' | 'screens' | 'managed') => void,
  ): () => void;
  /** Whether the user is there and the screen is locked (Idle Detection),
   *  behind the `idle-detection` permission. Absent, it cannot be told, and a
   *  page's `start()` fails with `NotSupportedError`. */
  idle?: HtmlIdle;
  /** The fonts installed, for a page the user granted `local-fonts` (Local
   *  Font Access). Absent, a page that was granted it is told of none. */
  fonts?(): Promise<readonly HtmlLocalFont[]>;
  /** Let the user pick a colour off the screen (EyeDropper API): the colour as
   *  `#rrggbb`, or null where they gave it up. `signal` aborts where the page
   *  does. Absent, a page has no `EyeDropper`, as in a browser with none, so
   *  that it draws no button that comes to nothing. */
  eyeDropper?(signal: HtmlAbortSignal): Promise<string | null>;
  /** What finds faces, barcodes and text in a page's pictures (Accelerated
   *  Shape Detection). Absent, or for a kind it has none for, a page has no
   *  such detector, as in a browser on a machine with none, so that it
   *  loads one of its own. */
  shapes?: HtmlShapes;
  /** The user's contacts (Contact Picker API), one asked for at a time and
   *  each time chosen by the user. Absent, there is no
   *  `navigator.contacts`, as in a desktop's browser. */
  contacts?: HtmlContacts;
  /** The file pickers of File System Access. Absent, a page has no
   *  `showOpenFilePicker()` nor its two kin, as in Firefox and Safari. */
  filePickers?: HtmlFilePickers;
  /** What whoever manages this machine configured for an origin (Managed
   *  Configuration API): the values of the keys there are, or null where the
   *  origin is not managed. Absent, no origin is, and a page's
   *  `getManagedConfiguration()` fails with `NotAllowedError`. */
  managed?(
    keys: readonly string[],
    origin: string,
  ): Promise<Readonly<Record<string, unknown>> | null>;
  /** Badge the application for an origin (Badging API): with a count, with a
   *  `'flag'` that says no number, or null to clear it. Absent, nothing shows
   *  one, which the specification lets a user agent do and a page is not
   *  told. */
  badge?(badge: number | 'flag' | null, origin: string): void;
  /** The screens there are (Window Management), for a page the user granted
   *  `window-management`; whether there is more than one is told to any
   *  page. Absent, a page is told of the one its `screen` measures. */
  screens?(): readonly HtmlScreen[];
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
  /** The user's digital wallet (Digital Credentials): what a page's request
   *  for a document of the user's, a driving licence say, or its offer of
   *  one, is shown in, for the user to agree to. One request is under way at
   *  a time, in a page and its frames. Absent, a request waits until its page
   *  gives it up. */
  wallet?: HtmlWallet;
  /** The one-time code of a message that came for an origin (WebOTP), or null
   *  where the user would not have it handed over. `signal` aborts where the
   *  page gave it up. Absent, none ever comes, and a request waits. */
  oneTimeCode?(origin: string, signal: HtmlAbortSignal): Promise<string | null>;
  /** Who confirms a payment with the user, and who is told of the payment
   *  apps a method names (`payments.ts`). Absent, a page's `PaymentRequest`
   *  supports no method. Nothing here charges anyone. */
  payments?: HtmlPayments;
  /** The USB devices attached and the chooser that hands a page one (WebUSB,
   *  `usb.ts`), which `nodeUsb()` is over the `usb` package. Absent, a page
   *  finds no device. */
  usb?: HtmlUsb;
  /** The Bluetooth devices near, the chooser that hands a page one and the
   *  way to connect to it (Web Bluetooth, `bluetooth.ts`). Absent, a page is
   *  told there is no adapter. */
  bluetooth?: HtmlBluetooth;
  /** The headset, or what stands for one (WebXR). Absent, a page has no
   *  `navigator.xr`. */
  xr?: HtmlXR;
}

/** What a page is told of the machine's memory (Device Memory API 3.1): the
 *  nearest power of two, held between 0.25 and 8 so that an uncommon machine
 *  says no more of itself; null where its host says nothing. */
export function deviceMemoryOf(devices?: HtmlDevices): number | null {
  return roundedMemory(devices?.deviceMemory?.());
}

export function roundedMemory(gib: number | undefined): number | null {
  if (gib === undefined || !(gib > 0)) return null;
  const below = 2 ** Math.floor(Math.log2(gib));
  const nearest = gib - below < below * 2 - gib ? below : below * 2;
  return Math.min(8, Math.max(0.25, nearest));
}

/** What a page asks of a wallet, by any of the protocols it names. */
export interface HtmlWalletRequest {
  /** Whether the page asks for a credential or offers the wallet one. */
  kind: 'get' | 'create';
  requests: readonly { protocol: string; data: unknown }[];
  /** The origin of the document that asks, and of the page it is in. */
  origin: string;
  topOrigin: string;
}

export interface HtmlWallet {
  /** Show a request: what the wallet answers, in the protocol it answered
   *  by, or null where the user declined. `signal` aborts where the page gave
   *  it up. */
  request(
    asked: HtmlWalletRequest,
    signal: HtmlAbortSignal,
  ): Promise<{ protocol: string; data: unknown } | null>;
}

/** What a host is handed to hear that a page gave up. */
export interface HtmlAbortSignal {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void): void;
}

/** Whether the user is there (Idle Detection, 3). */
export interface HtmlIdleState {
  user: 'active' | 'idle';
  screen: 'locked' | 'unlocked';
}

export interface HtmlIdle {
  /** Be told the state now, and as it changes: the user is `idle` once
   *  nothing has been heard of them for `threshold` milliseconds, a minute at
   *  least. Answers how to stop. */
  watch(
    threshold: number,
    listener: (state: HtmlIdleState) => void,
  ): () => void;
}

/** A font installed (Local Font Access, `FontData`). */
export interface HtmlLocalFont {
  postscriptName: string;
  fullName: string;
  family: string;
  style: string;
  /** Its file, one face of a collection as an sfnt of its own: read as a
   *  page asks for it. */
  bytes(): Promise<Uint8Array>;
}

/** A property of a contact (Contact Picker API, `ContactProperty`). */
export type HtmlContactProperty = 'address' | 'email' | 'icon' | 'name' | 'tel';

/** A contact the user chose: what of it a page asked for. */
export interface HtmlContact {
  name?: readonly string[];
  email?: readonly string[];
  tel?: readonly string[];
  address?: readonly HtmlContactAddress[];
  icon?: readonly { type: string; bytes: Uint8Array }[];
}

/** An address of a contact's: a part left out is an empty one. */
export interface HtmlContactAddress {
  city?: string;
  country?: string;
  dependentLocality?: string;
  organization?: string;
  phone?: string;
  postalCode?: string;
  recipient?: string;
  region?: string;
  sortingCode?: string;
  addressLine?: readonly string[];
}

/** What a page asked a picker for. Every word of it is the page's. */
export interface HtmlPickerRequest {
  kind: 'open' | 'save' | 'directory';
  /** More than one file may be picked (`open`). */
  multiple?: boolean;
  /** The kinds of file it takes: extensions by MIME type. */
  types?: { description: string; accept: Record<string, string[]> }[];
  /** No choice of every file beside `types`. */
  excludeAcceptAllOption?: boolean;
  /** The name to offer (`save`), with nothing in it that is a place. */
  suggestedName?: string;
  /** Where to start: a directory every desktop has, or what was picked
   *  before. */
  startIn?:
    | 'desktop'
    | 'documents'
    | 'downloads'
    | 'music'
    | 'pictures'
    | 'videos'
    | HtmlPickedEntry;
  /** The page's own name for this picker, to start where it last was. */
  id?: string;
  /** What a directory is for. */
  mode?: 'read' | 'readwrite';
}
/** A file the user picked, or one in a directory they did. */
export interface HtmlPickedFile {
  kind: 'file';
  /** Its name alone: no path reaches a page. */
  name: string;
  read(): Promise<HtmlFile>;
  /** All of what it holds now, in place of what it held. */
  write(bytes: Uint8Array): Promise<void>;
}
export interface HtmlPickedDirectory {
  kind: 'directory';
  name: string;
  entries(): Promise<readonly HtmlPickedEntry[]>;
  /** One by its name, which has no separator in it, or null. **A link that
   *  leads out of the directory is the host's to answer null for.** */
  get(name: string): Promise<HtmlPickedEntry | null>;
  create(name: string, kind: 'file' | 'directory'): Promise<HtmlPickedEntry>;
  /** One gone, a directory with all it holds only where `recursive`. */
  remove(name: string, recursive: boolean): Promise<void>;
}
export type HtmlPickedEntry = HtmlPickedFile | HtmlPickedDirectory;
/** The user's files, as a page may ask for them (File System Access). What a
 *  page can reach is what `show` answered and what is in it, and nothing of
 *  where that is. */
export interface HtmlFilePickers {
  /** Ask the user, with a press of theirs behind it: what they picked, or
   *  null where they gave it up. Nothing is opened but by this. The same
   *  entry handed back is the same one to a page. */
  show(
    request: HtmlPickerRequest,
    origin: string,
  ): Promise<readonly HtmlPickedEntry[] | null>;
  /** Whether a page may change what was picked: asked once for each entry
   *  `show` answered, before the first change. Nothing is written without a
   *  `true`. */
  mayWrite(entry: HtmlPickedEntry, origin: string): Promise<boolean>;
}

export interface HtmlContacts {
  /** What can be asked of a contact here. */
  properties(): readonly HtmlContactProperty[];
  /** Let the user choose contacts, one where `multiple` is false: none where
   *  they chose none, null where no chooser could be shown. */
  select(
    properties: readonly HtmlContactProperty[],
    multiple: boolean,
    origin: string,
  ): Promise<readonly HtmlContact[] | null>;
}

/** A screen (Window Management, `ScreenDetailed`), in CSS pixels of the
 *  space all of them share. */
export interface HtmlScreen {
  left: number;
  top: number;
  width: number;
  height: number;
  /** What of it windows may use: all of it where it is left out. */
  avail?: { left: number; top: number; width: number; height: number };
  devicePixelRatio?: number;
  /** What the user knows it by. */
  label?: string;
  primary?: boolean;
  /** Built into the machine. */
  internal?: boolean;
  /** The one the page's window is on: the first where none says so. */
  current?: boolean;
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
