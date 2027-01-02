// The host's half of `bluetooth-apis.ts`: what a page asks of
// `navigator.bluetooth`, over the host's seam (`HtmlBluetooth`,
// `../bluetooth.ts`).
//
// Everything a browser decides is decided here, whatever the seam is, since a
// page can talk its realm round: what a filter matches, which device and which
// of its services an origin was handed, and the blocklist. The realm converts
// the arguments, makes the checks whose error a page should see at once, and
// fires the events.

import type {
  HtmlBluetooth,
  HtmlBluetoothAdvertisement,
  HtmlBluetoothAttribute,
  HtmlBluetoothCharacteristic,
  HtmlBluetoothConnection,
  HtmlBluetoothDevice,
} from "../bluetooth.js";
import type { HtmlAbortSignal } from "../devices.js";

declare const AbortController: new () => {
  signal: HtmlAbortSignal;
  abort(): void;
};
declare const crypto: { getRandomValues(into: Uint8Array): Uint8Array };

/** A device as the realm is told of it. */
export interface BluetoothDescribed {
  d: string;
  name: string | null;
}

export type BluetoothMessage =
  | { id: number; value?: unknown; error?: string; message?: string }
  | { event: "availability"; value: boolean }
  /** `doc` the document whose connection it was. */
  | { event: "disconnected"; doc: string; d: string; c: number }
  | { event: "mtu"; doc: string; d: string; c: number; mtu: number }
  /** A notification of the characteristic `a`'s, its bytes base64. */
  | {
      event: "value";
      doc: string;
      d: string;
      c: number;
      a: string;
      value: string;
    };

/** A service, a characteristic or a descriptor as the realm is told of it. */
export interface BluetoothAttributeDescribed {
  a: string;
  uuid: string;
  properties?: readonly string[];
}

/** A filter of a page's, canonical: its UUIDs whole, its bytes base64. */
export interface BluetoothFilter {
  services?: string[];
  name?: string;
  namePrefix?: string;
  manufacturerData?: {
    companyIdentifier: number;
    dataPrefix?: string;
    mask?: string;
  }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sig = (hex: string): string => `0000${hex}-0000-1000-8000-00805f9b34fb`;

/** What no page reaches (WebBluetoothCG/registries, `gatt_blocklist.txt`), and
 *  what it may do of reading and writing where that is not both: security
 *  keys, devices' firmware updates, and what would follow a user about. The
 *  last four are the blocklist's own for tests, as Chromium has them. */
export const BLUETOOTH_BLOCKLIST: ReadonlyMap<
  string,
  "all" | "reads" | "writes"
> = new Map([
  [sig("1812"), "all"],
  ["00001530-1212-efde-1523-785feabcd123", "all"],
  ["f000ffc0-0451-4000-b000-000000000000", "all"],
  ["00060000-0000-1000-8000-00805f9b34fb", "all"],
  [sig("fffd"), "all"],
  [sig("fff9"), "all"],
  [sig("fde2"), "all"],
  [sig("2a02"), "writes"],
  [sig("2a03"), "all"],
  [sig("2a25"), "all"],
  [sig("2902"), "writes"],
  [sig("2903"), "writes"],
  ["611c954a-263b-4f4a-aab6-01ddb953f985", "all"],
  ["bad1c9a2-9a5b-4015-8b60-1579bbbf2135", "reads"],
  ["bad2ddcf-60db-45cd-bef9-fd72b153cf7c", "all"],
  ["bad3ec61-3cc3-4954-9702-7977df514114", "reads"],
]);

/** The manufacturer data no page may ask for
 *  (`manufacturer_data_blocklist.txt`): Apple's iBeacons, which say where
 *  a device is. */
const IBEACON = { companyIdentifier: 0x4c, prefix: [0x02], mask: [0xff] };

/** An error a page is told by its name. */
class BluetoothError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

const NAMES = new Set([
  "AbortError",
  "InvalidStateError",
  "NetworkError",
  "NotAllowedError",
  "NotFoundError",
  "NotSupportedError",
  "SecurityError",
]);

const blocklisted = (uuid: string): boolean =>
  BLUETOOTH_BLOCKLIST.get(uuid) === "all";

type Bytes = (text: string) => Uint8Array;

/** Whether all that a filter's manufacturer data matches is blocklisted. */
function asksForBeacons(
  m: NonNullable<BluetoothFilter["manufacturerData"]>[number],
  bytes: Bytes,
): boolean {
  if (m.companyIdentifier !== IBEACON.companyIdentifier) return false;
  const prefix = bytes(m.dataPrefix ?? "");
  const mask = m.mask === undefined ? null : bytes(m.mask);
  return IBEACON.prefix.every(
    (b, i) =>
      i < prefix.length &&
      ((mask ? mask[i] : 0xff) & IBEACON.mask[i]) === IBEACON.mask[i] &&
      (prefix[i] & IBEACON.mask[i]) === b,
  );
}

/** Whether a device matches a filter (Web Bluetooth 4, "matches a filter"):
 *  all that the filter gives. */
export function bluetoothFilterMatches(
  device: HtmlBluetoothAdvertisement,
  filter: BluetoothFilter,
  bytes: Bytes,
): boolean {
  if (filter.name !== undefined && device.name !== filter.name) return false;
  if (
    filter.namePrefix !== undefined &&
    !device.name?.startsWith(filter.namePrefix)
  ) {
    return false;
  }
  if (!(filter.services ?? []).every((s) => device.services.includes(s))) {
    return false;
  }
  return (filter.manufacturerData ?? []).every((m) => {
    const said = device.manufacturerData?.find(
      (each) => each.companyIdentifier === m.companyIdentifier,
    );
    if (!said) return false;
    const prefix = bytes(m.dataPrefix ?? "");
    const mask = m.mask === undefined ? null : bytes(m.mask);
    return (
      said.data.length >= prefix.length &&
      prefix.every((b, i) => {
        const bits = mask ? mask[i] : 0xff;
        return (said.data[i] & bits) === (b & bits);
      })
    );
  });
}

/** A device an origin was handed (Web Bluetooth 3.1's
 *  `AllowedBluetoothDevice`). */
interface Grant {
  /** What the origin knows it by, which says nothing to another origin. */
  d: string;
  device: HtmlBluetoothDevice;
  /** The services it may reach. */
  services: Set<string>;
}

/** The grants of each seam, by origin: every `<Html>` handed one seam shares
 *  what its user chose, as tabs of a browser do. In memory alone. */
const GRANTS = new WeakMap<HtmlBluetooth, Map<string, Grant[]>>();

const grantsOf = (seam: HtmlBluetooth, origin: string): Grant[] => {
  let byOrigin = GRANTS.get(seam);
  if (!byOrigin) GRANTS.set(seam, (byOrigin = new Map()));
  let grants = byOrigin.get(origin);
  if (!grants) byOrigin.set(origin, (grants = []));
  return grants;
};

/** A document's connection to a device, or one on its way. */
interface Link {
  /** Which of the realm's connections it is, so that what an old one tells
   *  is not taken for the next one's. */
  c: number;
  connection: HtmlBluetoothConnection | null;
  /** What the page was told of, by the seam's id. */
  known: Map<string, Known>;
  /** The characteristics whose notifications the page asked for. */
  notified: Set<string>;
}

interface Known {
  kind: "Service" | "Characteristic" | "Descriptor";
  uuid: string;
  properties: readonly string[];
  parent: Known | null;
  gone: boolean;
}

const notFound = (message: string): BluetoothError =>
  new BluetoothError("NotFoundError", message);
const unsupported = (): BluetoothError =>
  new BluetoothError("NotSupportedError", "GATT operation not supported.");

export class PageBluetooth {
  /** By document and device. */
  private readonly _links = new Map<string, Link>();
  private readonly _choosing = new Set<{ abort(): void }>();
  private _stopWatching: (() => void) | null = null;
  private _disposed = false;

  constructor(
    private readonly _seam: () => HtmlBluetooth | undefined,
    private readonly _origin: string,
    private readonly _tell: (message: BluetoothMessage) => void,
    private readonly _base64: (bytes: Uint8Array) => string,
    private readonly _bytes: Bytes,
  ) {}

  /** Whether a device is connected, which keeps its document out of the
   *  back-forward cache. */
  get open(): boolean {
    return this._links.size > 0;
  }

  dispose(): void {
    this._disposed = true;
    this._stopWatching?.();
    for (const c of this._choosing) c.abort();
    for (const link of this._links.values()) link.connection?.disconnect();
    this._links.clear();
  }

  op(what: string, id: number, given: string): void {
    if (this._disposed) return;
    const args = JSON.parse(given || "{}") as Record<string, unknown>;
    if (what === "watch") {
      this._stopWatching ??=
        this._seam()?.watch?.(() => {
          void this._available().then((value) =>
            this._send({ event: "availability", value }),
          );
        }) ?? null;
      return;
    }
    if (what === "disconnect") {
      this._disconnect(this._key(args));
      return;
    }
    void this._answer(what, args).then(
      (value) => this._send({ id, value }),
      (error: unknown) => {
        const name = error instanceof Error ? error.name : "";
        this._send({
          id,
          error: NAMES.has(name) ? name : "NetworkError",
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  }

  private _send(message: BluetoothMessage): void {
    if (!this._disposed) this._tell(message);
  }

  private _key(args: Record<string, unknown>): string {
    return `${String(args.doc ?? "")} ${String(args.d)}`;
  }

  private async _available(): Promise<boolean> {
    return (await this._seam()?.available()) === true;
  }

  private _grants(): Grant[] {
    const seam = this._seam();
    return seam ? grantsOf(seam, this._origin) : [];
  }

  private _described(grant: Grant): BluetoothDescribed {
    return { d: grant.d, name: grant.device.name };
  }

  private async _answer(
    what: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    switch (what) {
      case "availability":
        return this._available();
      case "devices":
        return this._grants().map((g) => this._described(g));
      case "request":
        return this._request(args);
      case "connect":
        return this._connect(args);
      case "forget": {
        const grants = this._grants();
        const at = grants.findIndex((g) => g.d === args.d);
        if (at >= 0) grants.splice(at, 1);
        for (const key of [...this._links.keys()]) {
          if (key.endsWith(` ${String(args.d)}`)) this._disconnect(key);
        }
        return null;
      }
    }
    return this._gatt(what, args);
  }

  private async _request(
    args: Record<string, unknown>,
  ): Promise<BluetoothDescribed> {
    const filters = (args.filters ?? null) as BluetoothFilter[] | null;
    const excluded = (args.exclusionFilters ?? []) as BluetoothFilter[];
    for (const f of filters ?? []) {
      if (
        f.services?.some((s) => blocklisted(s)) ||
        f.manufacturerData?.some((m) => asksForBeacons(m, this._bytes))
      ) {
        throw new BluetoothError(
          "SecurityError",
          "requestDevice() called with a filter containing a blocklisted UUID or manufacturer data. https://goo.gl/4NeimX",
        );
      }
    }
    const seam = this._seam();
    if (!seam || !(await this._available())) {
      throw new BluetoothError(
        "NotFoundError",
        "Bluetooth adapter not available.",
      );
    }
    const some = (device: HtmlBluetoothAdvertisement, of: BluetoothFilter[]) =>
      of.some((f) => bluetoothFilterMatches(device, f, this._bytes));
    const matches = (device: HtmlBluetoothAdvertisement): boolean =>
      (!filters || some(device, filters)) && !some(device, excluded);
    const controller = new AbortController();
    this._choosing.add(controller);
    let chosen: HtmlBluetoothDevice | null | undefined;
    try {
      chosen = await seam.choose?.({
        origin: this._origin,
        matches,
        signal: controller.signal,
      });
    } finally {
      this._choosing.delete(controller);
    }
    // what the chooser answers has to be one it may give
    if (!chosen || this._disposed || !matches(chosen)) {
      throw new BluetoothError(
        "NotFoundError",
        "User cancelled the requestDevice() chooser.",
      );
    }
    const grants = grantsOf(seam, this._origin);
    let grant = grants.find((g) => g.device.id === chosen.id);
    if (!grant) {
      grant = {
        d: this._base64(crypto.getRandomValues(new Uint8Array(16))),
        device: chosen,
        services: new Set(),
      };
      grants.push(grant);
    }
    grant.device = chosen;
    const services = [
      ...(filters ?? []).flatMap((f) => f.services ?? []),
      ...((args.optionalServices ?? []) as unknown[]).map(String),
    ];
    for (const s of services) {
      if (UUID.test(s) && !blocklisted(s)) grant.services.add(s);
    }
    return this._described(grant);
  }

  private async _connect(args: Record<string, unknown>): Promise<null> {
    const grant = this._grants().find((g) => g.d === args.d);
    if (!grant) {
      throw new BluetoothError(
        "SecurityError",
        "The origin is not allowed to access the device.",
      );
    }
    const key = this._key(args);
    const doc = String(args.doc ?? "");
    const c = Number(args.c);
    this._disconnect(key);
    const link: Link = {
      c,
      connection: null,
      known: new Map(),
      notified: new Set(),
    };
    this._links.set(key, link);
    const current = (): boolean => this._links.get(key) === link;
    try {
      const connection = await grant.device.connect({
        disconnected: () => {
          if (!current()) return;
          this._links.delete(key);
          this._send({ event: "disconnected", doc, d: grant.d, c });
        },
        mtuChanged: (mtu) => {
          if (current()) {
            this._send({ event: "mtu", doc, d: grant.d, c, mtu });
          }
        },
        valueChanged: (a, bytes) => {
          if (!current() || !link.notified.has(a)) return;
          const value = this._base64(bytes);
          this._send({ event: "value", doc, d: grant.d, c, a, value });
        },
        removed: (id) => {
          const known = link.known.get(id);
          if (known) known.gone = true;
        },
      });
      if (!current()) {
        // let go of while it was on its way: it is nobody's
        connection.disconnect();
        throw new BluetoothError(
          "NetworkError",
          "Bluetooth Device is no longer in range.",
        );
      }
      link.connection = connection;
      return null;
    } catch (error) {
      if (current()) this._links.delete(key);
      throw error;
    }
  }

  /** A call on what a connected device has (Web Bluetooth 5 and 6). */
  private async _gatt(
    what: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const link = this._links.get(this._key(args));
    const connection = link?.connection;
    if (!link || !connection || link.c !== args.c) {
      throw new BluetoothError("NetworkError", "GATT Server is disconnected.");
    }
    const uuid = args.uuid === undefined ? null : String(args.uuid);
    if (what === "services") {
      const allowed = this._grants().find((g) => g.d === args.d)?.services;
      if (!allowed?.size || (uuid && !allowed.has(uuid))) {
        throw new BluetoothError(
          "SecurityError",
          `Origin is not allowed to access ${allowed?.size ? "the" : "any"} service. Tip: Add the service UUID to 'optionalServices' in requestDevice() options. https://goo.gl/HxfxSQ`,
        );
      }
      const found = this._found(
        link,
        "Service",
        null,
        (await connection.services()).filter((s) => allowed.has(s.uuid)),
        uuid,
      );
      if (found.length) return found;
      throw notFound(
        uuid
          ? `No Services matching UUID ${uuid} found in Device.`
          : "No Services found in device.",
      );
    }
    const a = String(args.a);
    const known = link.known.get(a);
    if (!known) throw notFound("There is no such attribute.");
    for (const kind of ["Service", "Characteristic"] as const) {
      for (let at: Known | null = known; at; at = at.parent) {
        if (at.gone && at.kind === kind) {
          throw new BluetoothError(
            "InvalidStateError",
            `GATT ${kind} no longer exists.`,
          );
        }
      }
    }
    if (what === "characteristics" || what === "descriptors") {
      const kind = what === "descriptors" ? "Descriptor" : "Characteristic";
      if (
        known.kind !== (what === "descriptors" ? "Characteristic" : "Service")
      ) {
        throw unsupported();
      }
      if (uuid && blocklisted(uuid)) {
        throw new BluetoothError(
          "SecurityError",
          `get${kind}(s) called with blocklisted UUID. https://goo.gl/4NeimX`,
        );
      }
      const found = this._found(
        link,
        kind,
        known,
        (await connection[what](a)).filter((each) => !blocklisted(each.uuid)),
        uuid,
      );
      if (found.length) return found;
      throw notFound(
        uuid
          ? `No ${kind}s matching UUID ${uuid} found in ${known.kind} with UUID ${known.uuid}.`
          : kind === "Characteristic"
            ? "No Characteristics found in service."
            : `No Descriptors found in Characteristic with UUID ${known.uuid}.`,
      );
    }
    if (known.kind === "Service") throw unsupported();
    const may = (...any: string[]): boolean =>
      known.kind === "Descriptor" ||
      any.some((p) => known.properties.includes(p));
    const excluded = (way: "reads" | "writes", method: string): void => {
      const how = BLUETOOTH_BLOCKLIST.get(known.uuid);
      if (how !== way && how !== "all") return;
      throw new BluetoothError(
        "SecurityError",
        `${method}() called on blocklisted object marked exclude-${way}. https://goo.gl/4NeimX`,
      );
    };
    switch (what) {
      case "read":
        excluded("reads", "readValue");
        if (!may("read")) throw unsupported();
        return this._base64(await connection.read(a));
      case "write": {
        excluded("writes", "writeValue");
        // `writeValue()` says nothing of a response, and has one where it can
        const response =
          args.response === undefined
            ? may("write", "reliableWrite")
            : args.response === true;
        if (
          !may(
            ...(response
              ? ["write", "reliableWrite"]
              : ["writeWithoutResponse"]),
          )
        ) {
          throw unsupported();
        }
        await connection.write(a, this._bytes(String(args.value)), response);
        return null;
      }
      case "notify": {
        const on = args.on === true;
        if (known.kind !== "Characteristic" || !may("notify", "indicate")) {
          throw unsupported();
        }
        if (on) excluded("reads", "startNotifications");
        if (link.notified.has(a) === on) return null;
        await connection.notify(a, on);
        if (on) link.notified.add(a);
        else link.notified.delete(a);
        return null;
      }
    }
    throw unsupported();
  }

  /** What a page is told of what a device has, noted as it is. */
  private _found(
    link: Link,
    kind: Known["kind"],
    parent: Known | null,
    list: readonly (HtmlBluetoothAttribute | HtmlBluetoothCharacteristic)[],
    uuid: string | null,
  ): BluetoothAttributeDescribed[] {
    return list
      .filter((each) => !uuid || each.uuid === uuid)
      .map((each) => {
        const properties = "properties" in each ? each.properties : [];
        if (!link.known.has(each.id)) {
          link.known.set(each.id, {
            kind,
            uuid: each.uuid,
            properties,
            parent,
            gone: false,
          });
        }
        return { a: each.id, uuid: each.uuid, properties };
      });
  }

  private _disconnect(key: string): void {
    const link = this._links.get(key);
    this._links.delete(key);
    link?.connection?.disconnect();
  }
}
