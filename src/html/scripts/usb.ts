// The host's half of `usb-apis.ts`: what a page asks of `navigator.usb`, over
// the host's seam (`HtmlUsb`, `../usb.ts`).
//
// Everything a browser decides is decided here, whatever the seam is, since a
// page can talk its realm round: which origin may see which device, what a
// filter matches, the state a call needs, the protected interface classes and
// the blocklist of security keys. The realm only converts the arguments and
// shows what this says a device's state is.
//
// What crosses is strings — the arguments as JSON, the answers as messages —
// so a worker's thread carries it to the page's process as it is
// (`workers.ts`), where the grants and the devices are.

import type {
  HtmlUsb,
  HtmlUsbAlternate,
  HtmlUsbConfiguration,
  HtmlUsbConnection,
  HtmlUsbDevice,
  HtmlUsbDeviceDescriptor,
  HtmlUsbEndpoint,
  HtmlUsbFilter,
  HtmlUsbInResult,
  HtmlUsbInterface,
  HtmlUsbSetup,
} from '../usb.js';
import type { HtmlAbortSignal } from '../devices.js';

declare const AbortController: new () => {
  signal: HtmlAbortSignal;
  abort(): void;
};

/** What a device is to the page, for the realm to show. */
export interface UsbState {
  d: string;
  opened: boolean;
  configuration: number | null;
  claimed: number[];
  alternates: [number, number][];
  gone: boolean;
}

export type UsbMessage =
  | {
      id: number;
      value?: unknown;
      error?: string;
      message?: string;
      state?: UsbState;
    }
  | {
      event: 'connect' | 'disconnect';
      device: object;
      state: UsbState;
    };

/** A page's USB, as its host asks it: the page process's own, or a worker
 *  thread's stand-in for it. */
export interface UsbPort {
  op(what: string, id: number, given: string): void;
  dispose(): void;
  /** Whether a device is open, which keeps its document out of the
   *  back-forward cache. */
  readonly open: boolean;
}

export type UsbConnect = (
  origin: string,
  tell: (message: UsbMessage) => void,
) => UsbPort;

/** What a worker's thread asks of the page process, `p` the number of its
 *  port there. */
export type UsbAsk =
  | { kind: 'usb'; p: number; what: string; id: number; given: string }
  | { kind: 'usb'; p: number; what: null };

/** What the page process tells a worker's thread. */
export type UsbTell = { kind: 'usb'; p: number; message: UsbMessage };

/** The most one transfer moves (Chromium's). */
const MOST = 32 * 1024 * 1024;

/** The interface classes a page may not claim (WebUSB, "protected interface
 *  classes"): audio, HID, mass storage, smart card, video, audio/video and
 *  wireless controller. */
const PROTECTED = new Set([0x01, 0x03, 0x08, 0x0b, 0x0e, 0x10, 0xe0]);

/** Security keys a page may not see (WICG/webusb `blocklist.txt`): a page
 *  that could talk to one would go round what WebAuthn keeps it to. */
const BLOCKED = new Set(
  (
    '096e:0850 096e:0852 096e:0853 096e:0854 096e:0856 096e:0858 096e:085a ' +
    '096e:085b 096e:0880 09c3:0023 1050:0010 1050:0018 1050:0030 1050:0110 ' +
    '1050:0111 1050:0112 1050:0113 1050:0114 1050:0115 1050:0116 1050:0120 ' +
    '1050:0200 1050:0211 1050:0401 1050:0402 1050:0403 1050:0404 1050:0405 ' +
    '1050:0406 1050:0407 1050:0410 10c4:8acf 18d1:5026 1a44:00bb 1d50:60fc ' +
    '1e0d:f1ae 1e0d:f1d0 1ea8:f025 20a0:4287 24dc:0101 2581:f1d0 2abe:1002 ' +
    '2ccf:0880'
  ).split(' '),
);

const hex4 = (n: number): string => n.toString(16).padStart(4, '0');

/** Whether a page may see a device at all: no hub and no security key. */
export function usableUsbDevice(device: HtmlUsbDeviceDescriptor): boolean {
  return (
    device.deviceClass !== 0x09 &&
    !BLOCKED.has(`${hex4(device.vendorId)}:${hex4(device.productId)}`)
  );
}

/** Whether a device matches a filter (WebUSB, "a device matches a device
 *  filter"): a class it gives may be the device's or an interface's. */
export function usbFilterMatches(
  device: HtmlUsbDeviceDescriptor,
  filter: HtmlUsbFilter,
): boolean {
  if (filter.vendorId !== undefined && device.vendorId !== filter.vendorId) {
    return false;
  }
  if (filter.productId !== undefined && device.productId !== filter.productId) {
    return false;
  }
  if (
    filter.serialNumber !== undefined &&
    device.serialNumber !== filter.serialNumber
  ) {
    return false;
  }
  if (filter.classCode === undefined) return true;
  const matches = (c: number, s: number, p: number): boolean =>
    c === filter.classCode &&
    (filter.subclassCode === undefined || s === filter.subclassCode) &&
    (filter.protocolCode === undefined || p === filter.protocolCode);
  return (
    matches(device.deviceClass, device.deviceSubclass, device.deviceProtocol) ||
    device.configurations.some((c) =>
      c.interfaces.some((i) =>
        i.alternates.some((a) =>
          matches(a.interfaceClass, a.interfaceSubclass, a.interfaceProtocol),
        ),
      ),
    )
  );
}

/** What a user chose a device for an origin: told apart from another of its
 *  kind by its serial number, and where it has none by being still
 *  attached. */
interface Grant {
  id: string;
  vendorId: number;
  productId: number;
  serialNumber: string | null;
}

/** The grants of each seam, by origin: every `<Html>` handed one seam shares
 *  what its user chose, as tabs of a browser do. In memory alone. */
const GRANTS = new WeakMap<HtmlUsb, Map<string, Grant[]>>();

const grantsOf = (usb: HtmlUsb, origin: string): Grant[] => {
  let byOrigin = GRANTS.get(usb);
  if (!byOrigin) GRANTS.set(usb, (byOrigin = new Map()));
  let grants = byOrigin.get(origin);
  if (!grants) byOrigin.set(origin, (grants = []));
  return grants;
};

const grantMatches = (g: Grant, d: HtmlUsbDevice): boolean =>
  g.vendorId === d.vendorId &&
  g.productId === d.productId &&
  (g.serialNumber ? g.serialNumber === d.serialNumber : g.id === d.id);

/** An error a page is told by its name. */
class UsbError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

const NAMES = new Set([
  'AbortError',
  'DataError',
  'IndexSizeError',
  'InvalidAccessError',
  'InvalidStateError',
  'NetworkError',
  'NotAllowedError',
  'NotFoundError',
  'NotSupportedError',
  'SecurityError',
]);

const gone = (): UsbError =>
  new UsbError('NotFoundError', 'The device was disconnected.');
const busy = (): UsbError =>
  new UsbError(
    'InvalidStateError',
    'An operation that changes the device state is in progress.',
  );
const notOpen = (): UsbError =>
  new UsbError('InvalidStateError', 'The device must be opened first.');
const unconfigured = (): UsbError =>
  new UsbError(
    'InvalidStateError',
    'The device must have a configuration selected first.',
  );
const noInterface = (): UsbError =>
  new UsbError(
    'NotFoundError',
    'The interface number provided is not supported by the device in its current configuration.',
  );
const noEndpoint = (): UsbError =>
  new UsbError(
    'NotFoundError',
    'The specified endpoint is not part of a claimed and selected alternate interface.',
  );

/** What a page knows of one device. */
interface Held {
  device: HtmlUsbDevice;
  gone: boolean;
  /** Fails an open under way, as the device goes. */
  left: (() => void) | null;
  connection: HtmlUsbConnection | null;
  configuration: number | null;
  claimed: Set<number>;
  alternates: Map<number, number>;
  /** A change of the device's state is under way. */
  busy: boolean;
  /** Changes of interfaces' under way. */
  changing: Set<number>;
}

export class PageUsb implements UsbPort {
  private readonly _held = new Map<string, Held>();
  private _known: Map<string, HtmlUsbDevice> | null = null;
  /** Listing after listing, so that no change is told twice. */
  private _listing: Promise<unknown> = Promise.resolve();
  private _stopWatching: (() => void) | null = null;
  private readonly _choosing = new Set<{ abort(): void }>();
  private _disposed = false;

  constructor(
    private readonly _usb: () => HtmlUsb | undefined,
    private readonly _origin: string,
    private readonly _tell: (message: UsbMessage) => void,
    private readonly _base64: (bytes: Uint8Array) => string,
    private readonly _bytes: (text: string) => Uint8Array,
  ) {}

  get open(): boolean {
    for (const held of this._held.values()) {
      if (held.connection) return true;
    }
    return false;
  }

  dispose(): void {
    this._disposed = true;
    this._stopWatching?.();
    this._stopWatching = null;
    for (const c of this._choosing) c.abort();
    this._choosing.clear();
    for (const held of this._held.values()) this._drop(held);
    this._held.clear();
  }

  op(what: string, id: number, given: string): void {
    if (this._disposed) return;
    const args = JSON.parse(given || '{}') as Record<string, unknown>;
    if (what === 'watch') {
      this._watch();
      return;
    }
    const d = args.d === undefined ? undefined : String(args.d);
    // the state a call starts from is checked, and marked, before any await
    const answering = this._answer(what, d, args);
    void answering.then(
      (value) => this._send({ id, value, ...this._stateFor(d) }),
      (error: unknown) => {
        const name = error instanceof Error ? error.name : '';
        this._send({
          id,
          error: NAMES.has(name) ? name : 'NetworkError',
          message: error instanceof Error ? error.message : String(error),
          ...this._stateFor(d),
        });
      },
    );
  }

  private _send(message: UsbMessage): void {
    if (!this._disposed) this._tell(message);
  }

  private _stateFor(d: string | undefined): { state?: UsbState } {
    const held = d === undefined ? undefined : this._held.get(d);
    return held ? { state: this._state(held) } : {};
  }

  private _state(held: Held): UsbState {
    return {
      d: held.device.id,
      opened: !!held.connection,
      configuration: held.configuration,
      claimed: [...held.claimed],
      alternates: [...held.alternates],
      gone: held.gone,
    };
  }

  private _seam(): HtmlUsb {
    const usb = this._usb();
    if (!usb) throw gone();
    return usb;
  }

  private _granted(device: HtmlUsbDevice): boolean {
    const usb = this._usb();
    if (!usb) return false;
    return grantsOf(usb, this._origin).some((g) => grantMatches(g, device));
  }

  private _visible(device: HtmlUsbDevice): boolean {
    const usb = this._usb();
    return (
      !!usb &&
      usableUsbDevice(device) &&
      (usb.allowed?.(device, this._origin) === true || this._granted(device))
    );
  }

  private _hold(device: HtmlUsbDevice): Held {
    let held = this._held.get(device.id);
    if (!held) {
      held = {
        device,
        gone: false,
        left: null,
        connection: null,
        configuration: device.configurationValue ?? null,
        claimed: new Set(),
        alternates: new Map(),
        busy: false,
        changing: new Set(),
      };
      this._held.set(device.id, held);
    } else {
      held.device = device;
      held.gone = false;
    }
    return held;
  }

  private _descriptor(held: Held): object {
    const d = held.device;
    const string = (s: string | null | undefined): string | null =>
      typeof s === 'string' ? s : null;
    return {
      d: d.id,
      usbVersionMajor: d.usbVersionMajor,
      usbVersionMinor: d.usbVersionMinor,
      usbVersionSubminor: d.usbVersionSubminor,
      deviceClass: d.deviceClass,
      deviceSubclass: d.deviceSubclass,
      deviceProtocol: d.deviceProtocol,
      vendorId: d.vendorId,
      productId: d.productId,
      deviceVersionMajor: d.deviceVersionMajor,
      deviceVersionMinor: d.deviceVersionMinor,
      deviceVersionSubminor: d.deviceVersionSubminor,
      manufacturerName: string(d.manufacturerName),
      productName: string(d.productName),
      serialNumber: string(d.serialNumber),
      configurations: d.configurations.map((c) => ({
        configurationValue: c.configurationValue,
        configurationName: string(c.configurationName),
        interfaces: c.interfaces.map((i) => ({
          interfaceNumber: i.interfaceNumber,
          alternates: i.alternates.map((a) => ({
            alternateSetting: a.alternateSetting,
            interfaceClass: a.interfaceClass,
            interfaceSubclass: a.interfaceSubclass,
            interfaceProtocol: a.interfaceProtocol,
            interfaceName: string(a.interfaceName),
            endpoints: a.endpoints.map((e) => ({
              endpointNumber: e.endpointNumber,
              direction: e.direction,
              type: e.type,
              packetSize: e.packetSize,
            })),
          })),
        })),
      })),
      state: this._state(held),
    };
  }

  /** The devices attached now, those no page may see left out, with what came
   *  and went since the last listing told. One listing at a time. */
  private _list(): Promise<HtmlUsbDevice[]> {
    const next = this._listing.then(async () => {
      const usb = this._usb();
      const all = usb ? await usb.devices() : [];
      const list = all.filter(usableUsbDevice);
      this._changed(list);
      return list;
    });
    this._listing = next.catch(() => {});
    return next;
  }

  private _changed(list: HtmlUsbDevice[]): void {
    const before = this._known;
    this._known = new Map(list.map((d) => [d.id, d]));
    if (!before || this._disposed) return;
    for (const [id, device] of before) {
      if (this._known.has(id)) continue;
      const seen = this._visible(device);
      const held = this._held.get(id) ?? (seen ? this._hold(device) : null);
      if (!held) continue;
      held.gone = true;
      held.left?.();
      this._drop(held);
      if (seen && this._stopWatching) {
        this._send({
          event: 'disconnect',
          device: this._descriptor(held),
          state: this._state(held),
        });
      }
      this._forgetUnnamed(device);
    }
    for (const [id, device] of this._known) {
      if (before.has(id) || !this._stopWatching || !this._visible(device)) {
        continue;
      }
      const held = this._hold(device);
      this._send({
        event: 'connect',
        device: this._descriptor(held),
        state: this._state(held),
      });
    }
  }

  /** A grant for a device with no serial number goes with the device. */
  private _forgetUnnamed(device: HtmlUsbDevice): void {
    const usb = this._usb();
    if (!usb || device.serialNumber) return;
    const grants = grantsOf(usb, this._origin);
    for (let i = grants.length - 1; i >= 0; i--) {
      if (grants[i].id === device.id) grants.splice(i, 1);
    }
  }

  private _watch(): void {
    if (this._stopWatching) return;
    const stop = this._usb()?.watch?.(() => {
      void this._list().catch(() => {});
    });
    if (!stop) return;
    this._stopWatching = stop;
    void this._list().catch(() => {});
  }

  private _drop(held: Held): void {
    const connection = held.connection;
    held.connection = null;
    held.claimed.clear();
    held.alternates.clear();
    void connection?.close().catch(() => {});
  }

  private async _answer(
    what: string,
    d: string | undefined,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (what === 'devices') {
      const list = await this._list();
      return list
        .filter((device) => this._visible(device))
        .map((device) => this._descriptor(this._hold(device)));
    }
    if (what === 'request') return this._request(args);
    const held = this._held.get(d ?? '');
    if (!held || held.gone) throw gone();
    return this._device(what, held, args);
  }

  private async _request(args: Record<string, unknown>): Promise<object> {
    const none = (): UsbError =>
      new UsbError(
        'NotFoundError',
        "Failed to execute 'requestDevice' on 'USB': No device selected.",
      );
    const usb = this._usb();
    if (!usb?.choose) throw none();
    const filters = (args.filters ?? []) as HtmlUsbFilter[];
    const excluded = (args.exclusionFilters ?? []) as HtmlUsbFilter[];
    const candidates = (await this._list()).filter(
      (device) =>
        (!filters.length || filters.some((f) => usbFilterMatches(device, f))) &&
        !excluded.some((f) => usbFilterMatches(device, f)),
    );
    const controller = new AbortController();
    this._choosing.add(controller);
    let chosen: HtmlUsbDevice | null;
    try {
      chosen = await usb.choose(candidates, {
        origin: this._origin,
        filters,
        exclusionFilters: excluded,
        signal: controller.signal,
      });
    } finally {
      this._choosing.delete(controller);
    }
    // what the chooser answers has to be one it may give
    const device =
      chosen && (await this._list()).find((each) => each.id === chosen.id);
    if (!device || this._disposed) throw none();
    if (!this._granted(device)) {
      grantsOf(usb, this._origin).push({
        id: device.id,
        vendorId: device.vendorId,
        productId: device.productId,
        serialNumber: device.serialNumber ?? null,
      });
    }
    return this._descriptor(this._hold(device));
  }

  /** A call of a device's, once it is known to be attached. */
  private async _device(
    what: string,
    held: Held,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (!this._visible(held.device) && what !== 'forget') throw gone();
    const n = Number(args.n);
    try {
      switch (what) {
        case 'open':
          return await this._deviceChange(held, async () => {
            if (held.connection) return null;
            const opening = held.device.open();
            const left = new Promise<never>((_, reject) => {
              held.left = () => reject(gone());
            });
            let connection: HtmlUsbConnection;
            try {
              connection = await Promise.race([opening, left]);
              if (this._disposed || held.gone) throw gone();
            } catch (error) {
              // one that opens once its device has gone is nobody's
              void opening.then((late) => late.close()).catch(() => {});
              throw error;
            } finally {
              held.left = null;
            }
            held.connection = connection;
            held.configuration = connection.configurationValue();
            return null;
          });
        case 'close':
          return await this._deviceChange(held, async () => {
            const connection = held.connection;
            if (!connection) return null;
            await connection.close();
            held.connection = null;
            held.claimed.clear();
            held.alternates.clear();
            return null;
          });
        case 'forget':
          return await this._deviceChange(held, async () => {
            const usb = this._seam();
            const grants = grantsOf(usb, this._origin);
            for (let i = grants.length - 1; i >= 0; i--) {
              if (grantMatches(grants[i], held.device)) grants.splice(i, 1);
            }
            this._drop(held);
            held.gone = true;
            return null;
          });
        case 'selectConfiguration':
          return await this._deviceChange(held, async () => {
            const value = Number(args.value);
            const config = held.device.configurations.find(
              (c) => c.configurationValue === value,
            );
            if (!config) {
              throw new UsbError(
                'NotFoundError',
                'The configuration value provided is not supported by the device.',
              );
            }
            const connection = held.connection;
            if (!connection) throw notOpen();
            for (const claimed of held.claimed) {
              await connection.releaseInterface(claimed);
              held.claimed.delete(claimed);
              held.alternates.delete(claimed);
            }
            await connection.selectConfiguration(value);
            held.configuration = value;
            held.alternates.clear();
            return null;
          });
        case 'reset':
          return await this._deviceChange(held, async () => {
            if (!held.connection) throw notOpen();
            await held.connection.reset();
            return null;
          });
        // that there is such an interface comes before whether it is busy
        case 'claim':
          this._present(held, n);
          return await this._interfaceChange(held, n, async () => {
            const { connection, iface } = this._interface(held, n);
            if (iface.alternates.some((a) => PROTECTED.has(a.interfaceClass))) {
              throw new UsbError(
                'SecurityError',
                'The requested interface implements a protected class.',
              );
            }
            if (held.claimed.has(n)) return null;
            await connection.claimInterface(n);
            held.claimed.add(n);
            return null;
          });
        case 'release':
          this._present(held, n);
          return await this._interfaceChange(held, n, async () => {
            const { connection } = this._interface(held, n);
            if (!held.claimed.has(n)) return null;
            await connection.releaseInterface(n);
            held.claimed.delete(n);
            held.alternates.delete(n);
            return null;
          });
        case 'alternate':
          this._present(held, n);
          return await this._interfaceChange(held, n, async () => {
            const { connection, iface } = this._interface(held, n);
            const alternate = Number(args.alternate);
            if (
              !iface.alternates.some((a) => a.alternateSetting === alternate)
            ) {
              throw new UsbError(
                'NotFoundError',
                'The alternate setting provided is not supported by the device.',
              );
            }
            if (!held.claimed.has(n)) {
              throw new UsbError(
                'InvalidStateError',
                'The interface has not been claimed.',
              );
            }
            await connection.selectAlternateInterface(n, alternate);
            held.alternates.set(n, alternate);
            return null;
          });
      }
      return await this._transfer(what, held, args);
    } catch (error) {
      // one that failed because the device went says so
      if (held.gone) throw gone();
      if (error instanceof UsbError) throw error;
      const still = await this._list().catch(() => null);
      if (still && !still.some((d) => d.id === held.device.id)) {
        held.gone = true;
        this._drop(held);
        throw gone();
      }
      throw error;
    }
  }

  private async _deviceChange<T>(
    held: Held,
    run: () => Promise<T>,
  ): Promise<T> {
    if (held.busy || held.changing.size) throw busy();
    held.busy = true;
    try {
      return await run();
    } finally {
      held.busy = false;
    }
  }

  private async _interfaceChange<T>(
    held: Held,
    n: number,
    run: () => Promise<T>,
  ): Promise<T> {
    if (held.busy || held.changing.has(n)) throw busy();
    held.changing.add(n);
    try {
      return await run();
    } finally {
      held.changing.delete(n);
    }
  }

  private _configuration(held: Held): {
    connection: HtmlUsbConnection;
    config: HtmlUsbConfiguration;
  } {
    const connection = held.connection;
    if (!connection) throw notOpen();
    const config = held.device.configurations.find(
      (c) => c.configurationValue === held.configuration,
    );
    if (!config) throw unconfigured();
    return { connection, config };
  }

  /** A change of the whole device's comes first, then what there is. */
  private _present(held: Held, n: number): void {
    if (held.busy) throw busy();
    this._interface(held, n);
  }

  private _interface(
    held: Held,
    n: number,
  ): { connection: HtmlUsbConnection; iface: HtmlUsbInterface } {
    const { connection, config } = this._configuration(held);
    const iface = config.interfaces.find((i) => i.interfaceNumber === n);
    if (!iface) throw noInterface();
    return { connection, iface };
  }

  /** The alternate an interface is at. */
  private _alternate(
    held: Held,
    iface: HtmlUsbInterface,
  ): HtmlUsbAlternate | undefined {
    const at = held.alternates.get(iface.interfaceNumber) ?? 0;
    return (
      iface.alternates.find((a) => a.alternateSetting === at) ??
      iface.alternates[0]
    );
  }

  /** The endpoint of a claimed interface's selected alternate. */
  private _endpoint(
    held: Held,
    direction: 'in' | 'out',
    number: number,
  ): { endpoint: HtmlUsbEndpoint; iface: number } {
    const { config } = this._configuration(held);
    for (const iface of config.interfaces) {
      if (!held.claimed.has(iface.interfaceNumber)) continue;
      const endpoint = this._alternate(held, iface)?.endpoints.find(
        (e) => e.endpointNumber === number && e.direction === direction,
      );
      if (endpoint) return { endpoint, iface: iface.interfaceNumber };
    }
    throw noEndpoint();
  }

  private _endpointFor(
    held: Held,
    direction: 'in' | 'out',
    number: number,
    types: readonly string[],
  ): HtmlUsbEndpoint {
    if (held.busy) throw busy();
    this._configuration(held);
    if (number > 15) {
      throw new UsbError(
        'IndexSizeError',
        'The specified endpoint number is out of range.',
      );
    }
    const { endpoint, iface } = this._endpoint(held, direction, number);
    if (held.changing.has(iface)) throw busy();
    if (!types.includes(endpoint.type)) {
      throw new UsbError(
        'InvalidAccessError',
        `The endpoint is not of a type this transfer can use (${endpoint.type}).`,
      );
    }
    return endpoint;
  }

  /** A control transfer's connection, once its recipient is known to be the
   *  page's to speak to. */
  private _control(held: Held, setup: HtmlUsbSetup): HtmlUsbConnection {
    if (held.busy) throw busy();
    const connection = held.connection;
    if (!connection) throw notOpen();
    const index = setup.index;
    if (setup.recipient === 'interface') {
      const n = index & 0xff;
      if (held.changing.has(n)) throw busy();
      const { iface } = this._interface(held, n);
      if (iface.alternates.some((a) => PROTECTED.has(a.interfaceClass))) {
        throw new UsbError(
          'SecurityError',
          'The requested interface implements a protected class.',
        );
      }
      if (!held.claimed.has(n)) {
        throw new UsbError(
          'InvalidStateError',
          'The interface has not been claimed.',
        );
      }
    } else if (setup.recipient === 'endpoint') {
      const { iface } = this._endpoint(
        held,
        index & 0x80 ? 'in' : 'out',
        index & 0x0f,
      );
      if (held.changing.has(iface)) throw busy();
    }
    return connection;
  }

  private _sized(length: number): void {
    if (length > MOST) {
      throw new UsbError(
        'DataError',
        'The data buffer exceeded its maximum size.',
      );
    }
  }

  private _data(args: Record<string, unknown>): Uint8Array {
    // the realm sends how much there was in place of what is too much
    if (args.length !== undefined) this._sized(Number(args.length));
    return this._bytes(String(args.data ?? ''));
  }

  private _in(result: HtmlUsbInResult): object {
    return {
      status: result.status,
      data: result.data ? this._base64(result.data) : null,
    };
  }

  private async _transfer(
    what: string,
    held: Held,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const number = Number(args.endpoint);
    switch (what) {
      case 'controlIn': {
        const length = Number(args.length);
        const setup = args.setup as HtmlUsbSetup;
        const connection = this._control(held, setup);
        return this._in(await connection.controlTransferIn(setup, length));
      }
      case 'controlOut': {
        const setup = args.setup as HtmlUsbSetup;
        const connection = this._control(held, setup);
        const data = this._data(args);
        this._sized(data.length);
        return connection.controlTransferOut(setup, data);
      }
      case 'clearHalt': {
        if (held.busy) throw busy();
        const direction = args.direction === 'in' ? 'in' : 'out';
        const { connection } = this._configuration(held);
        const { iface } = this._endpoint(held, direction, number);
        if (held.changing.has(iface)) throw busy();
        await connection.clearHalt(direction, number);
        return null;
      }
      case 'transferIn': {
        const length = Number(args.length);
        if (!held.connection) throw notOpen();
        this._sized(length);
        this._endpointFor(held, 'in', number, ['bulk', 'interrupt']);
        return this._in(await held.connection.transferIn(number, length));
      }
      case 'transferOut': {
        if (!held.connection) throw notOpen();
        const data = this._data(args);
        this._sized(data.length);
        this._endpointFor(held, 'out', number, ['bulk', 'interrupt']);
        return held.connection.transferOut(number, data);
      }
      case 'isoIn': {
        const lengths = (args.packetLengths as number[]).map(Number);
        if (!held.connection) throw notOpen();
        this._sized(lengths.reduce((a, b) => a + b, 0));
        this._endpointFor(held, 'in', number, ['isochronous']);
        const connection = held.connection;
        if (!connection.isochronousTransferIn) {
          throw unsupported();
        }
        const result = await connection.isochronousTransferIn(number, lengths);
        return {
          data: this._base64(result.data),
          packets: result.packets,
        };
      }
      case 'isoOut': {
        const lengths = (args.packetLengths as number[]).map(Number);
        if (!held.connection) throw notOpen();
        const total = lengths.reduce((a, b) => a + b, 0);
        const data = this._data(args);
        this._sized(Math.max(total, data.length));
        this._endpointFor(held, 'out', number, ['isochronous']);
        if (data.length !== total) {
          throw new UsbError(
            'DataError',
            'The data buffer does not have the size the packet lengths say.',
          );
        }
        const connection = held.connection;
        if (!connection.isochronousTransferOut) {
          throw unsupported();
        }
        return connection.isochronousTransferOut(number, data, lengths);
      }
    }
    throw new UsbError('NotSupportedError', 'Not supported.');
  }
}

const unsupported = (): UsbError =>
  new UsbError(
    'NotSupportedError',
    'Isochronous transfers are not implemented here.',
  );

/** The page process's `UsbConnect` over a host's seam. */
export function usbConnect(
  usb: () => HtmlUsb | undefined,
  base64: (bytes: Uint8Array) => string,
  bytes: (text: string) => Uint8Array,
): UsbConnect {
  return (origin, tell) => new PageUsb(usb, origin, tell, base64, bytes);
}

/** A worker thread's `UsbConnect`, each call crossing to the page process,
 *  where the devices and the user's choices are: the page's origin is what
 *  they are kept for, not the worker's to say. */
export function relayedUsb(post: (ask: UsbAsk) => void): {
  connect: UsbConnect;
  heard(tell: UsbTell): void;
} {
  const ports = new Map<number, (message: UsbMessage) => void>();
  let last = 0;
  return {
    connect: (_origin, tell) => {
      const p = ++last;
      ports.set(p, tell);
      return {
        open: false,
        op: (what, id, given) => post({ kind: 'usb', p, what, id, given }),
        dispose: () => {
          ports.delete(p);
          post({ kind: 'usb', p, what: null });
        },
      };
    },
    heard: ({ p, message }) => ports.get(p)?.(message),
  };
}
