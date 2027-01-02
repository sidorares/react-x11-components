// A Bluetooth adapter with nothing behind it: what `scripts.devices.bluetooth`
// is handed in a test, and by the conformance runner for the peripherals
// WebDriver BiDi simulates.
import type {
  HtmlBluetooth,
  HtmlBluetoothConnectionEvents,
  HtmlBluetoothDevice,
  HtmlBluetoothProperty,
  HtmlBluetoothRequest,
} from "../src/html/index.js";

/** A service, a characteristic or a descriptor of a peripheral's. */
export interface FakeAttribute {
  id: string;
  uuid: string;
  properties: HtmlBluetoothProperty[];
  parent: FakeAttribute | null;
  /** The services' characteristics, and theirs the descriptors. */
  has: FakeAttribute[];
  value: Uint8Array;
}

interface Peripheral {
  services: FakeAttribute[];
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
  /** What a read and a write come to. */
  reading: (id: string, at: FakeAttribute) => Promise<Uint8Array> = async (
    _id,
    at,
  ) => at.value;
  writing: (
    id: string,
    at: FakeAttribute,
    value: Uint8Array,
    response: boolean,
  ) => Promise<void> = async (_id, at, value) => void (at.value = value);
  /** The characteristics whose notifications were asked for. */
  readonly notified = new Set<string>();
  private _attributes = 0;
  private readonly _watchers = new Set<() => void>();

  add(said: {
    id: string;
    name?: string | null;
    services?: string[];
    manufacturerData?: { companyIdentifier: number; data: Uint8Array }[];
  }): void {
    const links = new Set<HtmlBluetoothConnectionEvents>();
    const services: FakeAttribute[] = [];
    const find = (
      id: string,
      among: FakeAttribute[] = services,
    ): FakeAttribute | undefined =>
      among.find((each) => each.id === id) ??
      among.map((each) => find(id, each.has)).find(Boolean);
    this.peripherals.set(said.id, {
      links,
      services,
      device: {
        id: said.id,
        name: said.name ?? null,
        services: said.services ?? [],
        manufacturerData: said.manufacturerData ?? [],
        connect: async (events) => {
          await this.connecting(said.id);
          links.add(events);
          return {
            disconnect: () => void links.delete(events),
            services: async () => services,
            characteristics: async (id) => find(id)?.has ?? [],
            descriptors: async (id) => find(id)?.has ?? [],
            read: (id) => this.reading(said.id, find(id)!),
            write: (id, value, response) =>
              this.writing(said.id, find(id)!, value, response),
            notify: async (id, on) => {
              if (on) this.notified.add(id);
              else this.notified.delete(id);
            },
          };
        },
      },
    });
  }

  /** Give a device a service, or one of its attributes another. */
  give(
    id: string,
    uuid: string,
    parent: FakeAttribute | null = null,
    properties: HtmlBluetoothProperty[] = [],
  ): FakeAttribute {
    const at: FakeAttribute = {
      id: `a${++this._attributes}`,
      uuid,
      properties,
      parent,
      has: [],
      value: new Uint8Array(0),
    };
    (parent?.has ?? this.peripherals.get(id)!.services).push(at);
    return at;
  }

  take(id: string, at: FakeAttribute): void {
    const p = this.peripherals.get(id)!;
    const among = at.parent?.has ?? p.services;
    among.splice(among.indexOf(at), 1);
    for (const events of p.links) events.removed(at.id);
  }

  /** A notification of a characteristic's. */
  send(id: string, at: FakeAttribute, value: Uint8Array): void {
    for (const events of this.peripherals.get(id)!.links) {
      events.valueChanged(at.id, value);
    }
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
