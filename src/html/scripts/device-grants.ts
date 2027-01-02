// What the host's halves of WebUSB and Web Bluetooth share (`usb.ts`,
// `bluetooth.ts`): the devices a user handed each origin, and an error a page
// is told by its name.

/** The grants of each seam, by origin: every `<Html>` handed one seam shares
 *  what its user chose, as tabs of a browser do. In memory alone. */
export class DeviceGrants<Seam extends object, Grant> {
  private readonly _bySeam = new WeakMap<Seam, Map<string, Grant[]>>();

  of(seam: Seam, origin: string): Grant[] {
    let byOrigin = this._bySeam.get(seam);
    if (!byOrigin) this._bySeam.set(seam, (byOrigin = new Map()));
    let grants = byOrigin.get(origin);
    if (!grants) byOrigin.set(origin, (grants = []));
    return grants;
  }
}

export class DeviceError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

/** The `DOMException`s a host's failure may be told as. */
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

/** An answer's error as it crosses, a `NetworkError` where it is none of
 *  those. */
export function deviceFailure(error: unknown): {
  error: string;
  message: string;
} {
  const name = error instanceof Error ? error.name : '';
  return {
    error: NAMES.has(name) ? name : 'NetworkError',
    message: error instanceof Error ? error.message : String(error),
  };
}
