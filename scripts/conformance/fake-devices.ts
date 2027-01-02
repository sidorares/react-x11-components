// The machine a web-platform-tests page is shown on, where a test makes it
// up: what `testharness.tsx` hands the page as `scripts.devices`, and the
// modules by which WPT's tests say what it is.
//
// Chromium's tests of a battery, an idle user, contacts, a managed
// configuration and USB devices drive mocks of its own (`/resources/chromium/mock-*.js`),
// which take the browser's process's place behind Mojo, and say that another
// engine brings its own. These are they: the same objects, answered at the
// same addresses for a page of one of those directories (`mockAt`), which
// tell the runner what a test set by a line on the console, the one thing a
// page says that is heard before its next statement.
import type {
  HtmlBatteryStatus,
  HtmlContact,
  HtmlDevices,
  HtmlIdleState,
  HtmlLocalFont,
  HtmlShapeImage,
  HtmlShapes,
  HtmlUsbDevice,
  HtmlUsbDeviceDescriptor,
  HtmlUsbRequest,
  MeteringMode,
  PhotoControlCapabilities,
  PhotoControls,
  PhotoControlSettings,
  PhotoPoint,
  PhotoRange,
  PhotoSettings,
  PhotoState,
} from '../../src/html/index.js';
import { mediaError } from '../../src/html/media-devices.js';
import { FakeUsb } from '../../test/fake-usb.js';
import { RunnerBluetooth } from './fake-bluetooth.js';

/** What a line of a mock's starts with. */
export const FAKE = '\u0001FAKE';

/** The tests whose mocks are here, by their directory. */
const MOCKED =
  /^\/(?:battery-status|idle-detection|contacts|managed|webusb|shape-detection|mediacapture-image)\//;

/** WebOTP's mock, which its tests ask a browser to bring: what each request
 *  is to be answered with, in order. */
const OTP_HELPER = '/credential-management/support/otpcredential-helper.js';
const OTP_MOCK = `const say = (o) => console.log(${JSON.stringify(FAKE)} + JSON.stringify(o));
  export const Status = { SUCCESS: 0, UNHANDLED_REQUEST: 1, CANCELLED: 2, ABORTED: 3 };
  export function expectOTPRequest() {
    return { async andReturn(callback) {
      const { status, otp } = await callback();
      say({ otp: status === Status.SUCCESS ? otp : null });
    } };
  }`;

const SAY = `const say = (o) => console.log(${JSON.stringify(FAKE)} + JSON.stringify(o));`;

const MOCKS: Record<string, string> = {
  'mock-battery-monitor.js': `${SAY}
    let last = null;
    const TIMES = (v) => (v === Infinity ? null : v);
    export const mockBatteryMonitor = {
      start() {},
      stop() {},
      reset() { last = null; say({ battery: null }); },
      setBatteryStatus(charging, chargingTime, dischargingTime, level) {
        last = { charging, chargingTime, dischargingTime, level };
        say({ battery: { ...last, chargingTime: TIMES(chargingTime), dischargingTime: TIMES(dischargingTime) } });
      },
      verifyBatteryStatus(manager) {
        assert_not_equals(manager, undefined);
        assert_not_equals(last, null);
        for (const name of Object.keys(last)) assert_equals(manager[name], last[name]);
      },
    };`,
  // each detector that starts is a monitor added, which the handler a test
  // expects it with answers with a state, and may tell of others after
  'mock-idle-detection.js': `${SAY}
    self.IdleDetectorError = { SUCCESS: 0, PERMISSION_DISABLED: 1 };
    self.addMonitor = function addMonitor() { throw new Error('expected to be overriden by tests'); };
    let handler = null;
    self.expect = () => ({ andReturn(callback) { handler = callback; } });
    const stateOf = (s) => ({ user: s.idleTime ? 'idle' : 'active', screen: s.screenLocked ? 'locked' : 'unlocked' });
    say({ idle: 'mocked' });
    (async () => {
      for (;;) {
        const r = await fetch('/__testdriver__/idle-monitor', { method: 'POST', body: '{}' });
        const { id } = await r.json();
        const { state } = await handler({ update: (s) => say({ idle: id, state: stateOf(s) }) });
        say({ idle: id, state: stateOf(state) });
      }
    })().catch(() => {});`,
  'contacts_manager_mock.js': `${SAY}
    const bytes = async (b) => btoa(String.fromCharCode(...new Uint8Array(await b.arrayBuffer())));
    self.WebContactsTest = class {
      setSelectedContacts(contacts) {
        if (!(contacts ?? []).some((c) => c.icon)) return say({ contacts });
        say({ contacts: 'coming' });
        Promise.all(contacts.map(async (c) => ({
          ...c,
          icon: await Promise.all((c.icon ?? []).map(async (b) => ({ type: b.type, b: await bytes(b) }))),
        }))).then((contacts) => say({ contacts }));
      }
    };`,
  // each detector's mock, whose answers are the ones Chromium's have: what the
  // page's detector was handed is told to the page as its mock waits for it
  ...Object.fromEntries(
    (
      [
        ['mock-facedetection.js', 'faces', 'FaceDetection', 'Provider'],
        [
          'mock-barcodedetection.js',
          'barcodes',
          'BarcodeDetection',
          'Provider',
        ],
        ['mock-textdetection.js', 'text', 'TextDetection', ''],
      ] as const
    ).map(([file, kind, name, suffix]) => [
      file,
      `${SAY}
    self.${name}Test = (() => {
      let mock = null;
      class Mock {
        ask = null;
        getFrameData() { return this.ask.pixels; }
        getMaxDetectedFaces() { return this.ask.options.maxDetectedFaces; }
        getFastMode() { return this.ask.options.fastMode; }
        getFormats() { return this.ask.options.formats; }
        setIsReady(ready) { say({ shapes: '${kind}', ready }); }
        simulateNoImplementation() { say({ shapes: '${kind}', none: true }); }
      }
      (async () => {
        for (;;) {
          const r = await fetch('/__testdriver__/shapes-${kind}', { method: 'POST', body: '{}' });
          const ask = await r.json();
          const bytes = Uint8Array.from(atob(ask.data), (c) => c.charCodeAt(0));
          ask.pixels = new Uint32Array(bytes.buffer);
          if (mock) mock.ask = ask;
          say({ shapes: '${kind}', answered: ask.id });
        }
      })().catch(() => {});
      return class {
        async initialize() { mock = new Mock(); say({ shapes: '${kind}', mocked: true }); }
        async reset() {
          mock = null;
          say({ shapes: '${kind}', mocked: false });
          await new Promise((go) => setTimeout(go, 0));
        }
        Mock${name}${suffix}() { return mock; }
      };
    })();`,
    ]),
  ),
  // WebUSB's test API (https://wicg.github.io/webusb/test/), whose devices
  // are the runner's: a chooser and a closed connection are told to the page
  // as it asks for the next
  // the runner has one set of devices, so a frame only says it is loaded
  'webusb-child-test.js': `if (self.window && parent !== self) {
      // once its scripts listen, and before its frame's \`load\`
      addEventListener('DOMContentLoaded', () => parent.postMessage({ type: 'ReadyForAttachment' }, '*'));
    }`,
  'webusb-test.js': `${SAY}
    (() => {
      let next = 0;
      let listening = false;
      const fakes = new Map();
      const listen = async () => {
        for (;;) {
          const r = await fetch('/__testdriver__/usb-event', { method: 'POST', body: '{}' });
          const event = await r.json();
          if (event.closed !== undefined) {
            fakes.get(event.closed)?.onclose?.();
            continue;
          }
          const { choose, filters, exclusionFilters } = event;
          const answer = (device) => say({ usb: 'chose', choose, id: device?.id ?? null });
          const handler = navigator.usb.test.onrequestdevice;
          if (!handler) { answer(null); continue; }
          handler({ filters, exclusionFilters, respondWith: (value) =>
            Promise.resolve(value).then(answer, () => answer(null)) });
        }
      };
      navigator.usb.test = {
        onrequestdevice: undefined,
        async initialize() {
          if (!listening) { listening = true; listen().catch(() => {}); }
          await navigator.usb.getDevices();
        },
        attachToContext(context) {
          if (context.constructor.name === 'Worker') return Promise.resolve();
          return new Promise((resolve) => {
            const ready = (event) => {
              if (event.data?.type !== 'ReadyForAttachment') return;
              removeEventListener('message', ready);
              resolve();
            };
            addEventListener('message', ready);
          });
        },
        addFakeDevice(init) {
          const id = 'fake' + next++;
          const fake = { id, onclose: null, disconnect() {
            setTimeout(() => say({ usb: 'remove', id }), 0);
          }, failNextOperation(call) { say({ usb: 'next', id, call, to: 'fail' });
          }, stallNextOperation(call) { say({ usb: 'next', id, call, to: 'stall' });
          }, setNextTransferStatus(to) { say({ usb: 'next', id, call: 'transfer', to });
          } };
          fakes.set(id, fake);
          setTimeout(() => say({ usb: 'add', id, init }), 0);
          return fake;
        },
        reset() {
          return new Promise((resolve) => setTimeout(() => {
            say({ usb: 'reset' });
            resolve();
          }, 0));
        },
      };
    })();`,
  // a page's \`navigator.managed\` hears its host from when it is made
  'mock-managed-config.js': `${SAY}
    self.ManagedConfigTest = class {
      initialize() { say({ managed: null }); }
      setManagedConfig(config) { say({ managed: config }); }
      async nextObserverAdded() {}
    };`,
};

/**
 * What Chromium's own `mock-imagecapture.js`, used as it is, imports and asks
 * of Mojo: the enums by number, and a receiver whose mock is asked what the
 * page's camera is asked (`FakePhotos`).
 */
const IMAGE_CAPTURE_MOJOM = `${SAY}
  export const MeteringMode = { NONE: 0, MANUAL: 1, SINGLE_SHOT: 2, CONTINUOUS: 3 };
  export const RedEyeReduction = { NEVER: 0, ALWAYS: 1, CONTROLLABLE: 2 };
  export const FillLightMode = { OFF: 0, AUTO: 1, FLASH: 2 };
  export const BackgroundBlurMode = { OFF: 0, BLUR: 1 };
  export const ImageCapture = { $interfaceName: 'media.mojom.ImageCapture' };
  let mock = null;
  export class ImageCaptureReceiver {
    constructor(of) {
      this.$ = {
        bindHandle() { mock = of; say({ photo: 'mocked' }); },
        close() { mock = null; say({ photo: 'gone' }); },
      };
    }
  }
  self.MojoInterfaceInterceptor = class {
    // asked for the interface later, once the mock has its receiver
    start() { queueMicrotask(() => this.oninterfacerequest({})); }
    stop() {}
  };
  (async () => {
    for (;;) {
      const r = await fetch('/__testdriver__/photo', { method: 'POST', body: '{}' });
      const { id, ask, settings } = await r.json();
      let answer = null;
      if (mock && ask === 'state') answer = (await mock.getPhotoState('')).state;
      if (mock && ask === 'set') answer = await mock.setPhotoOptions('', settings);
      if (mock && ask === 'take') {
        const { blob } = await mock.takePhoto('');
        answer = { type: blob.mimeType, size: blob.data.length };
      }
      say({ photo: id, answer });
    }
  })().catch(() => {});`;

/** What a script's address is answered with for a page at `page`, or null
 *  for what WPT's server answers. */
export function mockAt(path: string, page: string): string | null {
  if (path === OTP_HELPER) return OTP_MOCK;
  if (!MOCKED.test(new URL(page).pathname)) return null;
  if (path === '/gen/media/capture/mojom/image_capture.mojom.m.js') {
    return IMAGE_CAPTURE_MOJOM;
  }
  const mock = /^\/resources\/chromium\/([\w-]+\.js)$/.exec(path)?.[1];
  return (mock && MOCKS[mock]) || null;
}

/** `/resources/test-only-api.js` for such a page: WPT's own, once the page
 *  has the one name by which it tells that there are mocks to load. */
export function testOnlyApi(path: string, page: string, own: string): string {
  return path === '/resources/test-only-api.js' &&
    MOCKED.test(new URL(page).pathname)
    ? `self.MojoInterfaceInterceptor ??= class {};\n${own}`
    : own;
}

/** The system fonts WPT's font access tests know, one a platform: each
 *  Ahem's file under its name. */
const FONTS: [platform: RegExp, name: string, full: string, family: string][] =
  [
    [/Mac/, 'Menlo-Regular', 'Menlo Regular', 'Menlo'],
    [/Mac/, 'Monaco', 'Monaco', 'Monaco'],
    [/Win/, 'Verdana', 'Verdana', 'Verdana'],
    [/Linux/, 'Ahem', 'Ahem', 'Ahem'],
  ];

/** What a transfer that ends so is told its page as. */
const TRANSFER_ERRORS: Record<string, string> = {
  'transfer-error': 'NetworkError',
  'permission-denied': 'SecurityError',
  timeout: 'TimeoutError',
  cancelled: 'AbortError',
  disconnect: 'NotFoundError',
};
const TRANSFERS = [
  'controlTransferIn',
  'controlTransferOut',
  'transferIn',
  'transferOut',
  'isochronousTransferIn',
  'isochronousTransferOut',
];

/** WPT's fake USB devices, and the chooser the page's test answers. */
class RunnerUsb extends FakeUsb {
  private readonly _ids = new Set<string>();
  private readonly _events: object[] = [];
  private _waiting: ((event: object) => void) | null = null;
  private readonly _choosing = new Map<
    number,
    (device: HtmlUsbDevice | null) => void
  >();
  private _nextChoice = 1;
  private readonly _devicesNow = (): Promise<HtmlUsbDevice[]> => this.devices();

  constructor() {
    super();
    // every device is the page's, as Chromium's mocks have it
    this.managed = true;
    this.onClosed = (id) => this._push({ closed: id });
  }

  private _push(event: object): void {
    if (this._waiting) {
      this._waiting(event);
      this._waiting = null;
    } else this._events.push(event);
  }

  nextEvent(): Promise<object> {
    const event = this._events.shift();
    if (event) return Promise.resolve(event);
    return new Promise((resolve) => (this._waiting = resolve));
  }

  override choose(
    _devices: readonly HtmlUsbDevice[],
    request: HtmlUsbRequest,
  ): Promise<HtmlUsbDevice | null> {
    const choose = this._nextChoice++;
    this._push({
      choose,
      filters: request.filters,
      exclusionFilters: request.exclusionFilters,
    });
    return new Promise((resolve) => this._choosing.set(choose, resolve));
  }

  async said(said: {
    usb: 'add' | 'remove' | 'reset' | 'chose' | 'next';
    id?: string | null;
    call?: string;
    to?: string;
    choose?: number;
    init?: Record<string, unknown>;
  }): Promise<void> {
    switch (said.usb) {
      case 'add': {
        const init = said.init as unknown as HtmlUsbDeviceDescriptor & {
          activeConfigurationValue: number;
        };
        this._ids.add(said.id!);
        this.attach(said.id!, {
          ...init,
          configurationValue: init.activeConfigurationValue || null,
        });
        return;
      }
      case 'remove':
        this._ids.delete(said.id!);
        this.detach(said.id!);
        return;
      case 'reset':
        for (const id of this._ids) this.detach(id);
        this._ids.clear();
        return;
      case 'next': {
        const { id, call, to } = said as {
          id: string;
          call: string;
          to: string;
        };
        const failed = (name: string) => () =>
          Promise.reject(Object.assign(new Error(to), { name }));
        if (call !== 'transfer') {
          this.next.set(
            `${id} ${call}`,
            to === 'stall'
              ? () => new Promise(() => {})
              : failed(call === 'open' ? 'SecurityError' : 'NetworkError'),
          );
          return;
        }
        const error = TRANSFER_ERRORS[to];
        // the next transfer, whichever it is
        const end = (): Promise<unknown> => {
          for (const kind of TRANSFERS) this.next.delete(`${id} ${kind}`);
          return error
            ? failed(error)()
            : Promise.resolve({ status: to, bytesWritten: 0 });
        };
        for (const kind of TRANSFERS) this.next.set(`${id} ${kind}`, end);
        return;
      }
      case 'chose': {
        const chosen = (await this._devicesNow()).find((d) => d.id === said.id);
        this._choosing.get(said.choose!)?.(chosen ?? null);
        this._choosing.delete(said.choose!);
      }
    }
  }
}

type ShapeKind = 'faces' | 'barcodes' | 'text';

const box = (at: number, size: number) => ({
  boundingBox: { x: at, y: at, width: size, height: size },
});
const textAt = (rawValue: string, at: number, size: number) => ({
  rawValue,
  ...box(at, size),
  cornerPoints: [
    { x: at, y: at },
    { x: at + size, y: at },
    { x: at + size, y: at + size },
    { x: at, y: at + size },
  ],
});
const at = (...xy: [number, number][]) => xy.map(([x, y]) => ({ x, y }));

/** What Chromium's mocks find in any picture. */
const FOUND = {
  faces: [
    {
      ...box(1, 100),
      landmarks: [
        { type: 'eye', locations: at([4, 5]) },
        {
          type: 'eye',
          locations: at(
            [4, 5],
            [5, 4],
            [6, 3],
            [7, 4],
            [8, 5],
            [7, 6],
            [6, 7],
            [5, 6],
          ),
        },
      ],
    },
    {
      ...box(2, 200),
      landmarks: [
        { type: 'nose', locations: at([100, 50]) },
        {
          type: 'nose',
          locations: at(
            [80, 50],
            [70, 60],
            [60, 70],
            [70, 60],
            [80, 70],
            [90, 80],
            [100, 70],
            [90, 60],
            [80, 50],
          ),
        },
      ],
    },
    { ...box(3, 300), landmarks: [] },
  ],
  barcodes: [
    { ...textAt('cats', 1, 100), format: 'qr_code' },
    { ...textAt('dogs', 2, 50), format: 'code_128' },
  ],
  text: [textAt('cats', 1, 100), textAt('dogs', 2, 50)],
};

/** The detectors of a test: nothing found, but where its mock is on. */
class FakeShapes {
  private readonly _mocked = new Set<ShapeKind>();
  private _none = false;
  private _ready = true;
  private _next = 1;
  private readonly _asked = new Map<number, () => void>();
  private readonly _events = new Map<ShapeKind, object[]>();
  private readonly _waiting = new Map<ShapeKind, (event: object) => void>();

  said(said: {
    shapes: ShapeKind;
    mocked?: boolean;
    none?: boolean;
    ready?: boolean;
    answered?: number;
  }): void {
    if (said.answered !== undefined) this._asked.get(said.answered)?.();
    if (said.none) this._none = true;
    if (said.ready !== undefined) this._ready = said.ready;
    if (said.mocked === undefined) return;
    this._none = false;
    this._ready = true;
    if (said.mocked) this._mocked.add(said.shapes);
    else this._mocked.delete(said.shapes);
  }

  /** The next picture a detector is handed, for its mock. */
  nextAsk(kind: ShapeKind): Promise<object> {
    const event = this._events.get(kind)?.shift();
    if (event) return Promise.resolve(event);
    return new Promise((resolve) => this._waiting.set(kind, resolve));
  }

  private async _detect<K extends ShapeKind>(
    kind: K,
    image: HtmlShapeImage,
    options?: unknown,
  ): Promise<never> {
    if (!this._mocked.has(kind)) return [] as never;
    const id = this._next++;
    const event = {
      id,
      options,
      data: Buffer.from(image.data).toString('base64'),
    };
    const waiting = this._waiting.get(kind);
    if (waiting) {
      this._waiting.delete(kind);
      waiting(event);
    } else {
      this._events.set(kind, [...(this._events.get(kind) ?? []), event]);
    }
    await new Promise<void>((go) => this._asked.set(id, go));
    this._asked.delete(id);
    return FOUND[kind] as never;
  }

  readonly shapes: HtmlShapes = {
    faces: {
      detect: (image, options) => this._detect('faces', image, options),
    },
    barcodes: {
      formats: async () =>
        this._none ? [] : ['aztec', 'data_matrix', 'qr_code'],
      detect: (image, options) => this._detect('barcodes', image, options),
    },
    text: {
      ready: async () => this._ready,
      detect: (image) => this._detect('text', image),
    },
  };
}

const METERING: MeteringMode[] = [
  'none',
  'manual',
  'single-shot',
  'continuous',
];
const LIGHTS = ['off', 'auto', 'flash'] as const;
const RED_EYE = ['never', 'always', 'controllable'] as const;
const MODES = [
  ['whiteBalanceMode', 'WhiteBalanceMode'],
  ['exposureMode', 'ExposureMode'],
  ['focusMode', 'FocusMode'],
] as const;
const RANGES = [
  'exposureCompensation',
  'exposureTime',
  'colorTemperature',
  'iso',
  'brightness',
  'contrast',
  'saturation',
  'sharpness',
  'focusDistance',
  'pan',
  'tilt',
  'zoom',
] as const;

/** The controls of every picture's source while a test's
 *  `mock-imagecapture.js` stands for them, and none otherwise. */
class FakePhotos {
  private _mocked = false;
  private _next = 1;
  private readonly _asked = new Map<number, (answer: unknown) => void>();
  private readonly _events: object[] = [];
  private _waiting: ((event: object) => void) | null = null;

  said(said: { photo: 'mocked' | 'gone' | number; answer?: unknown }): void {
    if (typeof said.photo === 'number') {
      this._asked.get(said.photo)?.(said.answer);
      this._asked.delete(said.photo);
    } else this._mocked = said.photo === 'mocked';
  }

  /** What the mock is asked next. */
  nextAsk(): Promise<object> {
    const event = this._events.shift();
    if (event) return Promise.resolve(event);
    return new Promise((resolve) => (this._waiting = resolve));
  }

  private async _ask(
    ask: 'state' | 'set' | 'take',
    settings?: object,
  ): Promise<Record<string, unknown>> {
    const event = { id: this._next++, ask, settings };
    const answer = new Promise((go) => this._asked.set(event.id, go));
    if (this._waiting) this._waiting(event);
    else this._events.push(event);
    this._waiting = null;
    const said = (await answer) as Record<string, unknown> | null;
    if (!said || said.success === false) {
      throw mediaError('NotReadableError', 'The camera did not answer.');
    }
    return said;
  }

  /** Mojo's `PhotoSettings`: each member with a `has` of its own. */
  private async _set(
    settings: PhotoControlSettings & PhotoSettings,
  ): Promise<void> {
    const out: Record<string, unknown> = { pointsOfInterest: [] };
    for (const [name, v] of Object.entries(settings)) {
      if (name === 'pointsOfInterest') {
        out[name] = v;
        continue;
      }
      const as =
        name === 'imageWidth'
          ? 'width'
          : name === 'imageHeight'
            ? 'height'
            : name;
      out[`has${as[0].toUpperCase()}${as.slice(1)}`] = true;
      out[as] = name.endsWith('Mode')
        ? name === 'fillLightMode'
          ? LIGHTS.indexOf(v as 'off')
          : METERING.indexOf(v as MeteringMode)
        : v;
    }
    await this._ask('set', out);
  }

  private async _state(): Promise<PhotoState> {
    const s = (await this._ask('state')) as Record<
      string,
      PhotoRange & { current: number }
    >;
    const of = s as Record<string, unknown>;
    const range = ({ min, max, step }: PhotoRange): PhotoRange => ({
      min,
      max,
      step,
    });
    const capabilities: PhotoControlCapabilities = {};
    const settings: PhotoControlSettings = {
      pointsOfInterest: of.pointsOfInterest as PhotoPoint[],
    };
    for (const [name, key] of MODES) {
      capabilities[name] = (of[`supported${key}s`] as number[]).map(
        (i) => METERING[i],
      );
      settings[name] = METERING[of[`current${key}`] as number];
    }
    for (const name of RANGES) {
      // empty where the mock's page may not have it
      if (s[name]?.min === undefined) continue;
      capabilities[name] = range(s[name]);
      settings[name] = s[name].current;
    }
    if (of.supportsTorch) {
      capabilities.torch = true;
      settings.torch = !!of.torch;
    }
    return {
      capabilities,
      settings,
      photo: {
        redEyeReduction: RED_EYE[Number(of.redEyeReduction)],
        imageHeight: range(s.height),
        imageWidth: range(s.width),
        fillLightMode: (of.fillLightMode as number[]).map((i) => LIGHTS[i]),
      },
      photoSettings: {
        imageHeight: s.height.current,
        imageWidth: s.width.current,
      },
    };
  }

  private readonly _controls: PhotoControls = {
    state: () => this._state(),
    set: (settings) => this._set(settings),
    take: async (settings) => {
      await this._set(settings);
      const { type, size } = await this._ask('take');
      return { type: String(type), bytes: new Uint8Array(Number(size)) };
    },
  };

  readonly photo = (): PhotoControls | null =>
    this._mocked ? this._controls : null;
}

/** The machine one test is shown on. */
export class FakeDevices {
  readonly usb = new RunnerUsb();
  readonly shapes = new FakeShapes();
  readonly photos = new FakePhotos();

  private _battery: HtmlBatteryStatus | null = null;
  private _idle: 'here' | 'mocked' = 'here';
  private readonly _monitors = new Map<
    number,
    (state: HtmlIdleState) => void
  >();
  private _nextMonitor = 1;
  readonly bluetooth = new RunnerBluetooth();
  /** Monitors a mock has yet to be told of, and the mock waiting for one. */
  private readonly _added: number[] = [];
  private _waiting: ((id: number) => void) | null = null;
  private _contacts: HtmlContact[] | null | 'coming' = [];
  private _come: (() => void)[] = [];
  private _managed: Record<string, unknown> | null = null;
  private readonly _codes: (string | null)[] = [];
  /** What `set_virtual_wallet_behavior` set: how a wallet answers. */
  walletDoes: {
    action: string;
    protocol?: string | null;
    response?: unknown;
  } = { action: 'wait' };

  constructor(
    private readonly _platform: string,
    private readonly _ahem: () => Promise<Uint8Array>,
    private readonly _moved: (what: 'battery' | 'managed') => void,
  ) {}

  /** A line of a mock's, once it is known for one. */
  heard(text: string): void {
    const said = JSON.parse(text.slice(FAKE.length)) as {
      usb?: 'add' | 'remove' | 'reset' | 'chose' | 'next';
      battery?: HtmlBatteryStatus | null;
      idle?: 'mocked' | number;
      state?: HtmlIdleState;
      contacts?:
        | 'coming'
        | null
        | (Omit<HtmlContact, 'icon'> & {
            icon?: { type: string; b: string }[];
          })[];
      managed?: Record<string, unknown> | null;
      otp?: string | null;
      shapes?: ShapeKind;
      photo?: 'mocked' | 'gone' | number;
    };
    if (said.otp !== undefined) this._codes.push(said.otp);
    else if (said.photo !== undefined) {
      this.photos.said(said as Parameters<FakePhotos['said']>[0]);
    } else if (said.shapes !== undefined) {
      this.shapes.said(said as Parameters<FakeShapes['said']>[0]);
    } else if (said.usb !== undefined) {
      void this.usb.said(said as Parameters<RunnerUsb['said']>[0]);
    } else if (said.battery !== undefined) {
      this._battery = said.battery;
      if (said.battery) this._moved('battery');
    } else if (said.idle === 'mocked') this._idle = 'mocked';
    else if (said.idle !== undefined) {
      if (said.state) this._monitors.get(said.idle)?.(said.state);
    } else if (said.contacts !== undefined) {
      const { contacts } = said;
      this._contacts = Array.isArray(contacts)
        ? contacts.map((c) => ({
            ...c,
            icon: (c.icon ?? []).map((i) => ({
              type: i.type,
              bytes: Buffer.from(i.b, 'base64'),
            })),
          }))
        : contacts;
      if (contacts !== 'coming') for (const go of this._come.splice(0)) go();
    } else if (said.managed !== undefined) {
      this._managed = said.managed;
      if (said.managed) this._moved('managed');
    }
  }

  /** The next monitor a detector adds, for the mock that answers it. */
  nextMonitor(): Promise<number> {
    const id = this._added.shift();
    if (id !== undefined) return Promise.resolve(id);
    return new Promise((resolve) => (this._waiting = resolve));
  }

  readonly devices: Pick<
    HtmlDevices,
    | 'battery'
    | 'idle'
    | 'fonts'
    | 'eyeDropper'
    | 'contacts'
    | 'filePickers'
    | 'managed'
    | 'wallet'
    | 'oneTimeCode'
    | 'shapes'
  > = {
    wallet: {
      request: async () => {
        const { action, protocol, response } = this.walletDoes;
        if (action === 'decline') return null;
        if (action !== 'respond') return new Promise(() => {});
        return { protocol: protocol ?? '', data: response };
      },
    },
    oneTimeCode: () => {
      const code = this._codes.shift();
      return code === undefined ? new Promise(() => {}) : Promise.resolve(code);
    },
    shapes: this.shapes.shapes,
    battery: () => this._battery,
    // the user who runs a test is there, but where one makes up another
    idle: {
      watch: (_threshold, listener) => {
        if (this._idle === 'here') {
          listener({ user: 'active', screen: 'unlocked' });
          return () => {};
        }
        const id = this._nextMonitor++;
        this._monitors.set(id, listener);
        if (this._waiting) {
          this._waiting(id);
          this._waiting = null;
        } else this._added.push(id);
        return () => void this._monitors.delete(id);
      },
    },
    fonts: async () =>
      FONTS.filter(([platform]) => platform.test(this._platform)).map(
        ([, postscriptName, fullName, family]): HtmlLocalFont => ({
          postscriptName,
          fullName,
          family,
          style: 'Regular',
          bytes: this._ahem,
        }),
      ),
    // a user who has yet to pick anything
    eyeDropper: () => new Promise(() => {}),
    filePickers: {
      show: () => new Promise(() => {}),
      mayWrite: async () => false,
    },
    contacts: {
      properties: () => ['address', 'email', 'icon', 'name', 'tel'],
      select: async () => {
        while (this._contacts === 'coming') {
          await new Promise<void>((go) => this._come.push(go));
        }
        return this._contacts;
      },
    },
    managed: async () => this._managed,
  };
}
