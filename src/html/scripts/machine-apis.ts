// What a page may ask of the machine it is shown on and of who uses it, each
// a seam of the host's (`HtmlDevices`) whose absence is a browser's own
// refusal: nothing is made up.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and is run
// the first time a page touches any of it: a realm starts with the names
// alone (`lateInterfaces` there).
//
// - **Idle Detection** (WICG): `IdleDetector`, in a window and a dedicated
//   worker, behind the `idle-detection` permission and policy. With no seam a
//   detector that may start fails with `NotSupportedError`.
// - **Local Font Access** (WICG): `queryLocalFonts()` and `FontData`, behind
//   `local-fonts`. A font's bytes are read as its `blob()` is asked for.
// - **EyeDropper API** (WICG) and the **Contact Picker API** (WICG): there
//   only where the host has them. Most browsers have neither, and a page that
//   finds one draws a button for it, which would come to nothing.
// - **Managed Configuration** (WICG): `navigator.managed`, whose
//   `getManagedConfiguration()` is refused where nothing manages the origin.
// - **Badging API** (W3C): `navigator.setAppBadge()`, in a window and any
//   worker, resolved whether or not anything shows a badge.
// - **Window Management** (W3C): `getScreenDetails()` behind
//   `window-management`, and `screen.isExtended`.
//
// Everything asked crosses as the `machine` op's text, answered by the
// `__machine` entry (`machine.ts`), which asks again what a page could have
// talked its realm round about: the permission, the policy, the gesture.

/** What `installDom` hands this. */
export interface MachineApiDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  EventTarget: unknown;
  Event: unknown;
  DOMException: unknown;
  /** The runtime's own, as a page may have put another in its place by the
   *  time it touches any of this. */
  Promise: unknown;
  Blob: unknown;
  Screen: unknown;
  /** The realm's own `screen`, which a host that names no screens leaves. */
  screen: unknown;
  devicePixelRatio(): number;
  idlAttributes(Interface: unknown): void;
  handlerProperty(proto: unknown, type: string): void;
  fire(target: unknown, event: unknown): void;
  /** Queue a task. */
  task(fn: () => void): void;
  hasTransientActivation(): boolean;
  permission(name: string): string;
  askPermission(name: string, answer: (state: string) => void): void;
  /** The document a navigator is that of, or undefined for what is none. */
  docOf(navigator: unknown): unknown;
  /** The document an interface object is being called in. */
  owner(): unknown;
  active(doc: unknown): boolean;
  allowed(feature: string, doc: unknown): boolean;
  /** Whether a document is the top-level one of its window. */
  topLevel(doc: unknown): boolean;
  isSignal(value: unknown): boolean;
  aborted(signal: unknown): boolean;
  reason(signal: unknown): unknown;
  onAbort(signal: unknown, fn: () => void): () => void;
  bytesOfBase64(text: string): Uint8Array;
  /** A picture's pixels for a detector, as an `ImageBitmapSource` has them:
   *  null for one of no size, and rejected for one that cannot be read or
   *  that is another origin's. */
  shapePixels(
    image: unknown,
  ): Promise<{ width: number; height: number; data: string } | null>;
  rect(box: unknown): unknown;
  /** A handle to what the user picked, and what the host knows one by. */
  pickedHandle(told: unknown): unknown;
  placeOf(handle: unknown): unknown;
}

/** What `installDom` has of this, once a page has touched some of it. */
export interface MachineApiInternals {
  /** Every interface, by name. */
  classes: Record<string, unknown>;
  /** The navigator's members, each called on a navigator. */
  contacts(nav: unknown): unknown;
  managed(nav: unknown): unknown;
  badge(nav: unknown, contents?: unknown): unknown;
  clearBadge(nav: unknown): unknown;
  /** `queryLocalFonts()` and `getScreenDetails()`, asked in a document. */
  localFonts(doc: unknown, options: unknown): unknown;
  screenDetails(doc: unknown): unknown;
  /** `showOpenFilePicker()` and its kin, asked in a document, and what a
   *  handle to what was picked asks of the host. */
  showPicker(doc: unknown, kind: string, options: unknown): unknown;
  picked(what: string, given: unknown): Promise<unknown>;
  /** What the host's `__machine` entry was told. */
  told(message: unknown): void;
}

export function installMachineApis(deps: MachineApiDeps): MachineApiInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const { call, EventTarget, Event, DOMException, active, allowed }: Any = D;
  const P: Any = D.Promise;

  let making = false;
  const make = (Kind: Any, state: Any): Any => {
    making = true;
    try {
      const made = new Kind();
      slots.set(made, state);
      return made;
    } finally {
      making = false;
    }
  };
  const illegal = (): void => {
    if (!making) throw new TypeError('Illegal constructor');
  };
  const slots = new WeakMap<object, Any>();
  const slot = (self: Any, kind: string): Any => {
    const s = slots.get(self);
    if (!s || s.kind !== kind) throw new TypeError('Illegal invocation');
    return s;
  };
  const refuse = (name: string, message: string): never => {
    throw new DOMException(message, name);
  };
  /** What an operation that returns a promise does with what it throws. */
  const promised = (fn: () => Any): Any => {
    try {
      return P.resolve(fn());
    } catch (error) {
      return P.reject(error);
    }
  };
  const dictionary = (value: Any, type: string): Any => {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' && typeof value !== 'function') {
      throw new TypeError(`The provided value is not of type '${type}'.`);
    }
    return value;
  };
  const strings = (value: Any): string[] => {
    if (
      value === null ||
      typeof value !== 'object' ||
      typeof value[Symbol.iterator] !== 'function'
    ) {
      throw new TypeError(
        'The provided value cannot be converted to a sequence.',
      );
    }
    return Array.from(value as Iterable<Any>, (v) => `${v}`);
  };
  /** `[EnforceRange] unsigned long long` (Web IDL 3.3.6). */
  const whole = (value: Any): number => {
    const n = Math.trunc(Number(value));
    if (!(n >= 0 && n <= Number.MAX_SAFE_INTEGER)) {
      throw new TypeError(
        "Value is outside the 'unsigned long long' value range.",
      );
    }
    return n + 0;
  };
  const signalOf = (value: Any): Any => {
    if (value === undefined) return null;
    if (!D.isSignal(value)) {
      throw new TypeError(
        "Failed to convert member 'signal' to 'AbortSignal'.",
      );
    }
    return value;
  };
  const inactive = (doc: Any): void => {
    if (!doc || !active(doc)) {
      refuse('InvalidStateError', 'The document is not fully active.');
    }
  };

  /** What the host was asked and has yet to answer, by number, and the
   *  detectors it tells of changes. */
  let next = 1;
  const waits = new Map<number, [(value: Any) => void, (error: Any) => void]>();
  const heard = new Map<number, (state: Any) => void>();
  const ask = (what: string, given: Any, signal: Any = null): Any =>
    new P((ok: Any, no: Any) => {
      const id = next++;
      let unhook = (): void => {};
      waits.set(id, [
        (value) => {
          unhook();
          ok(value);
        },
        (error) => {
          unhook();
          no(error);
        },
      ]);
      if (signal) {
        unhook = D.onAbort(signal, () => {
          waits.delete(id);
          call('machine', 'stop', id);
          no(D.reason(signal));
        });
      }
      call('machine', what, id, JSON.stringify(given));
    });
  const told = (m: Any): void => {
    if (m.moved === 'screens') return screensMoved();
    if (m.moved === 'managed') {
      for (const managed of configured) {
        D.fire(managed, new Event('managedconfigurationchange'));
      }
      return;
    }
    if (m.state !== undefined) return void heard.get(m.id)?.(m.state);
    const wait = waits.get(m.id);
    waits.delete(m.id);
    if (!wait) return;
    if (m.error) wait[1](new DOMException(m.message ?? '', m.error));
    else wait[0](m.value);
  };

  // --- Idle Detection --------------------------------------------------------

  const requestIdlePermission = (doc: Any): Any => {
    inactive(doc);
    if (!D.hasTransientActivation()) {
      refuse(
        'NotAllowedError',
        "Failed to execute 'requestPermission' on 'IdleDetector': Must be handling a user gesture to show a permission request.",
      );
    }
    return new P((ok: Any) => D.askPermission('idle-detection', ok));
  };
  class IdleDetector extends EventTarget {
    constructor() {
      super();
      slots.set(this, {
        kind: 'idle',
        doc: D.owner(),
        id: 0,
        user: null,
        screen: null,
      });
    }
    get userState(): string | null {
      return slot(this, 'idle').user;
    }
    get screenState(): string | null {
      return slot(this, 'idle').screen;
    }
    static requestPermission(): Any {
      return promised(() => requestIdlePermission(D.owner()));
    }
    /** `start()` (Idle Detection, 4.3.6). */
    start(): Any {
      const given = arguments[0];
      return promised(() => {
        const s = slot(this, 'idle');
        const options = dictionary(given, 'IdleOptions');
        const signal = signalOf(options.signal);
        const asked = options.threshold;
        const threshold = asked === undefined ? 60000 : whole(asked);
        inactive(s.doc);
        if (!allowed('idle-detection', s.doc)) {
          refuse(
            'SecurityError',
            'Access to the feature "idle-detection" is disallowed by permissions policy.',
          );
        }
        if (s.id) refuse('InvalidStateError', 'Idle detector already started.');
        if (threshold < 60000) {
          throw new TypeError('Minimum threshold is 1 minute.');
        }
        if (signal && D.aborted(signal)) return P.reject(D.reason(signal));
        if (D.permission('idle-detection') !== 'granted') {
          refuse('NotAllowedError', 'Idle detection permission denied.');
        }
        if (call('machine', 'has', 'idle') !== true) {
          refuse('NotSupportedError', 'Idle detection not available.');
        }
        const id = next++;
        s.id = id;
        s.user = s.screen = null;
        const stop = (): void => {
          heard.delete(id);
          call('machine', 'stop', id);
          if (s.id === id) s.id = 0;
        };
        return new P((ok: Any, no: Any) => {
          if (signal) {
            D.onAbort(signal, () => {
              if (s.id !== id) return;
              stop();
              no(D.reason(signal));
            });
          }
          heard.set(id, (state) => {
            // one whose document has gone is told nothing more
            if (!active(s.doc)) return stop();
            const change = (): boolean => {
              if (s.user === state.user && s.screen === state.screen) {
                return false;
              }
              s.user = state.user;
              s.screen = state.screen;
              return true;
            };
            // the first is there as `start()` settles, and told after it
            const first = s.user === null && change();
            ok(undefined);
            D.task(() => {
              if (s.id !== id || !(first || change())) return;
              D.fire(this, new Event('change'));
            });
          });
          call('machine', 'idle', id, String(threshold));
        });
      });
    }
  }
  D.idlAttributes(IdleDetector);
  D.handlerProperty(IdleDetector.prototype, 'change');

  // --- Local Font Access -----------------------------------------------------

  class FontData {
    constructor() {
      illegal();
    }
    get postscriptName(): string {
      return slot(this, 'font').postscriptName;
    }
    get fullName(): string {
      return slot(this, 'font').fullName;
    }
    get family(): string {
      return slot(this, 'font').family;
    }
    get style(): string {
      return slot(this, 'font').style;
    }
    /** The font's file, whose type says nothing of its format (4.2). */
    blob(): Any {
      return promised(() =>
        ask('fontBytes', slot(this, 'font').postscriptName).then(
          (text: string) =>
            new D.Blob([D.bytesOfBase64(text)], {
              type: 'application/octet-stream',
            }),
        ),
      );
    }
  }
  D.idlAttributes(FontData);
  /** Whether the user lets a document at what a permission guards, asked
   *  where they have not said and a gesture is behind it. */
  const permitted = (name: string, noGesture: string): Any => {
    const state = D.permission(name);
    if (state !== 'prompt') return P.resolve(state === 'granted');
    if (!D.hasTransientActivation()) {
      refuse(
        noGesture,
        'User activation is required to show a permission request.',
      );
    }
    return new P((ok: Any) =>
      D.askPermission(name, (now: string) => ok(now === 'granted')),
    );
  };
  /** `queryLocalFonts()` (Local Font Access, 4.1). */
  const localFonts = (doc: Any, given: Any): Any => {
    const options = dictionary(given, 'QueryOptions');
    const names =
      options.postscriptNames === undefined
        ? null
        : new Set(strings(options.postscriptNames));
    inactive(doc);
    if (!allowed('local-fonts', doc)) {
      refuse(
        'SecurityError',
        'Access to the feature "local-fonts" is disallowed by permissions policy.',
      );
    }
    return permitted('local-fonts', 'SecurityError')
      .then((yes: boolean) => {
        if (!yes) {
          refuse(
            'NotAllowedError',
            'User denied permission to access Local Fonts.',
          );
        }
        return ask('fonts', null);
      })
      .then((fonts: Any[]) =>
        fonts
          .filter((f) => !names || names.has(f.postscriptName))
          .sort((a, b) => (a.postscriptName < b.postscriptName ? -1 : 1))
          .map((f) => make(FontData, { kind: 'font', ...f })),
      );
  };

  // --- EyeDropper ------------------------------------------------------------

  let picking = false;
  class EyeDropper {
    /** `open()` (EyeDropper API, 3.1). */
    open(): Any {
      const given = arguments[0];
      return promised(() => {
        if (!(this instanceof EyeDropper)) {
          throw new TypeError('Illegal invocation');
        }
        const signal = signalOf(
          dictionary(given, 'ColorSelectionOptions').signal,
        );
        if (signal && D.aborted(signal)) return P.reject(D.reason(signal));
        if (!D.hasTransientActivation()) {
          refuse(
            'NotAllowedError',
            "Failed to execute 'open' on 'EyeDropper': EyeDropper::open() requires user gesture.",
          );
        }
        if (picking) {
          refuse('InvalidStateError', 'EyeDropper is already open.');
        }
        picking = true;
        const done = (): void => {
          picking = false;
        };
        const picked = ask('eyeDropper', null, signal);
        picked.then(done, done);
        return picked.then((sRGBHex: string) => ({ sRGBHex }));
      });
    }
  }

  // --- Shape Detection ------------------------------------------------------
  //
  // (https://wicg.github.io/shape-detection-api/) What finds a shape is the
  // host's, and each detector is there only where the host has one.

  const points = (list: Any): Any[] =>
    [...(list ?? [])].map((p: Any) => ({ x: Number(p.x), y: Number(p.y) }));
  const detect = (kind: string, image: Any, options: Any, made: Any): Any =>
    D.shapePixels(image).then((pixels: Any) =>
      pixels === null
        ? []
        : ask('shapes', { kind, options, ...pixels }).then((found: Any[]) =>
            found.map((f) => ({
              boundingBox: D.rect(f.boundingBox),
              ...made(f),
            })),
          ),
    );
  const textOf = (f: Any): Any => ({
    rawValue: String(f.rawValue),
    cornerPoints: points(f.cornerPoints),
  });
  const required = (args: IArguments, name: string): void => {
    if (args.length < 1) {
      throw new TypeError(
        `Failed to execute 'detect' on '${name}': 1 argument required, but only 0 present.`,
      );
    }
  };
  class FaceDetector {
    constructor() {
      const o = dictionary(arguments[0], 'FaceDetectorOptions');
      slots.set(this, {
        kind: 'faces',
        fastMode: !!o.fastMode,
        maxDetectedFaces:
          o.maxDetectedFaces === undefined
            ? 10
            : whole(o.maxDetectedFaces) & 0xffff,
      });
    }
    detect(image: Any): Any {
      const given = arguments;
      return promised(() => {
        const { maxDetectedFaces, fastMode } = slot(this, 'faces');
        required(given, 'FaceDetector');
        return detect(
          'faces',
          image,
          { maxDetectedFaces, fastMode },
          (f: Any) => ({
            landmarks: [...(f.landmarks ?? [])].map((l: Any) => ({
              locations: points(l.locations),
              ...(l.type !== undefined ? { type: l.type } : {}),
            })),
          }),
        );
      });
    }
  }
  const FORMATS = [
    'aztec',
    'code_128',
    'code_39',
    'code_93',
    'codabar',
    'data_matrix',
    'ean_13',
    'ean_8',
    'itf',
    'pdf417',
    'qr_code',
    'unknown',
    'upc_a',
    'upc_e',
  ];
  class BarcodeDetector {
    constructor() {
      const what = "Failed to construct 'BarcodeDetector'";
      const given = dictionary(arguments[0], 'BarcodeDetectorOptions').formats;
      let formats: string[] = [];
      if (given !== undefined) {
        formats = [...given].map(String);
        for (const f of formats) {
          if (!FORMATS.includes(f)) {
            throw new TypeError(
              `${what}: The provided value '${f}' is not a valid enum value of type BarcodeFormat.`,
            );
          }
        }
        if (!formats.length) {
          throw new TypeError(`${what}: Hint option provided, but is empty.`);
        }
        if (formats.includes('unknown')) {
          throw new TypeError(
            `${what}: Hint option provided, but contains unknown formats.`,
          );
        }
      }
      slots.set(this, { kind: 'barcodes', formats });
    }
    static getSupportedFormats(): Any {
      return ask('barcodeFormats', null).then((list: Any[]) =>
        list.filter((f) => f !== 'unknown' && FORMATS.includes(f)),
      );
    }
    detect(image: Any): Any {
      const given = arguments;
      return promised(() => {
        const { formats } = slot(this, 'barcodes');
        required(given, 'BarcodeDetector');
        return detect('barcodes', image, { formats }, (f: Any) => ({
          ...textOf(f),
          format: FORMATS.includes(f.format) ? f.format : 'unknown',
        }));
      });
    }
  }
  class TextDetector {
    constructor() {
      slots.set(this, { kind: 'text' });
    }
    /** A detector once it can be used, which may have a model to load. */
    static create(): Any {
      return ask('textReady', null).then((ready: Any) => {
        if (ready !== true) {
          refuse('NotSupportedError', 'Text detection is not available.');
        }
        return new TextDetector();
      });
    }
    detect(image: Any): Any {
      const given = arguments;
      return promised(() => {
        slot(this, 'text');
        required(given, 'TextDetector');
        return detect('text', image, null, textOf);
      });
    }
  }

  // --- Contact Picker --------------------------------------------------------

  const ADDRESS = [
    'city',
    'country',
    'dependentLocality',
    'organization',
    'phone',
    'postalCode',
    'recipient',
    'region',
    'sortingCode',
    'addressLine',
  ];
  class ContactAddress {
    constructor() {
      illegal();
    }
    toJSON(): Any {
      const s = slot(this, 'address');
      return Object.fromEntries(ADDRESS.map((name) => [name, s[name]]));
    }
  }
  for (const name of ADDRESS) {
    Object.defineProperty(ContactAddress.prototype, name, {
      ...Object.getOwnPropertyDescriptor(
        {
          get [name](): Any {
            return slot(this, 'address')[name];
          },
        },
        name,
      ),
    });
  }
  D.idlAttributes(ContactAddress);
  const CONTACT = ['address', 'email', 'icon', 'name', 'tel'];
  /** What a contact is told as: each property asked for, empty where the
   *  contact has none of it. */
  const contactOf = (told: Any, asked: string[]): Any => {
    const out: Any = {};
    // a dictionary's members are in the order of their names (Web IDL 3.2.18)
    for (const name of [...asked].sort()) {
      const values: Any[] = told[name] ?? [];
      out[name] =
        name === 'address'
          ? values.map((a) =>
              make(ContactAddress, {
                ...Object.fromEntries(ADDRESS.map((k) => [k, a[k] ?? ''])),
                kind: 'address',
                addressLine: Object.freeze([...(a.addressLine ?? [])]),
              }),
            )
          : name === 'icon'
            ? values.map(
                (i) => new D.Blob([D.bytesOfBase64(i.b)], { type: i.type }),
              )
            : values;
    }
    return out;
  };
  let choosing = false;
  class ContactsManager {
    constructor() {
      illegal();
    }
    getProperties(): Any {
      return promised(() => {
        slot(this, 'contacts');
        return ask('contactProperties', null);
      });
    }
    /** `select()` (Contact Picker API, 5.2). */
    select(properties: Any): Any {
      const count = arguments.length;
      const given = arguments[1];
      return promised(() => {
        const s = slot(this, 'contacts');
        if (!count) {
          throw new TypeError(
            "Failed to execute 'select' on 'ContactsManager': 1 argument required, but only 0 present.",
          );
        }
        const asked = [...new Set(strings(properties))];
        for (const name of asked) {
          if (!CONTACT.includes(name)) {
            throw new TypeError(
              `The provided value '${name}' is not a valid enum value of type ContactProperty.`,
            );
          }
        }
        const multiple = !!dictionary(given, 'ContactsSelectOptions').multiple;
        inactive(s.doc);
        if (!D.topLevel(s.doc)) {
          refuse(
            'InvalidStateError',
            'The contacts API can only be used in the top frame.',
          );
        }
        if (!D.hasTransientActivation()) {
          refuse(
            'SecurityError',
            'A user gesture is required to call this method.',
          );
        }
        if (choosing) {
          refuse('InvalidStateError', 'Contacts Picker is already in use.');
        }
        if (!asked.length) {
          throw new TypeError('At least one property must be provided.');
        }
        choosing = true;
        const done = (): void => {
          choosing = false;
        };
        const chosen = ask('contacts', { asked, multiple });
        chosen.then(done, done);
        return chosen.then((contacts: Any[] | null) => {
          if (!contacts)
            throw new TypeError('Unable to open a contact selector');
          return contacts.map((c) => contactOf(c, asked));
        });
      });
    }
  }

  // --- Managed Configuration ---------------------------------------------------

  /** Each that was handed out, which hears the configuration change. */
  const configured = new Set<Any>();
  class NavigatorManagedData extends EventTarget {
    constructor() {
      illegal();
      super();
      configured.add(this);
    }
    getManagedConfiguration(keys: Any): Any {
      return promised(() => {
        const s = slot(this, 'managed');
        const asked = strings(keys);
        inactive(s.doc);
        return ask('managed', asked);
      });
    }
  }
  D.handlerProperty(
    NavigatorManagedData.prototype,
    'managedconfigurationchange',
  );

  // --- Badging ---------------------------------------------------------------

  const badge = (nav: Any, contents: number | 'flag' | null): Any => {
    const doc = D.docOf(nav);
    if (doc === undefined) throw new TypeError('Illegal invocation');
    inactive(doc);
    // a document of another origin than its top's badges nothing (Badging, 4)
    if (call('machine', 'badge', 0, JSON.stringify(contents)) !== true) {
      refuse(
        'SecurityError',
        'The badge API is only allowed in documents of the top-level origin.',
      );
    }
    return undefined;
  };

  // --- Window Management -----------------------------------------------------

  /** The screens as the host says them, or the one the page's `screen`
   *  measures, of which nothing more is known. */
  const screensNow = (): Any[] => {
    const told = call('machine', 'screens');
    const list = typeof told === 'string' ? JSON.parse(told) : [];
    if (list.length) return list;
    const { width, height } = D.screen;
    return [{ left: 0, top: 0, width, height, primary: true }];
  };
  const AREA = ['left', 'top', 'width', 'height'];
  class ScreenDetailed {
    constructor() {
      illegal();
    }
    get colorDepth(): number {
      slot(this, 'screen');
      return D.screen.colorDepth;
    }
    get pixelDepth(): number {
      slot(this, 'screen');
      return D.screen.pixelDepth;
    }
    get orientation(): Any {
      slot(this, 'screen');
      return D.screen.orientation;
    }
    get isPrimary(): boolean {
      return !!slot(this, 'screen').told.primary;
    }
    get isInternal(): boolean {
      return !!slot(this, 'screen').told.internal;
    }
    get devicePixelRatio(): number {
      return slot(this, 'screen').told.devicePixelRatio ?? D.devicePixelRatio();
    }
    get label(): string {
      return slot(this, 'screen').told.label ?? '';
    }
  }
  for (const side of AREA) {
    const avail = `avail${side[0].toUpperCase()}${side.slice(1)}`;
    const both = {
      get [side](): number {
        return slot(this, 'screen').told[side];
      },
      get [avail](): number {
        const { told } = slot(this, 'screen');
        return (told.avail ?? told)[side];
      },
    };
    Object.defineProperties(
      ScreenDetailed.prototype,
      Object.getOwnPropertyDescriptors(both),
    );
  }
  Object.setPrototypeOf(ScreenDetailed, D.Screen);
  Object.setPrototypeOf(ScreenDetailed.prototype, D.Screen.prototype);
  D.idlAttributes(ScreenDetailed);

  /** Each `ScreenDetails` handed out, one a document. */
  const detailed = new Map<Any, Any>();
  /** A list of screens as objects, those of `was` kept where they are still
   *  there: the one at the same place in the list, told anew. */
  const screensOf = (told: Any[], was: readonly Any[]): readonly Any[] => {
    const same = told.length === was.length;
    const list = told.map((t, i) => {
      if (!was[i]) return make(ScreenDetailed, { kind: 'screen', told: t });
      slots.get(was[i]).told = t;
      return was[i];
    });
    return same ? was : Object.freeze(list);
  };
  class ScreenDetails extends EventTarget {
    constructor() {
      illegal();
      super();
    }
    get screens(): readonly Any[] {
      const s = slot(this, 'details');
      return active(s.doc) ? s.screens : NONE;
    }
    get currentScreen(): Any {
      const s = slot(this, 'details');
      return active(s.doc) ? s.screens[s.current] : null;
    }
  }
  const NONE: readonly Any[] = Object.freeze([]);
  D.idlAttributes(ScreenDetails);
  D.handlerProperty(ScreenDetails.prototype, 'screenschange');
  D.handlerProperty(ScreenDetails.prototype, 'currentscreenchange');
  const read = (s: Any): void => {
    const told = screensNow();
    s.screens = screensOf(told, s.screens);
    s.current = Math.max(
      0,
      told.findIndex((t) => t.current),
    );
    s.key = JSON.stringify(told[s.current]);
  };
  function screensMoved(): void {
    for (const [doc, details] of detailed) {
      if (!active(doc)) {
        detailed.delete(doc);
        continue;
      }
      const s = slots.get(details);
      const { screens, key } = s;
      read(s);
      if (s.screens !== screens) D.fire(details, new Event('screenschange'));
      if (s.key !== key) D.fire(details, new Event('currentscreenchange'));
    }
  }
  /** `getScreenDetails()` (Window Management, 3.2.1). */
  const screenDetails = (doc: Any): Any => {
    inactive(doc);
    if (!allowed('window-management', doc)) {
      refuse(
        'NotAllowedError',
        'Access to the feature "window-management" is disallowed by permissions policy.',
      );
    }
    return permitted('window-management', 'NotAllowedError').then(
      (yes: boolean) => {
        if (!yes) refuse('NotAllowedError', 'Permission denied.');
        let details = detailed.get(doc);
        if (!details) {
          const s = { kind: 'details', doc, screens: NONE, current: 0 };
          read(s);
          details = make(ScreenDetails, s);
          detailed.set(doc, details);
        }
        return details;
      },
    );
  };

  // --- the file pickers (File System Access, 3.3 to 3.6) -----------------------

  const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
  const MIME = new RegExp(`^${TOKEN}/${TOKEN}$`);
  /** A suffix of letters and digits, sixteen long at most with its dot. */
  const SUFFIX = /^\.(?!.*\.$)[0-9A-Za-z+.]{1,15}$/;
  const PLACES = 'desktop documents downloads music pictures videos'.split(' ');
  const acceptType = (type: Any): Any => {
    const t = dictionary(type, 'FilePickerAcceptType');
    const accept: Record<string, string[]> = {};
    const given = dictionary(t.accept, 'record');
    for (const mime of Object.keys(given)) {
      if (!MIME.test(mime.trim())) {
        throw new TypeError(`Invalid type: ${mime}`);
      }
      const value = given[mime];
      const suffixes =
        typeof value === 'object' ? strings(value) : [`${value}`];
      for (const suffix of suffixes) {
        if (!SUFFIX.test(suffix)) {
          throw new TypeError(`Extension '${suffix}' is not allowed.`);
        }
      }
      accept[mime.trim()] = suffixes;
    }
    return { description: `${t.description ?? ''}`, accept };
  };
  const showPicker = (doc: Any, kind: string, options: Any): Any => {
    const o = dictionary(options, 'FilePickerOptions');
    const asked: Any = { kind };
    if (kind !== 'directory') {
      asked.excludeAcceptAllOption = !!o.excludeAcceptAllOption;
      if (o.types !== undefined) {
        asked.types = Array.from(o.types as Iterable<Any>, acceptType);
      }
      if (asked.excludeAcceptAllOption && !asked.types?.length) {
        throw new TypeError('Need at least one accepted type');
      }
      if (kind === 'open') asked.multiple = !!o.multiple;
      if (kind === 'save' && o.suggestedName != null) {
        asked.suggestedName = `${o.suggestedName}`;
      }
    } else {
      asked.mode = o.mode === undefined ? 'read' : `${o.mode}`;
      if (asked.mode !== 'read' && asked.mode !== 'readwrite') {
        throw new TypeError(`'${asked.mode}' is not a valid mode.`);
      }
    }
    if (o.id !== undefined) {
      asked.id = `${o.id}`;
      if (!/^[\w-]{0,32}$/.test(asked.id)) {
        throw new TypeError(`ID '${asked.id}' is not valid.`);
      }
    }
    if (o.startIn !== undefined) {
      const place = D.placeOf(o.startIn);
      // one of the private file system's is nowhere a picker can start
      if (place?.r !== undefined) asked.startIn = place;
      else if (!place) {
        asked.startIn = `${o.startIn}`;
        if (!PLACES.includes(asked.startIn)) {
          throw new TypeError(`'${asked.startIn}' is not a valid directory.`);
        }
      }
    }
    if (!doc || !active(doc) || !D.hasTransientActivation()) {
      refuse(
        'SecurityError',
        'Must be handling a user gesture to show a file picker.',
      );
    }
    return ask('picked-show', asked).then((entries: Any[]) => {
      const handles = entries.map((entry) => D.pickedHandle(entry));
      return kind === 'open' ? handles : handles[0];
    });
  };

  // --- where each is ---------------------------------------------------------

  /** One object a navigator and document, for `[SameObject]`. */
  const madeFor = new WeakMap<object, Map<Any, Any>>();
  const once = (nav: Any, Kind: Any, kind: string): Any => {
    const doc = D.docOf(nav);
    if (doc === undefined) throw new TypeError('Illegal invocation');
    let byDoc = madeFor.get(nav);
    if (!byDoc) madeFor.set(nav, (byDoc = new Map()));
    const key = `${kind} ${doc?._id}`;
    if (!byDoc.has(key)) byDoc.set(key, make(Kind, { kind, doc }));
    return byDoc.get(key);
  };
  const WINDOW: Record<string, Any> = {
    IdleDetector,
    FontData,
    EyeDropper,
    ContactAddress,
    ContactsManager,
    NavigatorManagedData,
    ScreenDetailed,
    ScreenDetails,
    FaceDetector,
    BarcodeDetector,
    TextDetector,
  };
  for (const [name, Kind] of Object.entries(WINDOW)) {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
    for (const on of [Kind, Kind.prototype]) {
      for (const key of Object.getOwnPropertyNames(on)) {
        const d = Object.getOwnPropertyDescriptor(on, key)!;
        if (key === 'constructor' || key === 'prototype') continue;
        if (typeof d.value === 'function') {
          Object.defineProperty(on, key, { ...d, enumerable: true });
        }
      }
    }
  }

  return {
    classes: WINDOW,
    contacts: (nav) => once(nav, ContactsManager, 'contacts'),
    managed: (nav) => once(nav, NavigatorManagedData, 'managed'),
    badge: (nav, contents) =>
      promised(() =>
        badge(nav, contents === undefined ? 'flag' : whole(contents) || null),
      ),
    clearBadge: (nav) => promised(() => badge(nav, null)),
    localFonts: (doc, options) => promised(() => localFonts(doc, options)),
    screenDetails: (doc) => promised(() => screenDetails(doc)),
    showPicker: (doc, kind, options) =>
      promised(() => showPicker(doc, kind, options)),
    picked: (what, given) => ask(`picked-${what}`, given),
    told,
  };
}
