// A Bluetooth adapter with nothing behind it: what `scripts.devices.bluetooth`
// is handed in a test, and by the conformance runner for the peripherals
// WebDriver BiDi simulates.
import type {
  HtmlBluetooth,
  HtmlBluetoothConnectionEvents,
  HtmlBluetoothDevice,
  HtmlBluetoothRequest,
} from '../src/html/index.js';

interface Peripheral {
  device: HtmlBluetoothDevice;
  links: Set<HtmlBluetoothConnectionEvents>;
}

export class FakeBluetooth implements HtmlBluetooth {
  /** Whether there is an adapter. */
  present = true;
  readonly peripherals = new Map<string, Peripheral>();
  /** Who chooses among the devices a page may have: the first, unless a test
   *  says otherwise. */
  choosing: (
    devices: HtmlBluetoothDevice[],
    request: HtmlBluetoothRequest,
  ) => Promise<HtmlBluetoothDevice | null> = async (devices) =>
    devices[0] ?? null;
  /** What a connection waits for, and fails by. */
  connecting: (id: string) => Promise<void> = async () => {};
  private readonly _watchers = new Set<() => void>();

  add(said: {
    id: string;
    name?: string | null;
    services?: string[];
    manufacturerData?: { companyIdentifier: number; data: Uint8Array }[];
  }): void {
    const links = new Set<HtmlBluetoothConnectionEvents>();
    this.peripherals.set(said.id, {
      links,
      device: {
        id: said.id,
        name: said.name ?? null,
        services: said.services ?? [],
        manufacturerData: said.manufacturerData ?? [],
        connect: async (events) => {
          await this.connecting(said.id);
          links.add(events);
          return { disconnect: () => void links.delete(events) };
        },
      },
    });
  }

  /** How many connections a device has. */
  connections(id: string): number {
    return this.peripherals.get(id)?.links.size ?? 0;
  }

  /** The device goes out of range. */
  disconnect(id: string): void {
    const links = this.peripherals.get(id)?.links;
    for (const events of [...(links ?? [])]) {
      links!.delete(events);
      events.disconnected();
    }
  }

  setMtu(id: string, mtu: number): void {
    for (const events of this.peripherals.get(id)?.links ?? []) {
      events.mtuChanged(mtu);
    }
  }

  setPresent(present: boolean): void {
    this.present = present;
    for (const changed of [...this._watchers]) changed();
  }

  async available(): Promise<boolean> {
    return this.present;
  }

  watch(changed: () => void): () => void {
    this._watchers.add(changed);
    return () => this._watchers.delete(changed);
  }

  choose(request: HtmlBluetoothRequest): Promise<HtmlBluetoothDevice | null> {
    const devices = [...this.peripherals.values()].map((p) => p.device);
    return this.choosing(
      devices.filter((d) => request.matches(d)),
      request,
    );
  }
}
