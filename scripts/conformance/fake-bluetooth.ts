// WebDriver BiDi's `bluetooth` module (Web Bluetooth, "Automated testing"), which
// drives all of WPT's `bluetooth/`: a simulated adapter, what is near it, and
// the events a test answers each step of a page's by.
import type { HtmlBluetoothProperty } from '../../src/html/index.js';
import { FakeBluetooth } from '../../test/fake-bluetooth.js';
import type { FakeAttribute } from '../../test/fake-bluetooth.js';

type Params = Record<string, unknown>;

export class RunnerBluetooth extends FakeBluetooth {
  override present = false;
  private readonly _events: object[] = [];
  private _waiting: ((event: object) => void) | null = null;
  private readonly _prompts = new Map<string, (id: string | null) => void>();
  private _prompt = 0;
  private readonly _attempts = new Map<string, ((code: number) => void)[]>();

  /** What waits for a response, by what it is about. */
  private readonly _asked = new Map<
    string,
    ((answer: { code: number; data: number[] | null }) => void)[]
  >();
  /** The peripherals connected to, which a page that lets go of one leaves so:
   *  only `simulate_gatt_disconnection` ends it, as in Chromium. */
  private readonly _connected = new Set<string>();

  constructor() {
    super();
    this.reading = async (address, at) =>
      Uint8Array.from((await this._ask(address, at, 'read', null)) ?? []);
    this.writing = async (address, at, value, response) => {
      const type = response ? 'write-with-response' : 'write-without-response';
      await this._ask(address, at, type, value);
    };
    this.choosing = async (devices, request) => {
      const prompt = `prompt-${++this._prompt}`;
      const chosen = new Promise<string | null>((go) => {
        this._prompts.set(prompt, go);
        request.signal.addEventListener('abort', () => go(null));
      });
      this._push('request_device_prompt_updated', {
        prompt,
        devices: devices.map((d) => ({ id: d.id, name: d.name })),
      });
      const id = await chosen;
      this._prompts.delete(prompt);
      return devices.find((d) => d.id === id) ?? null;
    };
    this.connecting = async (address) => {
      if (this._connected.has(address)) return;
      const code = await new Promise<number>((go) => {
        const waiting = this._attempts.get(address) ?? [];
        waiting.push(go);
        this._attempts.set(address, waiting);
        this._push('gatt_connection_attempted', { address });
      });
      if (code) throw new Error(`Connection failed: ${code}`);
      this._connected.add(address);
    };
  }

  /** Tell the test what a page does with a characteristic or a descriptor, and
   *  wait for its answer, but to a write that has none. */
  private async _ask(
    address: string,
    at: FakeAttribute,
    type: string,
    value: Uint8Array | null,
  ): Promise<number[] | null> {
    const { service, characteristic } = at.parent!.parent
      ? { service: at.parent!.parent, characteristic: at.parent! }
      : { service: at.parent!, characteristic: at };
    const descriptor = characteristic === at ? null : at;
    const answer = new Promise<{ code: number; data: number[] | null }>(
      (go) => {
        if (type === 'write-without-response') go({ code: 0, data: null });
        else this._asked.set(at.id, [...(this._asked.get(at.id) ?? []), go]);
      },
    );
    this._push(
      descriptor
        ? 'descriptor_event_generated'
        : 'characteristic_event_generated',
      {
        address,
        serviceUuid: service.uuid,
        characteristicUuid: characteristic.uuid,
        ...(descriptor && { descriptorUuid: descriptor.uuid }),
        type,
        ...(value && { data: [...value] }),
      },
    );
    const { code, data } = await answer;
    if (code) throw new Error(`GATT error: ${code}`);
    return data;
  }

  private _push(name: string, event: object): void {
    const told = { name, event };
    if (this._waiting) this._waiting(told);
    else this._events.push(told);
    this._waiting = null;
  }

  /** The next event, for the page that listens. */
  nextEvent(): Promise<object> {
    const event = this._events.shift();
    if (event) return Promise.resolve(event);
    return new Promise((resolve) => (this._waiting = resolve));
  }

  command(name: string, p: Params): void {
    const address = String(p.address);
    switch (name) {
      case 'simulate_adapter':
        this.setPresent(p.state !== 'absent');
        return;
      case 'disable_simulation':
        for (const id of this.peripherals.keys()) this.disconnect(id);
        this.peripherals.clear();
        this._connected.clear();
        for (const go of this._prompts.values()) go(null);
        this.setPresent(false);
        return;
      case 'simulate_preconnected_peripheral':
        this.add({
          id: address,
          name: p.name as string,
          services: p.knownServiceUuids as string[],
          manufacturerData: (
            p.manufacturerData as { key: number; data: string }[]
          ).map((m) => ({
            companyIdentifier: m.key,
            data: Uint8Array.from(Buffer.from(m.data, 'base64')),
          })),
        });
        return;
      case 'handle_request_device_prompt':
        this._prompts.get(String(p.prompt))?.(
          p.accept ? String(p.device) : null,
        );
        return;
      case 'simulate_gatt_connection_response':
        this._attempts.get(address)?.shift()?.(Number(p.code));
        return;
      case 'simulate_gatt_disconnection':
        this._connected.delete(address);
        this.disconnect(address);
        return;
      case 'simulate_gatt_mtu_change':
        this.setMtu(address, Number(p.mtu));
        return;
    }
    const services = this.peripherals.get(address)?.services ?? [];
    const of = (list: FakeAttribute[] | undefined, uuid: unknown) =>
      list?.find((each) => each.uuid === uuid);
    const service = of(services, p.serviceUuid ?? p.uuid);
    const characteristic = of(service?.has, p.characteristicUuid);
    const descriptor = of(characteristic?.has, p.descriptorUuid);
    if (name.endsWith('_response')) {
      const at = name.includes('descriptor') ? descriptor : characteristic;
      this._asked.get(at?.id ?? '')?.shift()?.({
        code: Number(p.code),
        data: (p.data as number[] | undefined) ?? null,
      });
      return;
    }
    const [at, uuid, parent] =
      name === 'simulate_service'
        ? [service, p.uuid, null]
        : name === 'simulate_characteristic'
          ? [characteristic, p.characteristicUuid, service!]
          : [descriptor, p.descriptorUuid, characteristic!];
    if (p.type === 'remove') this.take(address, at!);
    else {
      this.give(
        address,
        String(uuid),
        parent,
        Object.keys(
          p.characteristicProperties ?? {},
        ) as HtmlBluetoothProperty[],
      );
    }
  }
}
