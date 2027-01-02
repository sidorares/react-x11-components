// WebDriver BiDi's `bluetooth` module (Web Bluetooth, "Automated testing"), which
// drives all of WPT's `bluetooth/`: a simulated adapter, what is near it, and
// the events a test answers each step of a page's by.
import { FakeBluetooth } from '../../test/fake-bluetooth.js';

type Params = Record<string, unknown>;

export class RunnerBluetooth extends FakeBluetooth {
  override present = false;
  private readonly _events: object[] = [];
  private _waiting: ((event: object) => void) | null = null;
  private readonly _prompts = new Map<string, (id: string | null) => void>();
  private _prompt = 0;
  private readonly _attempts = new Map<string, ((code: number) => void)[]>();

  /** The peripherals connected to, which a page that lets go of one leaves so:
   *  only `simulate_gatt_disconnection` ends it, as in Chromium. */
  private readonly _connected = new Set<string>();

  constructor() {
    super();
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
    }
  }
}
