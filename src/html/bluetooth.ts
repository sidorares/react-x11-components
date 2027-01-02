// What `navigator.bluetooth` (Web Bluetooth) asks a host for: whether there is
// a Bluetooth adapter, a chooser that hands a page one device near it, and a
// connection to a device the page was handed (`scripts.devices.bluetooth`,
// `HtmlDevices`).
//
// Nothing is a default: with no `bluetooth` a page is told there is no adapter,
// and with no `choose` it is given no device, since one a page reaches is one
// the user picked. No library is behind this: an adapter for one is the host's.
//
// What the specification asks of a browser is `<Html>`'s and not the host's,
// and the same whatever the seam is (`scripts/bluetooth.ts`): the gesture and
// the policy, the filters, which origin was handed which device and which of
// its services, and the blocklist.
//
// A UUID here is always the whole of one in lower case
// (`0000180d-0000-1000-8000-00805f9b34fb`).

/** What a device says of itself as it advertises. */
export interface HtmlBluetoothAdvertisement {
  /** Null where it gives none, which is not an empty name. */
  name: string | null;
  /** The services it says it has. */
  services: readonly string[];
  /** What it says of its manufacturer, by company identifier. */
  manufacturerData?: readonly { companyIdentifier: number; data: Uint8Array }[];
}

/** What a connection tells. */
export interface HtmlBluetoothConnectionEvents {
  /** The device went, or the connection did, and not by `disconnect()`. */
  disconnected(): void;
  /** The two ends settled on another ATT_MTU, 23 until they do. */
  mtuChanged(mtu: number): void;
  /** A characteristic whose notifications were asked for has a value. */
  valueChanged(characteristic: string, value: Uint8Array): void;
  /** A service or a characteristic is there no more, by its id. */
  removed(id: string): void;
}

/** What a characteristic may be asked (`BluetoothCharacteristicProperties`). */
export type HtmlBluetoothProperty =
  | "broadcast"
  | "read"
  | "writeWithoutResponse"
  | "write"
  | "notify"
  | "indicate"
  | "authenticatedSignedWrites"
  | "reliableWrite"
  | "writableAuxiliaries";

/** A service, a characteristic or a descriptor of a connected device. */
export interface HtmlBluetoothAttribute {
  /** What says it from every other of the connection, one that had its place
   *  before included. */
  id: string;
  uuid: string;
}

export interface HtmlBluetoothCharacteristic extends HtmlBluetoothAttribute {
  properties: readonly HtmlBluetoothProperty[];
}

/**
 * A connection to a device's GATT server, the caller's alone. Whether a call
 * may be made at all (the blocklist, what a characteristic's properties say)
 * has been checked by the time it is. One that fails rejects with an `Error`,
 * whose `name` is what the page is told where it is a `DOMException`'s
 * (`NetworkError` where it is not).
 */
export interface HtmlBluetoothConnection {
  /** Its primary services. */
  services(): Promise<readonly HtmlBluetoothAttribute[]>;
  characteristics(
    service: string,
  ): Promise<readonly HtmlBluetoothCharacteristic[]>;
  descriptors(
    characteristic: string,
  ): Promise<readonly HtmlBluetoothAttribute[]>;
  /** The value of a characteristic or a descriptor. */
  read(id: string): Promise<Uint8Array>;
  /** Write one, and wait for the device to say so where `response`. */
  write(id: string, value: Uint8Array, response: boolean): Promise<void>;
  /** Ask for a characteristic's notifications, or ask for them no more. */
  notify(characteristic: string, on: boolean): Promise<void>;
  /** Let go of it. Nothing is told after this. */
  disconnect(): void;
}

/** A device near the adapter. */
export interface HtmlBluetoothDevice extends HtmlBluetoothAdvertisement {
  /** What says this device from every other, for as long as the host runs. A
   *  page is never told it: it is given an id of its own. */
  id: string;
  /** Rejects where there is no connection to be had. */
  connect(
    events: HtmlBluetoothConnectionEvents,
  ): Promise<HtmlBluetoothConnection>;
}

/** What a chooser is asked. */
export interface HtmlBluetoothRequest {
  /** The origin of the top-level page, which the choice is kept for. */
  origin: string;
  /** Whether a device may be chosen: the page's filters, its exclusions
   *  taken out. A chooser shows those this is true of, as it finds them. */
  matches(device: HtmlBluetoothAdvertisement): boolean;
  /** Aborted where the page goes while the chooser is up. */
  signal: {
    readonly aborted: boolean;
    addEventListener(type: "abort", listener: () => void): void;
  };
}

export interface HtmlBluetooth {
  /** Whether there is an adapter that speaks Bluetooth LE, on or off. */
  available(): Promise<boolean>;
  /** Be told that an adapter came or went. Answers how to stop. */
  watch?(changed: () => void): () => void;
  /** Look for devices and let the user choose one: the one chosen, or null.
   *  Absent, a page's `requestDevice()` finds none. */
  choose?(request: HtmlBluetoothRequest): Promise<HtmlBluetoothDevice | null>;
}
