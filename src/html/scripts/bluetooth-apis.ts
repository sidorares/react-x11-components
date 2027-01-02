// Web Bluetooth in a page: `navigator.bluetooth`, the devices a user hands it
// and `BluetoothUUID`, in a window of a secure context, behind the `bluetooth`
// policy feature.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and is run
// the first time a page touches any of it (`lateInterfaces` there).
//
// The devices are the host's (`HtmlDevices.bluetooth`), and so is every
// decision about them (`bluetooth.ts`): what a filter matches, what an origin
// was handed and the blocklist. What is here converts the arguments as Web IDL
// does, makes a request canonical with the errors a page should see at once,
// keeps whether a device is connected, and fires the events. A call crosses as
// the `bluetooth` op's text and is answered by the `__bluetooth` entry.

/** What `installDom` hands this. */
export interface BluetoothApiDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  /** The runtime's own, as a page may have put another in its place by the
   *  time it touches any of this. */
  Promise: unknown;
  Map: unknown;
  Set: unknown;
  Uint8Array: unknown;
  isView: unknown;
  parse: unknown;
  stringify: unknown;
  idlAttributes(Interface: unknown): void;
  handlerProperty(proto: unknown, type: string): void;
  /** An event the user agent fires, along the targets it bubbles through. */
  fireAt(targets: unknown[], event: unknown): void;
  /** The document a navigator is that of, or undefined for what is none. */
  docOf(navigator: unknown): unknown;
  active(doc: unknown): boolean;
  allowed(feature: string, doc: unknown): boolean;
  /** The number the host knows a document by, or undefined for the realm's
   *  own. */
  docId(doc: unknown): number | undefined;
  hasTransientActivation(): boolean;
  base64OfBytes(bytes: Uint8Array): string;
}

export interface BluetoothApiInternals {
  classes: Record<string, unknown>;
  /** `navigator.bluetooth` of a navigator. */
  bluetooth(navigator: unknown): unknown;
  /** What the host says, at the `__bluetooth` entry. */
  told(message: unknown): void;
}

export function installBluetoothApis(
  deps: BluetoothApiDeps,
): BluetoothApiInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const call: Any = D.call;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const DOMException: Any = D.DOMException;
  const docOf: Any = D.docOf;
  const P: Any = D.Promise;
  const M: Any = D.Map;
  const S: Any = D.Set;
  const U8: Any = D.Uint8Array;
  const tagOf: Any = Object.prototype.toString;

  const slots = new WeakMap<object, Any>();
  const slot = (self: Any, kind: string): Any => {
    const s = slots.get(self);
    if (!s || s.kind !== kind) throw new TypeError('Illegal invocation');
    return s;
  };
  let making = false;
  const illegal = (): void => {
    if (!making) throw new TypeError('Illegal constructor');
  };
  const make = (Kind: Any, s: Any): Any => {
    making = true;
    try {
      s.self = new Kind();
    } finally {
      making = false;
    }
    slots.set(s.self, s);
    return s.self;
  };
  const rejecting = (fn: () => Any): Any => {
    try {
      return fn();
    } catch (error) {
      return P.reject(error);
    }
  };

  // --- Web IDL's conversions -------------------------------------------------

  const dictionary = (value: Any, type: string): Any => {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' && typeof value !== 'function') {
      throw new TypeError(`The provided value is not of type '${type}'.`);
    }
    return value;
  };
  const sequenceOf = (value: Any, each: (v: Any) => Any): Any[] => {
    if (
      value === null ||
      typeof value !== 'object' ||
      typeof value[Symbol.iterator] !== 'function'
    ) {
      throw new TypeError(
        'The provided value cannot be converted to a sequence.',
      );
    }
    return Array.from(value as Iterable<Any>, each);
  };
  /** An unsigned integer of `bits` that has to be in its range. */
  const inRange = (value: Any, bits: number): number => {
    const n = Math.trunc(Number(value));
    if (!(n >= 0 && n < 2 ** bits)) {
      throw new TypeError('Value is outside of the range of an integer.');
    }
    return n + 0;
  };
  /** A copy of a `BufferSource`'s bytes: none of a detached buffer's. */
  const copyOf = (source: Any): Uint8Array => {
    if (D.isView(source)) {
      const length = source.byteLength;
      const copy = new U8(length);
      if (length) copy.set(new U8(source.buffer, source.byteOffset, length));
      return copy;
    }
    if (tagOf.call(source) !== '[object ArrayBuffer]') {
      throw new TypeError(
        "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
      );
    }
    return source.byteLength ? new U8(source).slice() : new U8(0);
  };
  const required = (given: number): void => {
    if (!given) {
      throw new TypeError('1 argument required, but only 0 present.');
    }
  };

  // --- BluetoothUUID ---------------------------------------------------------

  const canonical = (alias: number): string =>
    `${alias.toString(16).padStart(8, '0')}-0000-1000-8000-00805f9b34fb`;
  const [SERVICES, CHARACTERISTICS, DESCRIPTORS] = D.parse(
    call('bluetoothNames'),
  ).map((text: string) => {
    const names = new M();
    for (const each of text.split(' ')) {
      const at = each.indexOf(':');
      names.set(each.slice(0, at), parseInt(each.slice(at + 1), 16));
    }
    return names;
  });
  /** A `(DOMString or unsigned long)` converted. */
  const nameOf = (value: Any): Any =>
    typeof value === 'number' ? value >>> 0 : `${value}`;
  /** The UUID of a name (Web Bluetooth 7.1, "resolve a UUID name"). */
  const resolve = (name: Any, names: Any, kind: string): string => {
    if (typeof name === 'number') return canonical(name);
    if (
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        name,
      )
    ) {
      return name;
    }
    const alias = names.get(name);
    if (alias !== undefined) return canonical(alias);
    throw new TypeError(
      `Invalid ${kind} name: '${name}'. It must be a valid UUID alias (e.g. 0x1234), UUID (lowercase hex characters e.g. '00001234-0000-1000-8000-00805f9b34fb'), or recognized standard name from https://www.bluetooth.com/specifications/assigned-numbers/.`,
    );
  };
  class BluetoothUUID {
    constructor() {
      illegal();
    }
    static getService(name: Any): string {
      required(arguments.length);
      return resolve(nameOf(name), SERVICES, 'Service');
    }
    static getCharacteristic(name: Any): string {
      required(arguments.length);
      return resolve(nameOf(name), CHARACTERISTICS, 'Characteristic');
    }
    static getDescriptor(name: Any): string {
      required(arguments.length);
      return resolve(nameOf(name), DESCRIPTORS, 'Descriptor');
    }
    static canonicalUUID(alias: Any): string {
      required(arguments.length);
      return canonical(inRange(alias, 32));
    }
  }

  // --- the calls -------------------------------------------------------------

  /** Each `navigator.bluetooth` made, to tell of what happens. */
  const owners: Any[] = [];
  const calls = new M();
  let ids = 0;
  const idOfDoc = (owner: Any): Any => {
    const doc = docOf(owner.nav);
    return doc === undefined ? undefined : D.docId(doc);
  };

  /** Why a document may not use any of this, or null. */
  const refusal = (nav: Any): string | null => {
    const doc = docOf(nav);
    const id = (doc === undefined ? undefined : D.docId(doc)) ?? null;
    // a page that is itself of no origin has nobody's devices
    if (
      call('navigatorApi', 'topLevel', id) === true &&
      call('originOfDocument', id) === 'null'
    ) {
      return 'Access to the Web Bluetooth API is denied from contexts where the top-level document has an opaque origin.';
    }
    return D.allowed('bluetooth', doc)
      ? null
      : 'Access to the feature "bluetooth" is disallowed by permissions policy.';
  };
  const checkActive = (nav: Any): void => {
    if (D.active(docOf(nav))) return;
    throw new DOMException(
      'The document is not fully active.',
      'InvalidStateError',
    );
  };
  const checkAllowed = (nav: Any, method: string): void => {
    checkActive(nav);
    const why = refusal(nav);
    if (why) {
      throw new DOMException(
        `Failed to execute '${method}' on 'Bluetooth': ${why}`,
        'SecurityError',
      );
    }
  };

  const tell = (owner: Any, what: string, id: number, args: Any): void => {
    call('bluetooth', what, id, D.stringify({ ...args, doc: idOfDoc(owner) }));
  };
  /** A call of the host's, answered at `__bluetooth`. */
  const ask = (owner: Any, what: string, args: Any): Any =>
    new P((go: Any, fail: Any) => {
      const id = ++ids;
      calls.set(id, { go, fail });
      tell(owner, what, id, args);
    });

  // --- what a request asks for -----------------------------------------------

  const WHERE = "Failed to execute 'requestDevice' on 'Bluetooth': ";
  const wrong = (why: string): never => {
    throw new TypeError(WHERE + why);
  };

  /** A filter converted, its members in the order of their names. */
  const filterOf = (value: Any): Any => {
    const f = dictionary(value, 'BluetoothLEScanFilterInit');
    const out: Any = {};
    const member = (name: string, convert: (v: Any) => Any): void => {
      const v = f[name];
      if (v !== undefined) out[name] = convert(v);
    };
    member('manufacturerData', (list) =>
      sequenceOf(list, (each) => {
        const d = dictionary(each, 'BluetoothManufacturerDataFilterInit');
        const dataPrefix = d.dataPrefix;
        const prefix =
          dataPrefix === undefined ? undefined : copyOf(dataPrefix);
        const mask = d.mask;
        const bits = mask === undefined ? undefined : copyOf(mask);
        const company = d.companyIdentifier;
        if (company === undefined) {
          wrong("required member 'companyIdentifier' is undefined.");
        }
        return {
          companyIdentifier: inRange(company, 16),
          dataPrefix: prefix,
          mask: bits,
        };
      }),
    );
    member('name', (v) => `${v}`);
    member('namePrefix', (v) => `${v}`);
    member('services', (list) => sequenceOf(list, nameOf));
    return out;
  };

  /** How long a string is as UTF-8. */
  const bytesIn = (text: string): number => {
    let n = 0;
    for (const c of text) {
      const code = c.codePointAt(0)!;
      n += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    }
    return n;
  };
  const service = (name: Any): string => resolve(name, SERVICES, 'Service');

  /** A filter made canonical (Web Bluetooth 4, "canonicalizing" a
   *  `BluetoothLEScanFilterInit`), its bytes as they cross. */
  const canonicalFilter = (f: Any): Any => {
    if (!Object.keys(f).length) {
      wrong(
        "A filter must restrict the devices in some way: one of 'services', 'name', 'namePrefix' or 'manufacturerData'.",
      );
    }
    const out: Any = {};
    if (f.services) {
      if (!f.services.length) {
        wrong("'services', if present, must contain at least one service.");
      }
      out.services = f.services.map(service);
    }
    for (const key of ['name', 'namePrefix']) {
      if (f[key] === undefined) continue;
      if (bytesIn(f[key]) > 248) {
        wrong("A device name can't be longer than 248 bytes.");
      }
      out[key] = f[key];
    }
    if (f.namePrefix === '') {
      wrong("'namePrefix', if present, must be non-empty.");
    }
    if (f.manufacturerData) {
      if (!f.manufacturerData.length) {
        wrong("'manufacturerData', if present, must be non-empty.");
      }
      const seen = new S();
      out.manufacturerData = f.manufacturerData.map((m: Any) => {
        if (seen.has(m.companyIdentifier)) {
          wrong("'companyIdentifier' must be unique.");
        }
        seen.add(m.companyIdentifier);
        if (m.dataPrefix && !m.dataPrefix.length) {
          wrong("'dataPrefix', if present, must be non-empty.");
        }
        if (m.mask && m.mask.length !== (m.dataPrefix?.length ?? 0)) {
          wrong("'mask' size must be equal to 'dataPrefix' size.");
        }
        return {
          companyIdentifier: m.companyIdentifier,
          dataPrefix: m.dataPrefix && D.base64OfBytes(m.dataPrefix),
          mask: m.mask && D.base64OfBytes(m.mask),
        };
      });
    }
    return out;
  };

  // --- a device --------------------------------------------------------------

  /** The `BluetoothDevice` of a navigator's for a device, the same every
   *  time. */
  const deviceOf = (owner: Any, described: Any): Any => {
    let s = owner.devices.get(described.d);
    if (!s) {
      s = {
        kind: 'device',
        owner,
        d: described.d,
        name: described.name,
        gatt: null,
        connected: false,
        /** Which connection it is of this device's, as the host is told. */
        c: 0,
        /** What waits for the one on its way. */
        waiting: [],
        mtu: 23,
      };
      make(BluetoothDevice, s);
      s.gatt = make(BluetoothRemoteGATTServer, { kind: 'gatt', device: s });
      owner.devices.set(described.d, s);
    }
    s.name = described.name;
    return s.self;
  };

  /** A connection gone, with the event that says so (Web Bluetooth 5.2.3,
   *  "clean up the disconnected device"). */
  const disconnected = (s: Any): void => {
    s.connected = false;
    D.fireAt(
      [s.self, s.owner.self],
      new Event('gattserverdisconnected', { bubbles: true }),
    );
  };

  /** A page's letting go of a connection, one on its way too. */
  const letGo = (s: Any): void => {
    if (!s.connected && !s.waiting.length) return;
    tell(s.owner, 'disconnect', 0, { d: s.d });
    for (const { fail } of s.waiting.splice(0)) {
      fail(new DOMException('The connection was let go of.', 'AbortError'));
    }
    if (s.connected) disconnected(s);
  };

  class BluetoothDevice extends EventTarget {
    constructor() {
      illegal();
      super();
    }
    get id(): string {
      return slot(this, 'device').d;
    }
    get name(): string | null {
      return slot(this, 'device').name;
    }
    get gatt(): Any {
      return slot(this, 'device').gatt;
    }
    get watchingAdvertisements(): boolean {
      slot(this, 'device');
      return false;
    }
    forget(): Any {
      return rejecting(() => {
        const s = slot(this, 'device');
        checkActive(s.owner.nav);
        letGo(s);
        return ask(s.owner, 'forget', { d: s.d }).then(() => undefined);
      });
    }
    watchAdvertisements(): Any {
      return rejecting(() => {
        slot(this, 'device');
        throw new DOMException(
          'Watching advertisements is not supported.',
          'NotSupportedError',
        );
      });
    }
  }

  class BluetoothRemoteGATTServer extends EventTarget {
    constructor() {
      illegal();
      super();
    }
    get device(): Any {
      return slot(this, 'gatt').device.self;
    }
    get connected(): boolean {
      return slot(this, 'gatt').device.connected;
    }
    /** What one write without a response carries: the ATT_MTU less the
     *  command's header. */
    get maxWriteWithoutResponseSize(): number {
      return slot(this, 'gatt').device.mtu - 3;
    }
    connect(): Any {
      return rejecting(() => {
        const s = slot(this, 'gatt').device;
        checkActive(s.owner.nav);
        if (s.connected) return P.resolve(this);
        return new P((go: Any, fail: Any) => {
          s.waiting.push({ go, fail });
          if (s.waiting.length > 1) return;
          const c = ++s.c;
          s.mtu = 23;
          const settle = (how: (w: Any) => void): void => {
            // one let go of has told its page already
            if (s.c === c) s.waiting.splice(0).forEach(how);
          };
          ask(s.owner, 'connect', { d: s.d, c }).then(
            () => {
              if (s.c !== c || !s.waiting.length) return;
              s.connected = true;
              settle((w) => w.go(s.gatt));
            },
            (error: Any) => settle((w) => w.fail(error)),
          );
        });
      });
    }
    disconnect(): void {
      letGo(slot(this, 'gatt').device);
    }
  }

  // --- navigator.bluetooth ---------------------------------------------------

  class Bluetooth extends EventTarget {
    constructor() {
      illegal();
      super();
    }
    get referringDevice(): null {
      slot(this, 'bluetooth');
      return null;
    }
    getAvailability(): Any {
      return rejecting(() => {
        const owner = slot(this, 'bluetooth');
        checkActive(owner.nav);
        return refusal(owner.nav)
          ? P.resolve(false)
          : ask(owner, 'availability', {});
      });
    }
    getDevices(): Any {
      return rejecting(() => {
        const owner = slot(this, 'bluetooth');
        checkAllowed(owner.nav, 'getDevices');
        return ask(owner, 'devices', {}).then((list: Any[]) =>
          list.map((d) => deviceOf(owner, d)),
        );
      });
    }
    // no argument is required, whose every member is not
    requestDevice(...args: Any[]): Any {
      return rejecting(() => {
        const owner = slot(this, 'bluetooth');
        const o = dictionary(args[0], 'RequestDeviceOptions');
        const all = !!o.acceptAllDevices;
        const list = (v: Any): Any =>
          v === undefined ? undefined : sequenceOf(v, filterOf);
        const excluded = list(o.exclusionFilters);
        const filters = list(o.filters);
        const optional = o.optionalServices;
        const services =
          optional === undefined ? [] : sequenceOf(optional, nameOf);
        checkAllowed(owner.nav, 'requestDevice');
        if (!D.hasTransientActivation()) {
          throw new DOMException(
            `${WHERE}Must be handling a user gesture to show a permission request.`,
            'SecurityError',
          );
        }
        if (excluded && !filters) {
          wrong(
            "'filters' member must be present if 'exclusionFilters' is present.",
          );
        }
        if (!!filters === all) {
          wrong(
            "Either 'filters' should be present or 'acceptAllDevices' should be true, but not both.",
          );
        }
        if (filters && !filters.length) {
          wrong("'filters' member must be non-empty to find any devices.");
        }
        if (excluded && !excluded.length) {
          wrong(
            "'exclusionFilters' member must be non-empty to exclude any device.",
          );
        }
        return ask(owner, 'request', {
          filters: filters?.map(canonicalFilter),
          exclusionFilters: excluded?.map(canonicalFilter),
          optionalServices: services.map(service),
        }).then((described: Any) => deviceOf(owner, described));
      });
    }
  }

  const classes: Record<string, Any> = {
    Bluetooth,
    BluetoothDevice,
    BluetoothRemoteGATTServer,
    BluetoothUUID,
  };
  for (const Kind of [Bluetooth, BluetoothDevice]) {
    for (const type of [
      'advertisementreceived',
      'gattserverdisconnected',
      'characteristicvaluechanged',
      'serviceadded',
      'servicechanged',
      'serviceremoved',
    ]) {
      D.handlerProperty(Kind.prototype, type);
    }
  }
  D.handlerProperty(Bluetooth.prototype, 'availabilitychanged');
  D.handlerProperty(
    BluetoothRemoteGATTServer.prototype,
    'maxwritewithoutresponsesizechanged',
  );
  for (const name of Object.keys(classes)) {
    const Kind = classes[name];
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
    for (const on of [Kind, Kind.prototype]) {
      for (const key of Object.getOwnPropertyNames(on)) {
        const d = Object.getOwnPropertyDescriptor(on, key)!;
        if (
          key !== 'constructor' &&
          key !== 'prototype' &&
          typeof d.value === 'function'
        ) {
          Object.defineProperty(on, key, { ...d, enumerable: true });
        }
      }
    }
    D.idlAttributes(Kind);
  }

  const made = new WeakMap<object, Any>();
  return {
    classes,
    bluetooth(nav: Any): Any {
      let owner = made.get(nav);
      if (!owner) {
        owner = { kind: 'bluetooth', nav, devices: new M() };
        make(Bluetooth, owner);
        made.set(nav, owner);
        owners.push(owner);
        // an adapter that comes or goes is told from a page's first touch
        tell(owner, 'watch', 0, {});
      }
      return owner.self;
    },
    told(message: Any): void {
      if (message.event === 'availability') {
        for (const owner of owners) {
          if (!D.active(docOf(owner.nav))) continue;
          D.fireAt([owner.self], new Event('availabilitychanged'));
        }
        return;
      }
      if (message.event) {
        const owner = owners.find(
          (each) => `${idOfDoc(each) ?? ''}` === message.doc,
        );
        const s = owner?.devices.get(message.d);
        if (!s || s.c !== message.c) return;
        if (message.event === 'mtu') {
          if (s.mtu === message.mtu) return;
          s.mtu = message.mtu;
          if (s.connected) {
            D.fireAt([s.gatt], new Event('maxwritewithoutresponsesizechanged'));
          }
        } else if (s.connected) disconnected(s);
        return;
      }
      const pending = calls.get(message.id);
      if (!pending) return;
      calls.delete(message.id);
      if (message.error) {
        pending.fail(new DOMException(message.message, message.error));
      } else pending.go(message.value);
    },
  };
}
