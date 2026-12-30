// `devices.usb` over the `usb` package (node-usb's 3.x, a Rust addon over
// nusb): WebUSB's devices on a machine that runs Node.
//
// It is an optional peer, as `quico` is: a native addon an app that shows no
// USB page never wants. It is reached by a dynamic `import()` whose specifier
// the compiler cannot see, and its types are written out here, structurally,
// so an app without it type-checks. Not installed, there is no device.
//
// Only the package's listing, its hot-plug events and a device's own calls are
// used. Which origin may see which device, and the user's choice, are
// `<Html>`'s and the host's: the package's `requestDevice()` picks the first
// device that matches where it is given no chooser, and it is never called.
//
// Where the package differs from a browser, mapped here (and listed in
// `docs/upstream-waits.md`):
//
// - a stalled transfer is an error it throws rather than a status of `stall`;
// - isochronous transfers are not implemented, so a connection has neither;
// - a control transfer has a timeout, where a browser's has none.
import type {
  HtmlUsb,
  HtmlUsbConfiguration,
  HtmlUsbConnection,
  HtmlUsbDevice,
  HtmlUsbDeviceDescriptor,
  HtmlUsbInResult,
  HtmlUsbOutResult,
  HtmlUsbSetup,
} from './usb.js';

// --- the package's shape, the slice read here ------------------------------

interface LibResult {
  status: string;
  data?: { buffer: ArrayBuffer; byteOffset: number; byteLength: number };
  bytesWritten?: number;
}

export interface LibDevice {
  readonly handle: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly deviceClass: number;
  readonly deviceSubclass: number;
  readonly deviceProtocol: number;
  readonly usbVersionMajor: number;
  readonly usbVersionMinor: number;
  readonly usbVersionSubminor: number;
  readonly deviceVersionMajor: number;
  readonly deviceVersionMinor: number;
  readonly deviceVersionSubminor: number;
  readonly manufacturerName?: string | null;
  readonly productName?: string | null;
  readonly serialNumber?: string | null;
  readonly configuration?: { configurationValue: number } | null;
  readonly configurations?: readonly HtmlUsbConfiguration[];
  open(): Promise<void>;
  close(): Promise<void>;
  reset(): Promise<void>;
  selectConfiguration(value: number): Promise<void>;
  claimInterface(number: number): Promise<void>;
  releaseInterface(number: number): Promise<void>;
  selectAlternateInterface(number: number, alternate: number): Promise<void>;
  detachKernelDriver?(number: number): Promise<void>;
  attachKernelDriver?(number: number): Promise<void>;
  controlTransferIn(
    setup: HtmlUsbSetup,
    length: number,
    timeout?: number,
  ): Promise<LibResult>;
  controlTransferOut(
    setup: HtmlUsbSetup,
    data: Uint8Array,
    timeout?: number,
  ): Promise<LibResult>;
  clearHalt(direction: string, endpoint: number): Promise<void>;
  transferIn(endpoint: number, length: number): Promise<LibResult>;
  transferOut(endpoint: number, data: Uint8Array): Promise<LibResult>;
}

interface LibUsb {
  getDevices(): Promise<LibDevice[]>;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface NodeUsbModule {
  WebUSB: new (options: { allowAllDevices: boolean }) => LibUsb;
}

/** The optional peer's name. */
export const NODE_USB_MODULE = 'usb';

/** How long a control transfer is waited for, in milliseconds: a browser
 *  waits for good, and a transfer nothing answers holds a thread until then
 *  and a close does not cancel it. */
const CONTROL_TIMEOUT = 30000;

export type NodeUsbOptions = Pick<HtmlUsb, 'choose' | 'allowed'>;

let loading: Promise<NodeUsbModule | null> | null = null;

/** A module by a name no bundler reads: it is an argument, where a constant
 *  would be folded into the `import()` and the native addon bundled with the
 *  application (`src/html/quico.ts`). */
const imported = (specifier: string): Promise<NodeUsbModule> =>
  import(/* @vite-ignore */ specifier) as Promise<NodeUsbModule>;

/** The package, where it is installed, or null. */
function loadNodeUsb(): Promise<NodeUsbModule | null> {
  loading ??= imported(NODE_USB_MODULE)
    .then((m) => (typeof m?.WebUSB === 'function' ? m : null))
    .catch(() => null);
  return loading;
}

/**
 * `devices.usb` over the `usb` package:
 *
 * ```js
 * <Html scripts={{ devices: { usb: nodeUsb({ choose }) } }} />
 * ```
 *
 * With no `choose` a page's `requestDevice()` finds nothing. Hand every
 * `<Html>` of an application the same one, as tabs of a browser share what the
 * user chose.
 */
export function nodeUsb(options: NodeUsbOptions = {}): HtmlUsb {
  return nodeUsbOver(loadNodeUsb, options);
}

/** `nodeUsb()` over a module of the caller's, which a test stands in. */
export function nodeUsbOver(
  load: () => Promise<NodeUsbModule | null>,
  options: NodeUsbOptions = {},
): HtmlUsb {
  let library: Promise<LibUsb | null> | null = null;
  const lib = (): Promise<LibUsb | null> =>
    (library ??= load().then((m) =>
      m ? new m.WebUSB({ allowAllDevices: true }) : null,
    ));

  /** What a device says of itself, read once while it stays attached:
   *  reading it opens the device for a moment. */
  const described = new Map<string, HtmlUsbDeviceDescriptor>();

  const listed = async (): Promise<LibDevice[]> => {
    const usb = await lib();
    if (!usb) return [];
    return usb.getDevices();
  };

  const deviceOf = (found: LibDevice): HtmlUsbDevice => {
    const id = found.handle;
    let descriptor = described.get(id);
    if (!descriptor) {
      descriptor = describe(found);
      described.set(id, descriptor);
    }
    return {
      ...descriptor,
      id,
      async open() {
        // an instance of its own, so that what it opens and claims is its
        // caller's alone
        const device = (await listed()).find((d) => d.handle === id);
        if (!device) throw named('NotFoundError', 'The device was removed.');
        await attempt(() => device.open());
        return connectionOf(device);
      },
    };
  };

  const listeners = new Set<() => void>();
  let watching: (() => void) | null = null;
  const startWatching = (): void => {
    let live = true;
    let stop = (): void => {};
    watching = () => {
      live = false;
      stop();
    };
    void lib().then((usb) => {
      if (!usb || !live) return;
      const changed = (): void => {
        for (const listener of [...listeners]) listener();
      };
      usb.addEventListener('connect', changed);
      usb.addEventListener('disconnect', changed);
      stop = () => {
        usb.removeEventListener('connect', changed);
        usb.removeEventListener('disconnect', changed);
      };
    });
  };

  return {
    ...options,
    async devices() {
      const found = await listed();
      const ids = new Set(found.map((d) => d.handle));
      for (const id of described.keys()) {
        if (!ids.has(id)) described.delete(id);
      }
      return found.map(deviceOf);
    },
    watch(changed) {
      listeners.add(changed);
      if (!watching) startWatching();
      return () => {
        if (!listeners.delete(changed) || listeners.size) return;
        // the watcher holds the process open while it runs
        watching?.();
        watching = null;
      };
    },
  };
}

/** What a device says of itself. A string or a descriptor that cannot be read,
 *  as one of a device the system keeps to itself cannot, is left out. */
function describe(device: LibDevice): HtmlUsbDeviceDescriptor {
  const read = <T>(get: () => T, otherwise: T): T => {
    try {
      return get();
    } catch {
      return otherwise;
    }
  };
  return {
    usbVersionMajor: device.usbVersionMajor,
    usbVersionMinor: device.usbVersionMinor,
    usbVersionSubminor: device.usbVersionSubminor,
    deviceClass: device.deviceClass,
    deviceSubclass: device.deviceSubclass,
    deviceProtocol: device.deviceProtocol,
    vendorId: device.vendorId,
    productId: device.productId,
    deviceVersionMajor: device.deviceVersionMajor,
    deviceVersionMinor: device.deviceVersionMinor,
    deviceVersionSubminor: device.deviceVersionSubminor,
    manufacturerName: read(() => device.manufacturerName ?? null, null),
    productName: read(() => device.productName ?? null, null),
    serialNumber: read(() => device.serialNumber ?? null, null),
    configurations: read(() => device.configurations ?? [], []),
    configurationValue: read(
      () => device.configuration?.configurationValue ?? null,
      null,
    ),
  };
}

function connectionOf(device: LibDevice): HtmlUsbConnection {
  /** The interfaces a kernel driver was detached from, to give back. */
  const detached = new Set<number>();

  const transferred = async (
    run: () => Promise<LibResult>,
  ): Promise<LibResult | null> => {
    try {
      return await run();
    } catch (error) {
      if (/stall/i.test(messageOf(error))) return null;
      throw mapped(error);
    }
  };
  const received = async (
    run: () => Promise<LibResult>,
  ): Promise<HtmlUsbInResult> => {
    const result = await transferred(run);
    if (!result) return { status: 'stall' };
    const view = result.data;
    return {
      status: result.status === 'babble' ? 'babble' : 'ok',
      data: view
        ? new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
        : new Uint8Array(0),
    };
  };
  const sent = async (
    run: () => Promise<LibResult>,
  ): Promise<HtmlUsbOutResult> => {
    const result = await transferred(run);
    return result
      ? { status: 'ok', bytesWritten: result.bytesWritten ?? 0 }
      : { status: 'stall', bytesWritten: 0 };
  };

  return {
    configurationValue() {
      try {
        return device.configuration?.configurationValue ?? null;
      } catch {
        return null;
      }
    },
    close: () => attempt(() => device.close()),
    selectConfiguration: (value) =>
      attempt(() => device.selectConfiguration(value)),
    async claimInterface(number) {
      try {
        await device.claimInterface(number);
      } catch (error) {
        // on Linux a kernel driver may hold it, which a browser detaches
        try {
          await device.detachKernelDriver?.(number);
        } catch {
          throw mapped(error);
        }
        detached.add(number);
        await attempt(() => device.claimInterface(number));
      }
    },
    async releaseInterface(number) {
      await attempt(() => device.releaseInterface(number));
      if (!detached.delete(number)) return;
      // best done: the interface is free either way
      await device.attachKernelDriver?.(number).catch(() => {});
    },
    selectAlternateInterface: (number, alternate) =>
      attempt(() => device.selectAlternateInterface(number, alternate)),
    controlTransferIn: (setup, length) =>
      received(() => device.controlTransferIn(setup, length, CONTROL_TIMEOUT)),
    controlTransferOut: (setup, data) =>
      sent(() => device.controlTransferOut(setup, data, CONTROL_TIMEOUT)),
    clearHalt: (direction, endpoint) =>
      attempt(() => device.clearHalt(direction, endpoint)),
    transferIn: (endpoint, length) =>
      received(() => device.transferIn(endpoint, length)),
    transferOut: (endpoint, data) =>
      sent(() => device.transferOut(endpoint, data)),
    reset: () => attempt(() => device.reset()),
  };
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function named(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** The package's errors are plain ones: what one says is what it is. */
function mapped(error: unknown): Error {
  const message = messageOf(error);
  return named(
    /cancel/i.test(message) ? 'AbortError' : 'NetworkError',
    message,
  );
}

async function attempt(run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    throw mapped(error);
  }
}
