// What the page's halves of WebUSB and Web Bluetooth share (`usb-apis.ts`,
// `bluetooth-apis.ts`): what an interface keeps of its objects, Web IDL's
// conversions, and its members made Web IDL's.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and is run
// the first time a page touches either.

/** What `installDom` hands this. */
export interface DeviceIdlDeps {
  Promise: unknown;
  Uint8Array: unknown;
  isView: unknown;
  idlAttributes(Interface: unknown): void;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface DeviceIdl {
  /** What is kept of each object, `kind` the interface it has to be of. */
  slots: WeakMap<object, any>;
  slot(self: unknown, kind: string): any;
  /** Throws in a constructor, but inside `make`. */
  illegal(): void;
  make(fn: () => any): any;
  /** A method that answers a promise, whatever it throws. */
  rejecting(fn: () => any): any;
  dictionary(value: unknown, type: string): any;
  sequenceOf(value: unknown, each: (v: any) => any): any[];
  /** A copy of a `BufferSource`'s bytes: none of a detached buffer's. */
  copyOf(source: unknown): Uint8Array;
  /** The members of each interface made Web IDL's. */
  finish(classes: Record<string, unknown>): void;
}

export function installDeviceIdl(deps: DeviceIdlDeps): DeviceIdl {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const U8: Any = D.Uint8Array;
  const tagOf: Any = Object.prototype.toString;
  const slots = new WeakMap<object, Any>();
  let making = false;
  return {
    slots,
    slot(self: Any, kind: string): Any {
      const s = slots.get(self);
      if (!s || s.kind !== kind) throw new TypeError('Illegal invocation');
      return s;
    },
    illegal(): void {
      if (!making) throw new TypeError('Illegal constructor');
    },
    make(fn: () => Any): Any {
      making = true;
      try {
        return fn();
      } finally {
        making = false;
      }
    },
    rejecting(fn: () => Any): Any {
      try {
        return fn();
      } catch (error) {
        return D.Promise.reject(error);
      }
    },
    dictionary(value: Any, type: string): Any {
      if (value === undefined || value === null) return {};
      if (typeof value !== 'object' && typeof value !== 'function') {
        throw new TypeError(`The provided value is not of type '${type}'.`);
      }
      return value;
    },
    sequenceOf(value: Any, each: (v: Any) => Any): Any[] {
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
    },
    copyOf(source: Any): Uint8Array {
      let buffer: Any;
      let offset = 0;
      let length: number;
      if (D.isView(source)) {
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
    },
    finish(classes: Record<string, Any>): void {
      for (const name of Object.keys(classes)) {
        const Kind = classes[name];
        Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
          value: name,
          configurable: true,
        });
        // its methods enumerable, the static ones too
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
    },
  };
}
