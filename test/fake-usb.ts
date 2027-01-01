// USB devices with nothing behind them: what `scripts.devices.usb` is handed in
// a test, and by the conformance runner for WPT's own fake devices. A device answers as web-platform-tests' fake does (a control
// transfer in echoes what was asked, a transfer in counts up), and says what
// was done to it.
import type {
  HtmlUsb,
  HtmlUsbConfiguration,
  HtmlUsbConnection,
  HtmlUsbDevice,
  HtmlUsbDeviceDescriptor,
  HtmlUsbRequest,
} from '../src/html/index.js';

export const CONFIGURATIONS: HtmlUsbConfiguration[] = [
  {
    configurationValue: 1,
    configurationName: 'Printer Mode',
    interfaces: [
      {
        interfaceNumber: 0,
        alternates: [
          {
            alternateSetting: 0,
            interfaceClass: 0xff,
            interfaceSubclass: 1,
            interfaceProtocol: 1,
            interfaceName: 'Control',
            endpoints: [
              {
                endpointNumber: 1,
                direction: 'in',
                type: 'interrupt',
                packetSize: 8,
              },
            ],
          },
        ],
      },
      {
        interfaceNumber: 1,
        alternates: [
          {
            alternateSetting: 0,
            interfaceClass: 0xff,
            interfaceSubclass: 2,
            interfaceProtocol: 1,
            interfaceName: 'Data',
            endpoints: [
              {
                endpointNumber: 2,
                direction: 'in',
                type: 'bulk',
                packetSize: 64,
              },
              {
                endpointNumber: 2,
                direction: 'out',
                type: 'bulk',
                packetSize: 64,
              },
            ],
          },
        ],
      },
      {
        interfaceNumber: 2,
        alternates: [
          {
            alternateSetting: 0,
            interfaceClass: 0x03,
            interfaceSubclass: 0,
            interfaceProtocol: 0,
            interfaceName: 'Keys',
            endpoints: [],
          },
        ],
      },
    ],
  },
];

export function descriptor(
  over: Partial<HtmlUsbDeviceDescriptor> = {},
): HtmlUsbDeviceDescriptor {
  return {
    usbVersionMajor: 2,
    usbVersionMinor: 0,
    usbVersionSubminor: 0,
    deviceClass: 0xff,
    deviceSubclass: 0,
    deviceProtocol: 0,
    vendorId: 0x18d1,
    productId: 0xf00d,
    deviceVersionMajor: 1,
    deviceVersionMinor: 2,
    deviceVersionSubminor: 3,
    manufacturerName: 'Example',
    productName: 'Imaginary printer',
    serialNumber: 'A1',
    configurations: CONFIGURATIONS,
    configurationValue: null,
    ...over,
  };
}

export class FakeUsb implements HtmlUsb {
  /** What was done, in the order done. */
  readonly log: string[] = [];
  /** What a chooser was asked, and the ids it was offered. */
  readonly asked: { request: HtmlUsbRequest; offered: string[] }[] = [];
  /** The id the chooser picks, or null to close it with nothing picked. */
  pick: string | null = 'a';
  /** Devices an origin may see with no chooser. */
  managed = false;
  /** Set for a transfer to stall. */
  stalled = false;
  /** What the next call of a kind to a device does in place of its work:
   *  a promise it waits on, or throws from. */
  readonly next = new Map<string, () => Promise<unknown>>();
  /** Heard as a connection to a device closes. */
  onClosed: ((id: string) => void) | null = null;
  private readonly _devices = new Map<string, HtmlUsbDeviceDescriptor>();
  private readonly _watchers = new Set<() => void>();
  private readonly _open = new Set<string>();

  attach(id: string, over: Partial<HtmlUsbDeviceDescriptor> = {}): void {
    this._devices.set(id, descriptor(over));
    for (const changed of [...this._watchers]) changed();
  }

  detach(id: string): void {
    this._devices.delete(id);
    for (const changed of [...this._watchers]) changed();
  }

  get watching(): number {
    return this._watchers.size;
  }

  get openConnections(): number {
    return this._open.size;
  }

  async devices(): Promise<HtmlUsbDevice[]> {
    return [...this._devices].map(([id, d]) => this._device(id, d));
  }

  watch(changed: () => void): () => void {
    this._watchers.add(changed);
    return () => void this._watchers.delete(changed);
  }

  async choose(
    devices: readonly HtmlUsbDevice[],
    request: HtmlUsbRequest,
  ): Promise<HtmlUsbDevice | null> {
    this.asked.push({ request, offered: devices.map((d) => d.id) });
    return devices.find((d) => d.id === this.pick) ?? null;
  }

  allowed(): boolean {
    return this.managed;
  }

  private _device(id: string, d: HtmlUsbDeviceDescriptor): HtmlUsbDevice {
    return { ...d, id, open: () => this._connect(id) };
  }

  private async _connect(id: string): Promise<HtmlUsbConnection> {
    const instead = this._instead(id, 'open');
    if (instead) await instead;
    const log = (text: string): void => void this.log.push(`${id} ${text}`);
    let configuration: number | null = null;
    log('open');
    this._open.add(id);
    const echo = (
      setup: { request: number; value: number; index: number },
      length: number,
    ): Uint8Array =>
      Uint8Array.of(
        length >> 8,
        length & 0xff,
        setup.request,
        setup.value >> 8,
        setup.value & 0xff,
        setup.index >> 8,
        setup.index & 0xff,
      );
    const connection: HtmlUsbConnection = {
      configurationValue: () => configuration,
      close: async () => {
        this._open.delete(id);
        log('close');
        this.onClosed?.(id);
      },
      selectConfiguration: async (value) => {
        configuration = value;
        log(`configuration ${value}`);
      },
      claimInterface: async (n) => log(`claim ${n}`),
      releaseInterface: async (n) => log(`release ${n}`),
      selectAlternateInterface: async (n, a) => log(`alternate ${n} ${a}`),
      controlTransferIn: async (setup, length) => ({
        status: 'ok',
        data: echo(setup, length),
      }),
      controlTransferOut: async (_setup, data) => ({
        status: 'ok',
        bytesWritten: data.length,
      }),
      clearHalt: async (direction, endpoint) =>
        log(`clearHalt ${direction} ${endpoint}`),
      transferIn: async (_endpoint, length) =>
        this.stalled
          ? { status: 'stall' }
          : {
              status: 'ok',
              data: Uint8Array.from({ length }, (_, i) => i & 0xff),
            },
      transferOut: async (endpoint, data) => {
        log(`out ${endpoint} ${[...data.slice(0, 8)].join(',')}`);
        return { status: 'ok', bytesWritten: data.length };
      },
      reset: async () => log('reset'),
      isochronousTransferIn: async (_endpoint, lengths) => {
        const data = new Uint8Array(lengths.reduce((a, b) => a + b, 0));
        let at = 0;
        for (const length of lengths) {
          for (let j = 0; j < length; j++) data[at++] = j & 0xff;
        }
        return {
          data,
          packets: lengths.map((length) => ({ status: 'ok', length })),
        };
      },
      isochronousTransferOut: async (_endpoint, _data, lengths) => ({
        packets: lengths.map((bytesWritten) => ({
          status: 'ok',
          bytesWritten,
        })),
      }),
    };
    return new Proxy(connection, {
      get: (target, key) => {
        const own = Reflect.get(target, key) as unknown;
        if (typeof own !== 'function') return own;
        return (...given: unknown[]): unknown => {
          const instead = this._instead(id, String(key));
          return instead ?? Reflect.apply(own, target, given);
        };
      },
    });
  }

  private _instead(id: string, call: string): Promise<unknown> | null {
    const instead = this.next.get(`${id} ${call}`);
    this.next.delete(`${id} ${call}`);
    return instead ? instead() : null;
  }
}
