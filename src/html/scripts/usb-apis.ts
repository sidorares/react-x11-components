// WebUSB (WICG) in a page: `navigator.usb` and the interfaces of a device, in a
// window and a dedicated worker of a secure context, behind the `usb` policy
// feature.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and is run
// the first time a page touches any of it (`lateInterfaces` there).
//
// The devices are the host's (`HtmlDevices.usb`), and so is every decision
// about them: which a page may see, what a filter matches, the state a call
// needs, the protected interface classes and the security keys no page sees
// (`usb.ts`). What is here converts the arguments as Web IDL does, makes the
// checks whose error a page should see at once, and shows what the host says a
// device's state is. A call crosses as the `usb` op's text and is answered by
// the `__usb` entry.

/** What `installDom` hands this. */
export interface UsbApiDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  /** The runtime's own, as a page may have put another in its place by the
   *  time it touches any of this. */
  Promise: unknown;
  Map: unknown;
  Uint8Array: unknown;
  DataView: unknown;
  isView: unknown;
  stringify: unknown;
  idlAttributes(Interface: unknown): void;
  handlerProperty(proto: unknown, type: string): void;
  fire(target: unknown, event: unknown): void;
  /** The document a navigator is that of, or undefined for what is none. */
  docOf(navigator: unknown): unknown;
  active(doc: unknown): boolean;
  allowed(feature: string, doc: unknown, quiet?: boolean): boolean;
  /** The number the host knows a document by, or undefined for the realm's
   *  own. */
  docId(doc: unknown): number | undefined;
  hasTransientActivation(): boolean;
  bytesOfBase64(text: string): Uint8Array;
  base64OfBytes(bytes: Uint8Array): string;
  /** A dedicated worker's global, which has no `requestDevice()`. */
  worker: boolean;
}

export interface UsbApiInternals {
  classes: Record<string, unknown>;
  /** `navigator.usb` of a navigator. */
  usb(navigator: unknown): unknown;
  /** What the host says, at the `__usb` entry. */
  told(message: unknown): void;
}

export function installUsbApis(deps: UsbApiDeps): UsbApiInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const call: Any = D.call;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const DOMException: Any = D.DOMException;
  const idlAttributes: Any = D.idlAttributes;
  const handlerProperty: Any = D.handlerProperty;
  const docOf: Any = D.docOf;
  const P: Any = D.Promise;
  const M: Any = D.Map;
  const U8: Any = D.Uint8Array;
  const DV: Any = D.DataView;
  const isView: Any = D.isView;
  const stringify: Any = D.stringify;
  const freeze: Any = Object.freeze;
  const tagOf: Any = Object.prototype.toString;
  const classes: Record<string, Any> = {};
  /** The most one transfer moves, as `usb.ts` has it: more is not sent. */
  const MOST = 32 * 1024 * 1024;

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
  const make = (fn: () => Any): Any => {
    making = true;
    try {
      return fn();
    } finally {
      making = false;
    }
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
  const required = (given: number, needed: number, what: string): void => {
    if (given < needed) {
      throw new TypeError(
        `Failed to execute '${what}': ${needed} argument${needed > 1 ? 's' : ''} required, but only ${given} present.`,
      );
    }
  };
  /** An unsigned integer of `bits`, `[EnforceRange]` where `enforce`. */
  const unsigned = (value: Any, bits: number, enforce = false): number => {
    let n = Number(value);
    const max = 2 ** bits;
    if (enforce) {
      n = Math.trunc(n);
      if (!Number.isFinite(n) || n < 0 || n >= max) {
        throw new TypeError(`Value is outside of the range of an integer.`);
      }
      return n;
    }
    if (!Number.isFinite(n)) return 0;
    n = Math.trunc(n) % max;
    return n < 0 ? n + max : n;
  };
  const enumeration = (value: Any, allowed: string[], type: string): string => {
    const text = `${value}`;
    if (!allowed.includes(text)) {
      throw new TypeError(
        `The provided value '${text}' is not a valid enum value of type ${type}.`,
      );
    }
    return text;
  };
  /** A copy of a `BufferSource`'s bytes: none of a detached buffer's. */
  const copyOf = (source: Any): Uint8Array => {
    let buffer: Any;
    let offset = 0;
    let length: number;
    if (isView(source)) {
      ({ buffer, byteOffset: offset, byteLength: length } = source);
    } else if (tagOf.call(source) === '[object ArrayBuffer]') {
      buffer = source;
      length = source.byteLength;
    } else {
      throw new TypeError(
        "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
      );
    }
    if (!length) return new U8(0);
    const copy = new U8(length);
    copy.set(new U8(buffer, offset, length));
    return copy;
  };

  // --- the calls -------------------------------------------------------------

  /** Each `navigator.usb` made, to tell of what comes and goes. */
  const usbs: Any[] = [];
  const calls = new M();
  let ids = 0;

  /** The checks every call makes before the host's. */
  const usbAllowed = (nav: Any): Any => {
    const doc = docOf(nav);
    if (doc && !D.active(doc)) {
      throw new DOMException(
        'The document is not fully active.',
        'InvalidStateError',
      );
    }
    // a page that is itself of no origin has nobody's devices, where a
    // sandboxed frame has its page's to go by
    const id = doc === undefined ? undefined : D.docId(doc);
    const opaque =
      doc &&
      call('navigatorApi', 'topLevel', id ?? null) === true &&
      call('originOfDocument', id ?? null) === 'null';
    if (opaque || !D.allowed('usb', doc)) {
      throw new DOMException(
        opaque
          ? 'Access to the WebUSB API is denied from contexts where the top-level document has an opaque origin.'
          : 'Access to the feature "usb" is disallowed by permissions policy.',
        'SecurityError',
      );
    }
    return doc;
  };

  /** A call of the host's, answered at `__usb`. */
  const ask = (
    owner: Any,
    what: string,
    args: Any,
    device: Any = null,
    made: (value: Any) => Any = () => undefined,
    answered: () => void = () => {},
  ): Any =>
    new P((resolve: Any, reject: Any) => {
      const id = ++ids;
      calls.set(id, { owner, device, resolve, reject, made, answered });
      const doc = docOf(owner.nav);
      call(
        'usb',
        what,
        id,
        stringify({
          ...args,
          doc: doc === undefined ? undefined : D.docId(doc),
        }),
      );
    });

  // --- what a device is ------------------------------------------------------

  const apply = (device: Any, state: Any): void => {
    if (device && state) slots.get(device)!.state = state;
  };

  /** The `USBDevice` of a navigator's for a device, the same every time. */
  const deviceOf = (owner: Any, described: Any): Any => {
    const key = described.d;
    let device = owner.devices.get(key);
    if (!device) {
      device = make(() => new USBDevice());
      slots.set(device, {
        kind: 'device',
        self: device,
        owner,
        info: described,
        state: described.state,
        configurations: null,
        // the calls that change its state, and its interfaces', still to be
        // answered
        changing: false,
        interfaces: new Set(),
      });
      owner.devices.set(key, device);
    }
    apply(device, described.state);
    return device;
  };

  const configurationsOf = (s: Any): Any =>
    (s.configurations ??= freeze(
      s.info.configurations.map(
        (c: Any) => new USBConfiguration(s.self, c.configurationValue),
      ),
    ));

  /** Whether a call has to wait for another: one that changes a device's
   *  state turns every other away until it is answered, and one that changes
   *  an interface's turns away those of that interface and of the device.
   *  The host has it too, but only here is the order a page called in known,
   *  where a worker's calls cross a thread one at a time. Answers what to do
   *  once the call is answered. */
  const DEVICE_CHANGES = [
    'open',
    'close',
    'forget',
    'selectConfiguration',
    'reset',
  ];
  const INTERFACE_CHANGES = ['claim', 'release', 'alternate'];
  const changes = (s: Any, what: string, given: Any): (() => void) => {
    const nothing = (): void => {};
    // one that is gone says so before anything else
    if (s.state.gone) return nothing;
    const busy = (): never => {
      throw new DOMException(
        'An operation that changes the device state is in progress.',
        'InvalidStateError',
      );
    };
    if (s.changing) busy();
    if (DEVICE_CHANGES.includes(what)) {
      if (s.interfaces.size) busy();
      s.changing = true;
      return () => {
        s.changing = false;
      };
    }
    if (INTERFACE_CHANGES.includes(what)) {
      // that there is no such interface comes first
      const config = s.info.configurations.find(
        (c: Any) => c.configurationValue === s.state.configuration,
      );
      const there = config?.interfaces.some(
        (i: Any) => i.interfaceNumber === given.n,
      );
      if (!there) return nothing;
      if (s.interfaces.has(given.n)) busy();
      s.interfaces.add(given.n);
      return () => {
        s.interfaces.delete(given.n);
      };
    }
    if (
      (what === 'controlIn' || what === 'controlOut') &&
      given.setup.recipient === 'interface' &&
      s.interfaces.has(given.setup.index & 0xff)
    ) {
      busy();
    }
    return nothing;
  };

  /** A device's call: its arguments, and what becomes of its answer. */
  const onDevice = (
    self: Any,
    what: string,
    args: () => Any,
    made?: (value: Any, given: Any) => Any,
  ): Any =>
    rejecting(() => {
      const s = slot(self, 'device');
      const given = args();
      const answered = changes(s, what, given);
      return ask(
        s.owner,
        what,
        { d: s.info.d, ...given },
        self,
        made && ((value: Any) => made(value, given)),
        answered,
      );
    });

  const viewOf = (bytes: Uint8Array): Any =>
    new DV(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const inResult = (v: Any): Any =>
    new USBInTransferResult(
      v.status,
      v.data === null ? null : viewOf(D.bytesOfBase64(v.data)),
    );
  const outResult = (v: Any): Any =>
    new USBOutTransferResult(v.status, v.bytesWritten);

  /** A control transfer's setup, whose members are all required, read in the
   *  order of their names. */
  const setupOf = (value: Any): Any => {
    const d = dictionary(value, 'USBControlTransferParameters');
    const member = (name: string, convert: (v: Any) => Any): Any => {
      const v = d[name];
      if (v === undefined) {
        throw new TypeError(
          `Failed to read the '${name}' property from 'USBControlTransferParameters': Required member is undefined.`,
        );
      }
      return convert(v);
    };
    const index = member('index', (v) => unsigned(v, 16));
    const recipient = member('recipient', (v) =>
      enumeration(
        v,
        ['device', 'interface', 'endpoint', 'other'],
        'USBRecipient',
      ),
    );
    const request = member('request', (v) => unsigned(v, 8));
    const requestType = member('requestType', (v) =>
      enumeration(v, ['standard', 'class', 'vendor'], 'USBRequestType'),
    );
    return {
      index,
      recipient,
      request,
      requestType,
      value: member('value', (v) => unsigned(v, 16)),
    };
  };

  /** The data of an out transfer: what is too much is not sent, only how
   *  much there was. */
  const dataArgs = (bytes: Uint8Array): Any =>
    bytes.length > MOST
      ? { length: bytes.length }
      : { data: D.base64OfBytes(bytes) };

  const lengthsOf = (value: Any): number[] =>
    sequenceOf(value, (v) => unsigned(v, 32, true));

  const directionOf = (value: Any): string =>
    enumeration(value, ['in', 'out'], 'USBDirection');

  class USBDevice {
    constructor() {
      illegal();
    }
    get usbVersionMajor(): number {
      return slot(this, 'device').info.usbVersionMajor;
    }
    get usbVersionMinor(): number {
      return slot(this, 'device').info.usbVersionMinor;
    }
    get usbVersionSubminor(): number {
      return slot(this, 'device').info.usbVersionSubminor;
    }
    get deviceClass(): number {
      return slot(this, 'device').info.deviceClass;
    }
    get deviceSubclass(): number {
      return slot(this, 'device').info.deviceSubclass;
    }
    get deviceProtocol(): number {
      return slot(this, 'device').info.deviceProtocol;
    }
    get vendorId(): number {
      return slot(this, 'device').info.vendorId;
    }
    get productId(): number {
      return slot(this, 'device').info.productId;
    }
    get deviceVersionMajor(): number {
      return slot(this, 'device').info.deviceVersionMajor;
    }
    get deviceVersionMinor(): number {
      return slot(this, 'device').info.deviceVersionMinor;
    }
    get deviceVersionSubminor(): number {
      return slot(this, 'device').info.deviceVersionSubminor;
    }
    get manufacturerName(): string | null {
      return slot(this, 'device').info.manufacturerName;
    }
    get productName(): string | null {
      return slot(this, 'device').info.productName;
    }
    get serialNumber(): string | null {
      return slot(this, 'device').info.serialNumber;
    }
    get configuration(): Any {
      const s = slot(this, 'device');
      const at = s.state.configuration;
      return (
        configurationsOf(s).find((c: Any) => c.configurationValue === at) ??
        null
      );
    }
    get configurations(): Any {
      return configurationsOf(slot(this, 'device'));
    }
    get opened(): boolean {
      return slot(this, 'device').state.opened;
    }
    open(): Any {
      return onDevice(this, 'open', () => ({}));
    }
    close(): Any {
      return onDevice(this, 'close', () => ({}));
    }
    forget(): Any {
      return onDevice(this, 'forget', () => ({}));
    }
    selectConfiguration(configurationValue: Any): Any {
      const count = arguments.length;
      return onDevice(this, 'selectConfiguration', () => {
        required(count, 1, 'selectConfiguration');
        return { value: unsigned(configurationValue, 8) };
      });
    }
    claimInterface(interfaceNumber: Any): Any {
      const count = arguments.length;
      return onDevice(this, 'claim', () => {
        required(count, 1, 'claimInterface');
        return { n: unsigned(interfaceNumber, 8) };
      });
    }
    releaseInterface(interfaceNumber: Any): Any {
      const count = arguments.length;
      return onDevice(this, 'release', () => {
        required(count, 1, 'releaseInterface');
        return { n: unsigned(interfaceNumber, 8) };
      });
    }
    selectAlternateInterface(interfaceNumber: Any, alternateSetting: Any): Any {
      const count = arguments.length;
      return onDevice(this, 'alternate', () => {
        required(count, 2, 'selectAlternateInterface');
        return {
          n: unsigned(interfaceNumber, 8),
          alternate: unsigned(alternateSetting, 8),
        };
      });
    }
    controlTransferIn(setup: Any, length: Any): Any {
      const count = arguments.length;
      return onDevice(
        this,
        'controlIn',
        () => {
          required(count, 2, 'controlTransferIn');
          return {
            setup: setupOf(setup),
            length: unsigned(length, 16, true),
          };
        },
        inResult,
      );
    }
    controlTransferOut(setup: Any, data: Any = undefined): Any {
      const count = arguments.length;
      return onDevice(
        this,
        'controlOut',
        () => {
          required(count, 1, 'controlTransferOut');
          const s = setupOf(setup);
          const bytes = data === undefined ? new U8(0) : copyOf(data);
          return { setup: s, ...dataArgs(bytes) };
        },
        outResult,
      );
    }
    clearHalt(direction: Any, endpointNumber: Any): Any {
      const count = arguments.length;
      return onDevice(this, 'clearHalt', () => {
        required(count, 2, 'clearHalt');
        return {
          direction: directionOf(direction),
          endpoint: unsigned(endpointNumber, 8),
        };
      });
    }
    transferIn(endpointNumber: Any, length: Any): Any {
      const count = arguments.length;
      return onDevice(
        this,
        'transferIn',
        () => {
          required(count, 2, 'transferIn');
          return {
            endpoint: unsigned(endpointNumber, 8),
            length: unsigned(length, 32, true),
          };
        },
        inResult,
      );
    }
    transferOut(endpointNumber: Any, data: Any): Any {
      const count = arguments.length;
      return onDevice(
        this,
        'transferOut',
        () => {
          required(count, 2, 'transferOut');
          const endpoint = unsigned(endpointNumber, 8);
          return { endpoint, ...dataArgs(copyOf(data)) };
        },
        outResult,
      );
    }
    isochronousTransferIn(endpointNumber: Any, packetLengths: Any): Any {
      const count = arguments.length;
      return onDevice(
        this,
        'isoIn',
        () => {
          required(count, 2, 'isochronousTransferIn');
          return {
            endpoint: unsigned(endpointNumber, 8),
            packetLengths: lengthsOf(packetLengths),
          };
        },
        (v: Any, given: Any) => {
          const bytes = D.bytesOfBase64(v.data);
          let at = 0;
          const packets = v.packets.map((p: Any, i: number) => {
            const view = new DV(bytes.buffer, bytes.byteOffset + at, p.length);
            at += given.packetLengths[i];
            return new USBIsochronousInTransferPacket(p.status, view);
          });
          return new USBIsochronousInTransferResult(packets, viewOf(bytes));
        },
      );
    }
    isochronousTransferOut(
      endpointNumber: Any,
      data: Any,
      packetLengths: Any,
    ): Any {
      const count = arguments.length;
      return onDevice(
        this,
        'isoOut',
        () => {
          required(count, 3, 'isochronousTransferOut');
          const endpoint = unsigned(endpointNumber, 8);
          const bytes = copyOf(data);
          return {
            endpoint,
            packetLengths: lengthsOf(packetLengths),
            ...dataArgs(bytes),
          };
        },
        (v: Any) =>
          new USBIsochronousOutTransferResult(
            v.packets.map(
              (p: Any) =>
                new USBIsochronousOutTransferPacket(p.status, p.bytesWritten),
            ),
          ),
      );
    }
    reset(): Any {
      return onDevice(this, 'reset', () => ({}));
    }
  }

  // --- the parts of a device -------------------------------------------------

  /** An interface of a `required` count of arguments whose attributes are its
   *  slot's, made by `read`. */
  const valueInterface = (
    name: string,
    attributes: string[],
    needed: number,
    read: (...args: Any[]) => Any,
  ): Any => {
    const Kind: Any = {
      [name]: class {
        constructor(...args: Any[]) {
          required(args.length, needed, name);
          slots.set(this, { ...read(...args), kind: name, self: this });
        }
      },
    }[name];
    Object.defineProperty(Kind, 'length', { value: needed });
    for (const key of attributes) {
      const own = {
        get [key](): Any {
          return slot(this, name)[key];
        },
      };
      Object.defineProperty(
        Kind.prototype,
        key,
        Object.getOwnPropertyDescriptor(own, key)!,
      );
    }
    classes[name] = Kind;
    return Kind;
  };

  const brand = (value: Any, kind: string, name: string): Any => {
    const s = slots.get(value);
    if (!s || s.kind !== kind) {
      throw new TypeError(`The provided value is not of type '${name}'.`);
    }
    return s;
  };

  /** A getter over a part's slot that makes its value once. */
  const lazy = (Kind: Any, name: string, key: string, of: (s: Any) => Any) => {
    const own = {
      get [key](): Any {
        const s = slot(this, name);
        return of(s);
      },
    };
    Object.defineProperty(
      Kind.prototype,
      key,
      Object.getOwnPropertyDescriptor(own, key)!,
    );
  };

  const USBConfiguration: Any = valueInterface(
    'USBConfiguration',
    ['configurationValue', 'configurationName'],
    2,
    (device: Any, configurationValue: Any) => {
      const s = brand(device, 'device', 'USBDevice');
      const value = unsigned(configurationValue, 8);
      const info = s.info.configurations.find(
        (c: Any) => c.configurationValue === value,
      );
      if (!info) {
        throw new RangeError('The configuration value provided is not valid.');
      }
      return {
        device,
        info,
        configurationValue: value,
        configurationName: info.configurationName,
      };
    },
  );
  lazy(USBConfiguration, 'USBConfiguration', 'interfaces', (s) => {
    s.interfaces ??= freeze(
      s.info.interfaces.map(
        (i: Any) => new USBInterface(s.self, i.interfaceNumber),
      ),
    );
    return s.interfaces;
  });

  const USBInterface: Any = valueInterface(
    'USBInterface',
    ['interfaceNumber'],
    2,
    (configuration: Any, interfaceNumber: Any) => {
      const s = brand(configuration, 'USBConfiguration', 'USBConfiguration');
      const number = unsigned(interfaceNumber, 8);
      const info = s.info.interfaces.find(
        (i: Any) => i.interfaceNumber === number,
      );
      if (!info) {
        throw new RangeError('The interface number provided is not valid.');
      }
      return { configuration: s, info, interfaceNumber: number };
    },
  );
  const stateOfInterface = (s: Any): { claimed: boolean; at: number } => {
    const config = s.configuration;
    const device = slots.get(config.device)!;
    const state = device.state;
    const active = state.configuration === config.configurationValue;
    const n = s.interfaceNumber;
    const at = active
      ? state.alternates.find((a: Any) => a[0] === n)?.[1]
      : undefined;
    return { claimed: active && state.claimed.includes(n), at: at ?? 0 };
  };
  lazy(USBInterface, 'USBInterface', 'alternates', (s) => {
    s.alternates ??= freeze(
      s.info.alternates.map(
        (a: Any) => new USBAlternateInterface(s.self, a.alternateSetting),
      ),
    );
    return s.alternates;
  });
  lazy(USBInterface, 'USBInterface', 'alternate', (s) => {
    const { at } = stateOfInterface(s);
    const all: Any[] = s.self.alternates;
    return all.find((a) => a.alternateSetting === at) ?? all[0];
  });
  lazy(USBInterface, 'USBInterface', 'claimed', (s) => {
    return stateOfInterface(s).claimed;
  });

  const USBAlternateInterface: Any = valueInterface(
    'USBAlternateInterface',
    [
      'alternateSetting',
      'interfaceClass',
      'interfaceSubclass',
      'interfaceProtocol',
      'interfaceName',
    ],
    2,
    (deviceInterface: Any, alternateSetting: Any) => {
      const s = brand(deviceInterface, 'USBInterface', 'USBInterface');
      const setting = unsigned(alternateSetting, 8);
      const info = s.info.alternates.find(
        (a: Any) => a.alternateSetting === setting,
      );
      if (!info) {
        throw new RangeError('The alternate setting provided is not valid.');
      }
      return {
        info,
        alternateSetting: setting,
        interfaceClass: info.interfaceClass,
        interfaceSubclass: info.interfaceSubclass,
        interfaceProtocol: info.interfaceProtocol,
        interfaceName: info.interfaceName,
      };
    },
  );
  lazy(USBAlternateInterface, 'USBAlternateInterface', 'endpoints', (s) => {
    s.endpoints ??= freeze(
      s.info.endpoints.map(
        (e: Any) => new USBEndpoint(s.self, e.endpointNumber, e.direction),
      ),
    );
    return s.endpoints;
  });

  const USBEndpoint: Any = valueInterface(
    'USBEndpoint',
    ['endpointNumber', 'direction', 'type', 'packetSize'],
    3,
    (alternate: Any, endpointNumber: Any, direction: Any) => {
      const s = brand(
        alternate,
        'USBAlternateInterface',
        'USBAlternateInterface',
      );
      const number = unsigned(endpointNumber, 8);
      const way = directionOf(direction);
      const info = s.info.endpoints.find(
        (e: Any) => e.endpointNumber === number && e.direction === way,
      );
      if (!info) {
        throw new RangeError('The endpoint provided is not valid.');
      }
      return {
        endpointNumber: number,
        direction: way,
        type: info.type,
        packetSize: info.packetSize,
      };
    },
  );

  // --- what a transfer comes to ------------------------------------------------

  const status = (value: Any): string =>
    enumeration(value, ['ok', 'stall', 'babble'], 'USBTransferStatus');
  const viewOrNull = (value: Any): Any => {
    if (value === undefined || value === null) return null;
    if (tagOf.call(value) !== '[object DataView]') {
      throw new TypeError("The provided value is not of type 'DataView'.");
    }
    return value;
  };
  const received = (state: Any, data: Any): Any => ({
    status: status(state),
    data: viewOrNull(data),
  });
  const sent = (state: Any, bytesWritten: Any): Any => ({
    status: status(state),
    bytesWritten: Number(bytesWritten) >>> 0,
  });
  const packetsOf = (value: Any, Packet: Any): Any =>
    freeze(
      sequenceOf(value, (p) => {
        if (p instanceof Packet) return p;
        throw new TypeError(
          `The provided value is not of type '${Packet.name}'.`,
        );
      }),
    );
  const USBInTransferResult: Any = valueInterface(
    'USBInTransferResult',
    ['data', 'status'],
    1,
    received,
  );
  const USBOutTransferResult: Any = valueInterface(
    'USBOutTransferResult',
    ['bytesWritten', 'status'],
    1,
    sent,
  );
  const USBIsochronousInTransferPacket: Any = valueInterface(
    'USBIsochronousInTransferPacket',
    ['data', 'status'],
    1,
    received,
  );
  const USBIsochronousOutTransferPacket: Any = valueInterface(
    'USBIsochronousOutTransferPacket',
    ['bytesWritten', 'status'],
    1,
    sent,
  );
  const USBIsochronousInTransferResult: Any = valueInterface(
    'USBIsochronousInTransferResult',
    ['data', 'packets'],
    1,
    (packets, data) => ({
      packets: packetsOf(packets, USBIsochronousInTransferPacket),
      data: viewOrNull(data),
    }),
  );
  const USBIsochronousOutTransferResult: Any = valueInterface(
    'USBIsochronousOutTransferResult',
    ['packets'],
    1,
    (packets) => ({
      packets: packetsOf(packets, USBIsochronousOutTransferPacket),
    }),
  );

  class USBConnectionEvent extends Event {
    constructor(type: Any, init: Any) {
      required(arguments.length, 2, 'USBConnectionEvent');
      const d = dictionary(init, 'USBConnectionEventInit');
      const device = d.device;
      if (!(device instanceof USBDevice)) {
        throw new TypeError(
          "Failed to construct 'USBConnectionEvent': Failed to read the 'device' property from 'USBConnectionEventInit': Required member is undefined.",
        );
      }
      super(type, d);
      slots.set(this, { kind: 'connection', device });
    }
    get device(): Any {
      return slot(this, 'connection').device;
    }
  }

  // --- navigator.usb ---------------------------------------------------------

  class USB extends EventTarget {
    constructor() {
      illegal();
      super();
    }
    getDevices(): Any {
      return rejecting(() => {
        const owner = slot(this, 'usb');
        usbAllowed(owner.nav);
        return ask(owner, 'devices', {}, null, (list: Any[]) =>
          list.map((d) => deviceOf(owner, d)),
        );
      });
    }
    requestDevice(options: Any): Any {
      return rejecting(() => {
        const owner = slot(this, 'usb');
        const o = dictionary(options, 'USBDeviceRequestOptions');
        const filterOf = (value: Any): Any => {
          const f = dictionary(value, 'USBDeviceFilter');
          const out: Any = {};
          const member = (name: string, convert: (v: Any) => Any): void => {
            const v = f[name];
            if (v !== undefined) out[name] = convert(v);
          };
          member('classCode', (v) => unsigned(v, 8));
          member('productId', (v) => unsigned(v, 16));
          member('protocolCode', (v) => unsigned(v, 8));
          member('serialNumber', (v) => `${v}`);
          member('subclassCode', (v) => unsigned(v, 8));
          member('vendorId', (v) => unsigned(v, 16));
          return out;
        };
        const read = (list: Any): Any[] => sequenceOf(list, filterOf);
        const excluded = read(o.exclusionFilters ?? []);
        if (o.filters === undefined) {
          throw new TypeError(
            "Failed to execute 'requestDevice' on 'USB': required member filters is undefined.",
          );
        }
        const filters = read(o.filters);
        usbAllowed(owner.nav);
        if (!D.hasTransientActivation()) {
          throw new DOMException(
            "Failed to execute 'requestDevice' on 'USB': Must be handling a user gesture to show a permission request.",
            'SecurityError',
          );
        }
        for (const f of [...filters, ...excluded]) {
          for (const [name, needs] of [
            ['productId', 'vendorId'],
            ['subclassCode', 'classCode'],
            ['protocolCode', 'subclassCode'],
          ]) {
            if (f[name] !== undefined && f[needs] === undefined) {
              throw new TypeError(
                `A filter containing a ${name} must also contain a ${needs}.`,
              );
            }
          }
        }
        return ask(
          owner,
          'request',
          { filters, exclusionFilters: excluded },
          null,
          (described: Any) => deviceOf(owner, described),
        );
      });
    }
  }
  handlerProperty(USB.prototype, 'connect');
  handlerProperty(USB.prototype, 'disconnect');

  classes.USB = USB;
  classes.USBDevice = USBDevice;
  classes.USBConnectionEvent = USBConnectionEvent;
  for (const name of Object.keys(classes)) {
    const Kind = classes[name];
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
    for (const key of Object.getOwnPropertyNames(Kind.prototype)) {
      const d = Object.getOwnPropertyDescriptor(Kind.prototype, key)!;
      if (
        key !== 'constructor' &&
        'value' in d &&
        typeof d.value === 'function'
      ) {
        Object.defineProperty(Kind.prototype, key, { ...d, enumerable: true });
      }
    }
    idlAttributes(Kind);
  }
  if (D.worker) delete (USB.prototype as Any).requestDevice;

  const made = new WeakMap<object, Any>();
  return {
    classes,
    usb(nav: Any): Any {
      let usb = made.get(nav);
      if (!usb) {
        usb = make(() => new USB());
        const owner = { kind: 'usb', nav, devices: new M(), usb };
        slots.set(usb, owner);
        made.set(nav, usb);
        usbs.push(owner);
        // what comes and goes is told from the first time a page asks
        const doc = docOf(nav);
        call(
          'usb',
          'watch',
          0,
          stringify({ doc: doc === undefined ? undefined : D.docId(doc) }),
        );
      }
      return usb;
    },
    told(message: Any): void {
      if (message.event) {
        for (const owner of usbs) {
          const doc = docOf(owner.nav);
          if (doc && !D.active(doc)) continue;
          if (!D.allowed('usb', doc, true)) continue;
          const device = deviceOf(owner, message.device);
          apply(device, message.state);
          D.fire(owner.usb, new USBConnectionEvent(message.event, { device }));
        }
        return;
      }
      const pending = calls.get(message.id);
      if (!pending) return;
      calls.delete(message.id);
      pending.answered();
      apply(pending.device, message.state);
      if (message.error) {
        pending.reject(new DOMException(message.message, message.error));
        return;
      }
      try {
        pending.resolve(pending.made(message.value));
      } catch (error) {
        pending.reject(error);
      }
    },
  };
}
