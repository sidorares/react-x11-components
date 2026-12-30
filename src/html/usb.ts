// What `navigator.usb` (WICG WebUSB) asks a host for: the USB devices attached,
// a chooser for the user, and a way to talk to a device one is given
// (`scripts.devices.usb`, `HtmlDevices`).
//
// Nothing is a default: with no `usb` a page finds no device, as in a browser
// with none attached, and with no `choose` it is given none, since a device a
// page reaches is one the user picked. `nodeUsb()` (`node-usb.ts`) is this over
// the `usb` package.
//
// What the specification asks of a browser is `<Html>`'s and not the host's,
// and the same whatever the seam is (`scripts/usb.ts`): which origin may see
// which device, the filters, the state checks, the protected interface classes
// and the blocklist of security keys.

/** An endpoint of an alternate interface. */
export interface HtmlUsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize: number;
}

export interface HtmlUsbAlternate {
  alternateSetting: number;
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  interfaceName?: string | null;
  endpoints: readonly HtmlUsbEndpoint[];
}

export interface HtmlUsbInterface {
  interfaceNumber: number;
  alternates: readonly HtmlUsbAlternate[];
}

export interface HtmlUsbConfiguration {
  configurationValue: number;
  configurationName?: string | null;
  interfaces: readonly HtmlUsbInterface[];
}

/** What a device says of itself, which a chooser shows and a filter matches. */
export interface HtmlUsbDeviceDescriptor {
  usbVersionMajor: number;
  usbVersionMinor: number;
  usbVersionSubminor: number;
  deviceClass: number;
  deviceSubclass: number;
  deviceProtocol: number;
  vendorId: number;
  productId: number;
  deviceVersionMajor: number;
  deviceVersionMinor: number;
  deviceVersionSubminor: number;
  manufacturerName?: string | null;
  productName?: string | null;
  serialNumber?: string | null;
  configurations: readonly HtmlUsbConfiguration[];
  /** The configuration it is in, or null where it is in none. */
  configurationValue?: number | null;
}

/** A device attached now. */
export interface HtmlUsbDevice extends HtmlUsbDeviceDescriptor {
  /** What says this device from every other while it stays attached: another
   *  one attached later, the same hardware included, has another. */
  id: string;
  /** A way to talk to it, which is the caller's alone. */
  open(): Promise<HtmlUsbConnection>;
}

export type HtmlUsbTransferStatus = 'ok' | 'stall' | 'babble';

export interface HtmlUsbInResult {
  status: HtmlUsbTransferStatus;
  /** What was read: absent for a stall. */
  data?: Uint8Array | null;
}

export interface HtmlUsbOutResult {
  status: HtmlUsbTransferStatus;
  bytesWritten: number;
}

export interface HtmlUsbIsochronousInResult {
  data: Uint8Array;
  /** Each packet's part of `data`, in order, as long as was asked for. */
  packets: readonly { status: HtmlUsbTransferStatus; length: number }[];
}

export interface HtmlUsbIsochronousOutResult {
  packets: readonly { status: HtmlUsbTransferStatus; bytesWritten: number }[];
}

export interface HtmlUsbSetup {
  requestType: 'standard' | 'class' | 'vendor';
  recipient: 'device' | 'interface' | 'endpoint' | 'other';
  request: number;
  value: number;
  index: number;
}

/**
 * A device opened. A method that fails rejects with an `Error`, whose `name`
 * is what the page is told where it is a `DOMException`'s (`NetworkError`
 * where it is not). Whether the call may be made at all (the interface is
 * claimed, the endpoint is there) has been checked by the time it is.
 */
export interface HtmlUsbConnection {
  /** The configuration the device is in now, or null. */
  configurationValue(): number | null;
  /** Closing rejects what is still waiting. */
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  selectAlternateInterface(
    interfaceNumber: number,
    alternateSetting: number,
  ): Promise<void>;
  controlTransferIn(
    setup: HtmlUsbSetup,
    length: number,
  ): Promise<HtmlUsbInResult>;
  controlTransferOut(
    setup: HtmlUsbSetup,
    data: Uint8Array,
  ): Promise<HtmlUsbOutResult>;
  clearHalt(direction: 'in' | 'out', endpointNumber: number): Promise<void>;
  transferIn(endpointNumber: number, length: number): Promise<HtmlUsbInResult>;
  transferOut(
    endpointNumber: number,
    data: Uint8Array,
  ): Promise<HtmlUsbOutResult>;
  /** Absent, a page's isochronous transfer is a `NotSupportedError`. */
  isochronousTransferIn?(
    endpointNumber: number,
    packetLengths: number[],
  ): Promise<HtmlUsbIsochronousInResult>;
  isochronousTransferOut?(
    endpointNumber: number,
    data: Uint8Array,
    packetLengths: number[],
  ): Promise<HtmlUsbIsochronousOutResult>;
  reset(): Promise<void>;
}

/** A filter of a page's (`USBDeviceFilter`). */
export interface HtmlUsbFilter {
  vendorId?: number;
  productId?: number;
  classCode?: number;
  subclassCode?: number;
  protocolCode?: number;
  serialNumber?: string;
}

/** What a chooser is asked. */
export interface HtmlUsbRequest {
  /** The origin of the top-level page, which the choice is kept for. */
  origin: string;
  filters: readonly HtmlUsbFilter[];
  exclusionFilters: readonly HtmlUsbFilter[];
  /** Aborted where the page goes while the chooser is up. */
  signal: {
    readonly aborted: boolean;
    addEventListener(type: 'abort', listener: () => void): void;
  };
}

export interface HtmlUsb {
  /** The devices attached now. */
  devices(): Promise<readonly HtmlUsbDevice[]>;
  /** Be told that a device came or went. Answers how to stop. Absent, a page
   *  is told of neither. */
  watch?(changed: () => void): () => void;
  /**
   * Let the user choose one of `devices`, those the page's filters match, which
   * may be none: the one chosen, or null. Absent, a page's `requestDevice()`
   * finds none.
   */
  choose?(
    devices: readonly HtmlUsbDevice[],
    request: HtmlUsbRequest,
  ): Promise<HtmlUsbDevice | null>;
  /** A device an origin may use with no chooser, as a managed browser's policy
   *  allows one. The blocklist and the protected classes hold all the same. */
  allowed?(device: HtmlUsbDeviceDescriptor, origin: string): boolean;
}
