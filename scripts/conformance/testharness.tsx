// One shard of a web-platform-tests run through <Html scripts>: each test
// loaded from WPT's own server (`./wpt serve`) as the example browser loads
// a page — `HtmlNetwork` for the document and what it asks for, the page's
// scripts in the engine — and its outcome read back the way WPT's runner
// reads a browser's.
//
//   node --import tsx scripts/conformance/testharness.tsx <list> <out.jsonl>
//
// <list> is a file of test paths as wpt.fyi names them (`a/b.any.html`,
// `c.html?variant`), one a line; `interop.ts` writes it and shards it. One
// JSON line per test on <out.jsonl>.
//
// - **testharness.js tests** report through the `testharnessreport.js` this
//   host answers in place of the checkout's stub, as wptrunner does: every
//   subtest's outcome and the harness's status, written to the console,
//   which `scripts.log` hears.
// - **Reftests** are rendered with their scripts on, held until
//   `reftest-wait` is gone, read back at 800×600 and compared with their
//   reference within the `fuzzy` the test allows.
// - **Ahem is a system font**, as wptrunner's `--install-fonts` installs
//   WPT's `fonts/Ahem.ttf` for every browser wpt.fyi runs: a test may name
//   it with no `@font-face`.
// - **Crashtests** pass when the document loads and the renderer neither
//   throws nor hangs.
// - **`test_driver`** is answered by this host: the vendor script it loads
//   sends each command to a path the page's `fetch` reaches the host
//   through, and the host injects the input into the in-process X server,
//   or sends it through XTEST under `WPT_DISPLAY` (`xvfb.ts`).
//   `set_permission` for a camera, a microphone or a display sets what the
//   test's fake devices answer. `get_computed_role` and `get_computed_label`
//   name the element by its path from the document and are answered by the
//   handle's `accessibility()`, what `<Html>` tells an assistive technology.
//   `set_device_posture` and `set_display_features` emulate a folding
//   screen through `foldingScreen`.
//   A video's Picture-in-Picture window opens, 400 pixels wide at its aspect.
//   `get_all_cookies` and `get_named_cookie` answer from the test's jar,
//   as WebDriver serializes a cookie; `create_window` opens a window at
//   `about:blank` and answers its handle, and `navigate` loads an address
//   in the window a handle or a WindowProxy names, as its user would.
// - **Media devices are fake**, as wptrunner runs a browser with fake
//   devices: a camera drawing a test pattern, a microphone playing a tone
//   and a screen (`fakeMediaDevices`), a fresh set a test. Their permission
//   is a `prompt` answered yes, as wptrunner's fake UI answers it, until
//   `set_permission` says otherwise.
// - **A test's own navigations** — `location`, `navigation.navigate()`,
//   `history` past its document's entries, `reload()` — load into the place
//   the test was shown, each document the next of one session history a
//   test (`HtmlSessionHistory`), as a browser's tab holds them. A frame's
//   documents share one session of their own across loads, and a link or a form activated in the test's window
//   goes nowhere, as before: a test that left its own window would end its
//   harness, and a script's `a.click()` in a frame's document reaches
//   `onLink` with no point to tell it by.
// - **A window the test opens is a window** (`Tab`): `window.open`, and
//   anything else a page sends to a new tab, loads its address in a top-level
//   `<Html scripts>` of its own, with its own session history, laid out
//   beside the test's window where nothing is drawn, at the size its features
//   ask for. Its navigations are its own, as the test's are, a link
//   activated in it among them, and what its
//   harness reports is not the test's. One with an opener is linked to it
//   (`scripts.popups`), as wptrunner lets every popup through; one with
//   `noopener` has none. WPT's remote contexts (`/common/dispatcher/`) open
//   their pages so.
//
// - **Storage is each document's memory**, as a private window's is, but
//   with `WPT_PROFILE=<dir>`: a profile made fresh in it for the process,
//   which keeps IndexedDB in its SQLite store and lets a test's databases
//   outlast its document.
//
// The server's hosts are `web-platform.test` and its subdomains, which this
// process resolves to the loopback itself, so nothing on the machine has to
// change; `interop.ts` hands Node WPT's CA for the https ones.
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ThemeProvider, loadFont } from 'react-x11';
import { act, fakeVideoCodecs, renderX11 } from 'react-x11/test';
import type { RenderX11Options, RenderX11Result } from 'react-x11/test';
import type { Element } from 'domhandler';
import { Element as DomElement } from 'domhandler';
import * as DomUtils from 'domutils';

import { videoToolbox } from '../../test/videotoolbox.js';
import {
  BounceTracking,
  HtmlClientHints,
  CookieJar,
  Html,
  HtmlNetwork,
  HtmlProfile,
  HtmlServiceWorkers,
  HtmlSessionHistory,
  canPlayMedia,
  defaultStorage,
  domainMatch,
  fakeMediaDevices,
  isXmlType,
  memoryClipboard,
  memoryNotifications,
  memoryStorage,
  gpuWebGL,
  onnxWebNN,
  orientationAngle,
  pathMatch,
  shadowRootOf,
  useHtmlHandle,
} from '../../src/html/index.js';
import { MemoryIndexedDB } from '../../src/html/scripts/idb-memory.js';
import { dispositionOf } from '../../src/html/download.js';
import { WebFonts } from '../../src/html/fonts.js';
import { parseStylesheet } from '../../src/html/css/parse.js';
import {
  VirtualAuthenticator,
  base64url,
  fromBase64url,
} from '../../src/html/webauthn.js';
import type { HtmlPaymentAnswer } from '../../src/html/payments.js';
import type {
  AuthenticatorProtocol,
  AuthenticatorTransport,
  VirtualCredential,
} from '../../src/html/webauthn.js';
import type {
  HtmlDocumentHop,
  FakeMediaDevices,
  HtmlClipboard,
  HtmlHandle,
  HtmlNotifications,
  HtmlPermissionState,
  HtmlDisplay,
  HtmlDisplayFeature,
  HtmlScreenOrientation,
  HtmlDevices,
  HtmlSensorReading,
  HtmlPressureState,
  HtmlGeolocationCoordinates,
  HtmlPopup,
  HtmlNavigationSource,
  HtmlPopups,
  HtmlProps,
  HtmlScripts,
  HtmlStorage,
  ResourceClock,
  ResourceRequest,
} from '../../src/html/index.js';
import './wpt-hosts.js';
import { mkdtempSync } from 'node:fs';
import { oneFrameAtATime } from './one-frame.js';
import type { FrameNode } from './one-frame.js';
import { fuzzyOf } from './fuzzy.js';
import { rootWaits } from './reftest-wait.js';
import { isCrashtestName } from './test-kind.js';
import { connectDisplay, xtestServer } from './xvfb.js';
import {
  DRIVER,
  HOST,
  HTTP_PORT,
  CONSOLE_CALL,
  MARK,
  REPORTER,
  SHIFTED,
  TIMEOUT_MULTIPLIER,
  keysymOf,
  referenceUrl,
  referencesOf,
  urlFor,
} from './wpt-page.js';
import { FAKE, FakeDevices, mockAt, testOnlyApi } from './fake-devices.js';
import { RunnerHeadsets, XR_TEST } from './webxr-fake.js';

/**
 * `WPT_PROFILE=<dir>` runs every test with a profile's storage, made fresh
 * for this process in the directory: IndexedDB in its SQLite store, which a
 * run with none keeps in each document's memory. A test's databases outlast
 * its document there, as a browser's do.
 */
const PROFILE = process.env.WPT_PROFILE
  ? await HtmlProfile.open(mkdtempSync(`${process.env.WPT_PROFILE}/run-`))
  : null;
const h = React.createElement;
/** `navigator.ml` over ONNX Runtime, where `onnxruntime-node` is installed: 307
 *  MB, so it is no devDependency (`npm install --no-save -D onnxruntime-node`). */
const webnn = (await onnxWebNN()) ?? undefined;
/** A page's WebGL on this machine's GPU, where there is one. */
const webgl = (await gpuWebGL()) ?? undefined;

const WIDTH = 800;
const HEIGHT = 600;
/** The user agent a page reads and its requests send: one string, as a
 *  browser has it, since a test compares `navigator.userAgent` with the
 *  `User-Agent` its server was sent. */
/** A machine's client hints, as a browser on one says them. */
const CLIENT_HINTS = () =>
  new HtmlClientHints({
    values: () => ({
      deviceMemory: 8,
      viewport: { width: WIDTH, height: HEIGHT, devicePixelRatio: 1 },
      colorScheme: 'light',
      reducedMotion: false,
      reducedTransparency: false,
      connection: { rtt: 50, downlink: 10, effectiveType: '4g' },
    }),
  });
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) react-x11-components (wpt runner)';

const [listFile, outFile] = process.argv.slice(2);
let lastWorkers: HtmlServiceWorkers | null = null;
if (!listFile || !outFile) {
  console.error('usage: testharness.tsx <list> <out.jsonl>');
  process.exit(2);
}

/** What a thread does first that makes a page's synchronous requests, and
 *  this process has done as it loaded it. */
const THREAD_SETUP = new URL('./wpt-hosts.ts', import.meta.url).href;

// The generic families as files: Liberation where it is installed, and on a
// Mac the faces it is metric-compatible with.
const LIBERATION = '/usr/share/fonts/truetype/liberation';
const MAC = '/System/Library/Fonts/Supplemental';
/** The face `font-family: math` is, which a formula is set in where it names
 *  none (MathML Core's UA sheet): STIX Two Math, as Chrome sets one on a
 *  Mac, or Latin Modern Math where a TeX distribution has it. */
const MATH_FONT = [
  `${MAC}/STIXTwoMath.otf`,
  '/usr/share/fonts/opentype/stix/STIXTwoMath-Regular.otf',
  '/usr/share/texmf/fonts/opentype/public/lm-math/latinmodern-math.otf',
  '/usr/share/fonts/opentype/latinmodern-math/latinmodern-math.otf',
].find((file) => existsSync(file));
const FONTS: Record<string, string> = existsSync(LIBERATION)
  ? {
      serif: `${LIBERATION}/LiberationSerif-Regular.ttf`,
      'sans-serif': `${LIBERATION}/LiberationSans-Regular.ttf`,
      monospace: `${LIBERATION}/LiberationMono-Regular.ttf`,
    }
  : {
      serif: `${MAC}/Times New Roman.ttf`,
      'sans-serif': `${MAC}/Arial.ttf`,
      monospace: `${MAC}/Courier New.ttf`,
    };
if (MATH_FONT) FONTS.math = MATH_FONT;
/** A face behind the others for what none of them has, as a browser falls
 *  back to the system's: every face is a fallback candidate to ntk, and
 *  with only the three above, a U+3000 was the missing-glyph box, with ink,
 *  where Chrome finds a blank in a CJK face. */
const FALLBACK_FONT = [
  `${MAC}/Arial Unicode.ttf`,
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
].find((file) => existsSync(file));
if (FALLBACK_FONT) FONTS['Arial Unicode MS'] = FALLBACK_FONT;
/** The generic families' bold, italic and bold italic faces, which a
 *  browser's standard fonts have: with the regular face alone, text set
 *  bold was the regular, and italic the upright, so a page that asks for
 *  either under `font-synthesis: none` drew what it would have drawn
 *  without (WPT's standard-font-family-*, test-synthetic-italic). The four
 *  of each are registered with `loadFont` under the generic's own name: a
 *  name registered so is matched among its registered faces, ahead of the
 *  alias `renderX11` made, so the regular is registered again with them.
 *  And `system-ui`, a browser's user interface font, is the sans-serif's
 *  faces: with none, a list that named it went on to the next family, as
 *  though it were not there (WPT's system-ui, system-ui-ar, -ur). */
type Face = [family: string, file: string, weight: number, style: string];
const facesOf = (
  family: string,
  file: (face: 'Regular' | 'Bold' | 'Italic' | 'BoldItalic') => string,
): Face[] => [
  [family, file('Regular'), 400, 'normal'],
  [family, file('Bold'), 700, 'normal'],
  [family, file('Italic'), 400, 'italic'],
  [family, file('BoldItalic'), 700, 'italic'],
];
/** Times New Roman Bold Italic.ttf, and Times New Roman.ttf for the
 *  regular. */
const macFile = (stem: string) => (face: string) =>
  `${MAC}/${stem}${face === 'Regular' ? '' : ` ${face.replace('BoldItalic', 'Bold Italic')}`}.ttf`;
const FACES: Face[] = existsSync(LIBERATION)
  ? [
      ...facesOf('serif', (f) => `${LIBERATION}/LiberationSerif-${f}.ttf`),
      ...facesOf('sans-serif', (f) => `${LIBERATION}/LiberationSans-${f}.ttf`),
      ...facesOf('monospace', (f) => `${LIBERATION}/LiberationMono-${f}.ttf`),
      ...facesOf('system-ui', (f) => `${LIBERATION}/LiberationSans-${f}.ttf`),
    ]
  : [
      ...facesOf('serif', macFile('Times New Roman')),
      ...facesOf('sans-serif', macFile('Arial')),
      ...facesOf('monospace', macFile('Courier New')),
      ...facesOf('system-ui', macFile('Arial')),
    ];

const PALETTE = {
  text: '#000000',
  accent: '#0000ee',
  background: '#ffffff',
  surface: '#ffffff',
  border: '#808080',
  textMuted: '#000000',
};

interface Subtest {
  name: string;
  status: string;
  message?: string | null;
}

interface Outcome {
  test: string;
  kind: 'testharness' | 'reftest' | 'crashtest';
  status: string;
  message?: string | null;
  subtests?: Subtest[];
  diff?: number;
  ms: number;
  errors?: string[];
}

const HARNESS = ['OK', 'ERROR', 'TIMEOUT', 'PRECONDITION_FAILED'];
const SUBTEST = ['PASS', 'FAIL', 'TIMEOUT', 'NOTRUN', 'PRECONDITION_FAILED'];

/** What the page currently loaded is telling this host. */
interface Current {
  url: string;
  results: Map<string, Subtest>;
  done: { status: string; message: string | null; tests: Subtest[] } | null;
  errors: string[];
  /** What its console logged since the last call it told of, and the calls
   *  not handed back yet (`CONSOLE_CALL`). */
  logged?: string[];
  calls?: object[];
  loaded: boolean;
  /** Its cookies, which `delete_all_cookies` empties. */
  cookies: CookieJar;
  /** What `run_bounce_tracking_mitigations` runs. */
  bounces: BounceTracking;
  /** Its network, whose `globalPrivacyControl` WebDriver sets. */
  network: HtmlNetwork;
  /** Its devices, which `set_permission` changes. */
  media: FakeMediaDevices;
  /** What it may do, which `set_permission` changes: whatever it has not
   *  been given is `prompt`, and asking grants it, as a test run with
   *  nobody at the screen takes a browser's prompt as answered. */
  permissions: Record<string, HtmlPermissionState>;
  /** What hears a permission set. */
  watchers: Set<(name: string) => void>;
  /** Whether its windows are minimized (`minimize_window`), and what hears
   *  that change. */
  hidden: boolean;
  shownWatchers: Set<() => void>;
  /** The notifications it shows. */
  notifications: HtmlNotifications;
  /** The clipboard its page reaches, a fresh one for each test. */
  clipboard: HtmlClipboard;
  /** What its documents store (`testStorage`). */
  storage: HtmlStorage;
  /** The device posture `set_device_posture` emulates, or null for the
   *  machine's (`clear_device_posture`), and what hears it move. */
  posture: 'continuous' | 'folded' | null;
  deviceWatchers: Set<Parameters<NonNullable<HtmlDevices['watch']>>[0]>;
  /** What a test's own mocks make of the machine (`fake-devices.ts`). */
  fake: FakeDevices;
  /** The folds `set_display_features` emulates across the viewport, and
   *  what hears them and the posture move: the main window's `foldingScreen`. */
  features: HtmlDisplayFeature[];
  displayWatchers: Set<() => void>;
  /** How \`set_screen_orientation_override\` turned the screen, or null for
   *  a desktop's: the main window's \`screenOrientation\`, heard by
   *  \`displayWatchers\`. */
  orientation: HtmlScreenOrientation | null;
  /** The virtual sensors `create_virtual_sensor` made, by type. */
  sensors: Map<string, VirtualSensor>;
  /** The virtual authenticators `add_virtual_authenticator` made, first
   *  made first (WebAuthn 3, 11.3). */
  authenticators: VirtualAuthenticator[];
  /** What answers a payment to confirm (`set_spc_transaction_mode`). */
  spcMode: string;
  /** The headsets a WebXR test connected. */
  headsets: RunnerHeadsets;
  /** The virtual pressure sources `create_virtual_pressure_source` made,
   *  and what watches each source, made or not. */
  pressure: Map<
    string,
    { supported: boolean; latest: [string, number] | null }
  >;
  pressureWatches: Map<
    string,
    Set<(state: HtmlPressureState, time: number) => void>
  >;
  /** Where \`set_geolocation_override\` put the device, null where it says
   *  nothing or emulates \`positionUnavailable\`, and what watches it. */
  geolocation: HtmlGeolocationCoordinates | null;
  geolocationWatches: Set<() => void>;
}

/** A virtual sensor (Generic Sensor, 9.2): what it says of itself, its
 *  newest reading and when it was taken, and the watches on it. */
interface VirtualSensor {
  connected: boolean;
  minSamplingFrequency?: number;
  maxSamplingFrequency?: number;
  latest: { reading: HtmlSensorReading; time: number } | null;
  watches: Set<{
    frequency: number;
    listener: (reading: HtmlSensorReading, time: number) => void;
  }>;
}

/**
 * A test's storage: the process's, or `WPT_PROFILE`'s, with
 * `sessionStorage` of its own. A test's window is a top-level window of its
 * own, whose session storage nothing before it wrote and a window it opens
 * copies (HTML 12.2.2): shared with every test the process ran, a test that
 * left an item in it gave it to the window the next one opened.
 */
function testStorage(): HtmlStorage {
  return ownSession(PROFILE?.storage ?? defaultStorage());
}

/** A storage with `sessionStorage` of its own over `base`: a top-level
 *  window's, which a tab a page opened with no opener is too. Its IndexedDB
 *  is the test's, every document's of an origin as a browser's is, where
 *  `base` keeps none past a document. */
function ownSession(base: HtmlStorage): HtmlStorage {
  const session = memoryStorage();
  const indexedDB = base.indexedDB ?? new MemoryIndexedDB();
  return {
    local: (origin) => base.local(origin),
    session: (origin) => session.session(origin),
    ...(base.tell && { tell: (change) => base.tell!(change) }),
    ...(base.watch && { watch: (listener) => base.watch!(listener) }),
    indexedDB,
    ...(base.caches && { caches: base.caches }),
  };
}

let current: Current | null = null;
/** The sites that handle a scheme, each kept where the test accepts one. */
const protocolHandlers = {
  mode: '',
  urls: new Map<string, string>(),
  register({ scheme, url }: { scheme: string; url: string }): void {
    if (this.mode === 'autoAccept') this.urls.set(scheme, url);
  },
  unregister({ scheme, url }: { scheme: string; url: string }): void {
    if (this.urls.get(scheme) === url) this.urls.delete(scheme);
  },
  handler(scheme: string): string | null {
    return this.urls.get(scheme) ?? null;
  },
};
let handle: HtmlHandle | null = null;
let harness: RenderX11Result | null = null;
/** Brings the test's window a page opened that shows `url` to the front of
 *  the test's window, or puts every one back beside it where `url` is null:
 *  WebDriver acts in the window the element it is handed is in, and each
 *  window a page opens is drawn beside the test's, outside its window, where
 *  no pointer reaches. */
let fronting: ((url: string | null, asking: Asking | null) => boolean) | null =
  null;

/** The window a command came from: its tab id, null for the test's, its
 *  handle, and the address of the document in it that asked. */
interface Asking {
  tab: number | null;
  handle: HtmlHandle;
  client: string | undefined;
}

/**
 * Where a frame of another origin that asks for a pointer is in its window:
 * WebDriver's viewport is the frame's own there, and the vendor script in it
 * can read nothing of the window around it. Null where no frame of the
 * window's document was sent to the address.
 */
function frameCorner(asking: Asking): { x: number; y: number } | null {
  const doc = asking.handle.document;
  const client = asking.client?.split('#')[0];
  if (!doc || !client) return null;
  const base = asking.handle.base ?? undefined;
  for (const frame of DomUtils.getElementsByTagName('iframe', doc, true)) {
    let src: string;
    try {
      src = new URL(frame.attribs.src ?? '', base).href.split('#')[0];
    } catch {
      continue;
    }
    const rect = src === client ? asking.handle.elementRect(frame) : null;
    if (rect) return { x: rect.x, y: rect.y };
  }
  return null;
}
/** The test's windows as WebDriver reaches them: `create_window` opens one
 *  at `about:blank` and answers its handle, and `navigate` loads an address
 *  in the window a handle names, or the one that shows `at` (a
 *  WindowProxy's address), or the test's where neither is given. */
let windows: {
  create(): string;
  navigate(url: string, handle: string | null, at: string | null): boolean;
} | null = null;
/** The document's node, whose parent is the surface it is drawn on. */
let view: { parent?: { focus?(): void } | null } | null = null;

/** A document of a test's, as it was loaded. */
interface Loaded {
  source: string;
  baseUrl: string;
  charset: string;
  /** What the server sent it as. */
  contentType: string;
  headers?: [string, string][];
  redirects?: HtmlDocumentHop[];
  prefetched?: boolean;
  /** What its fetch was timed at, for its navigation entry. */
  timing?: ResourceClock;
  /** Its navigation's Early Hints (`HtmlScripts.earlyHints`). */
  earlyHints?: [string, string][];
  /** The document that sent the window to it (`HtmlScripts.sentBy`). */
  sentBy?: HtmlNavigationSource;
}

/**
 * A test's windows: the one it runs in, and those it opens, each a `Tab`.
 * Mounted once per test, so that what a test opened goes with it.
 */
function Run(props: {
  first: Loaded;
  network: HtmlNetwork;
  page: Current;
}): React.ReactElement {
  const [opened, setOpened] = useState<
    {
      id: number;
      url: string;
      popup?: HtmlPopup;
      name?: string;
      source?: HtmlNavigationSource;
      driver?: boolean;
      post?: Posted | null;
    }[]
  >([]);
  /** A popup's content size after `resizeTo`, keyed by the tab id. */
  const [sizes, setSizes] = useState<
    Record<number, { width: number; height: number }>
  >({});
  const count = useRef(0);
  /** The window in front of the test's, by its tab id. */
  const [front, setFront] = useState<number | null>(null);
  /** Each opened window's session, for the address it shows. */
  const sessions = useRef(new Map<number, HtmlSessionHistory>());
  if (props.page === current) {
    // the window a URL is shown in, or the one that asked where the URL is a
    // frame's of another origin in it, whose top it cannot name; whether it
    // was a window's
    fronting = (url, asking) => {
      const bare = (u: string) => u.split('#')[0];
      let id: number | null = null;
      if (url !== null) {
        for (const [tab, session] of sessions.current) {
          const at = session.current?.url;
          if (at && bare(at) === bare(url)) id = tab;
        }
        // a window still at the `about:blank` it opened with has no entry
        // of a session: the last opened, as its opener means by it
        if (id === null && bare(url) === 'about:blank') {
          id = opened.filter((w) => w.url === 'about:blank').at(-1)?.id ?? null;
        }
        if (id === null) {
          if (asking) setFront(asking.tab);
          return false;
        }
      }
      setFront(id);
      return true;
    };
  }
  const add = (
    url: string,
    popup?: HtmlPopup,
    name?: string,
    source?: HtmlNavigationSource,
    /** Whether WebDriver made it, and no page. */
    driver = false,
    post?: Posted | null,
  ) => {
    count.current += 1;
    const id = count.current;
    setOpened((all) => [
      ...all,
      { id, url, popup, name, source, driver, post },
    ]);
    return id;
  };
  const open = (
    url: string,
    name?: string,
    source?: HtmlNavigationSource,
    post?: Posted | null,
  ) => {
    if (props.page !== current) return;
    add(url, undefined, name, source, false, post);
  };
  /** How each window loads an address as its user would: the test's under
   *  0, each it opened under its tab id. */
  const loaders = useRef(new Map<number, (url: string) => void>());
  if (props.page === current) {
    windows = {
      create: () =>
        `window-${add('about:blank', undefined, undefined, undefined, true)}`,
      navigate: (url, handle, at) => {
        let id: number | null = handle
          ? Number(/^window-(\d+)$/.exec(handle)?.[1] ?? NaN)
          : null;
        if (id === null && at !== null) {
          const bare = (u: string) => u.split('#')[0];
          for (const [tab, session] of sessions.current) {
            const shows = session.current?.url;
            if (shows && bare(shows) === bare(at)) id = tab;
          }
          // no window of the test's shows it, and the test's own is never
          // taken for one by mistake
          if (id === null) return false;
        }
        const load = loaders.current.get(id ?? 0);
        if (!load) return false;
        load(url);
        return true;
      },
    };
  }
  const popups: HtmlPopups = {
    // as wptrunner runs a browser
    unblocked: true,
    open(popup) {
      if (props.page !== current) return false;
      const id = add(popup.url, popup);
      setSizes((all) => ({
        ...all,
        [id]: {
          width: popup.width || popup.features.width || WIDTH,
          height: popup.height || popup.features.height || HEIGHT,
        },
      }));
      popup.onResize((size) => {
        setSizes((all) => ({ ...all, [id]: size }));
      });
      return true;
    },
  };
  const closed = (id: number) => {
    sessions.current.delete(id);
    loaders.current.delete(id);
    setFront((f) => (f === id ? null : f));
    setOpened((all) => all.filter((tab) => tab.id !== id));
    setSizes((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
  };
  const tab = (
    main: boolean,
    first: Loaded | string,
    popup?: HtmlPopup,
    close?: () => void,
    name?: string,
    id?: number,
    source?: HtmlNavigationSource,
    driver = false,
    post?: Posted | null,
  ) =>
    h(Tab, {
      onSession:
        id === undefined
          ? undefined
          : (session: HtmlSessionHistory) => sessions.current.set(id, session),
      onLoader: (load: (url: string) => void) =>
        loaders.current.set(id ?? 0, load),
      first,
      id,
      network: props.network,
      page: props.page,
      main,
      open,
      popups,
      popup,
      close,
      name,
      source,
      post,
      driver,
    });
  return h(
    'box',
    { style: { flexDirection: 'column', flexGrow: 1 } },
    h(
      'box',
      {
        style: {
          width: WIDTH,
          height: HEIGHT,
          overflow: 'scroll',
          backgroundColor: '#ffffff',
          flexDirection: 'column',
        },
        scrollbar: false,
      },
      h(
        'box',
        { style: { flexDirection: 'column', flexGrow: 1 } },
        tab(true, props.first),
      ),
    ),
    // beside the test's window, where nothing is drawn: a window of its
    // own size, which its documents are laid out in
    ...opened.map(({ id, url, popup, name, source, driver, post }) =>
      h(
        'box',
        {
          key: id,
          style: {
            position: 'absolute',
            left: front === id ? 0 : WIDTH * id,
            top: 0,
            width: sizes[id]?.width ?? popup?.features.width ?? WIDTH,
            height: sizes[id]?.height ?? popup?.features.height ?? HEIGHT,
            overflow: 'scroll',
            backgroundColor: '#ffffff',
            flexDirection: 'column',
          },
          scrollbar: false,
        },
        h(
          'box',
          { style: { flexDirection: 'column', flexGrow: 1 } },
          tab(
            false,
            url,
            popup,
            () => closed(id),
            name,
            id,
            source,
            driver,
            post,
          ),
        ),
      ),
    ),
  );
}

/** How many documents a window keeps to show again as they were left
 *  (`backForwardCache`): as many as Chrome keeps on the desktop. */
const BFCACHE = 6;

/** A document a window shows or keeps: what it was loaded from, and its
 *  number in the window's session (`HtmlSessionEntry.document`) where that
 *  is known. */
interface WindowDoc {
  n: number;
  doc: Loaded;
  number?: number;
}

/**
 * What a window shows once its session changed: the document shown came
 * into the session under a number of its own, once its `<Html>` is in (as
 * its scripts start); a step to a document the session keeps shows that
 * one again; and a document neither shown, current nor kept goes. One on
 * its way in stays shown, and the one it will take the place of stays
 * mounted until it is in, so that it is told where it goes — and kept,
 * where it may be — as it goes.
 */
function follow(
  win: { docs: WindowDoc[]; shown: number },
  session: HtmlSessionHistory,
  mounted: ReadonlySet<number>,
): { docs: WindowDoc[]; shown: number } {
  const entry = session.current;
  if (!entry) return win;
  let docs = win.docs;
  const arriving = (d: WindowDoc) =>
    !mounted.has(d.n) || d.number === undefined;
  // the current entry's document, where none has its number, is the one
  // in last that has none
  if (!docs.some((d) => d.number === entry.document)) {
    const fresh = [...docs]
      .reverse()
      .find((d) => d.number === undefined && mounted.has(d.n));
    if (fresh) {
      docs = docs.map((d) =>
        d === fresh ? { ...d, number: entry.document } : d,
      );
    }
  }
  const newest = (number: number | undefined) =>
    [...docs].reverse().find((d) => d.number === number && mounted.has(d.n))?.n;
  const shownDoc = docs.find((d) => d.n === win.shown);
  const showing =
    shownDoc && arriving(shownDoc)
      ? win.shown
      : (newest(entry.document) ?? win.shown);
  const kept = new Set(session.kept);
  docs = docs.filter(
    (d) =>
      d.n === showing ||
      arriving(d) ||
      ((d.number === entry.document || kept.has(d.number!)) &&
        d.n === newest(d.number)),
  );
  const same =
    docs.length === win.docs.length && docs.every((d, i) => d === win.docs[i]);
  return same && showing === win.shown
    ? win
    : { docs: same ? win.docs : docs, shown: showing };
}

/** What a form sent a window to its address with. */
interface Posted {
  body: string | Uint8Array;
  contentType: string;
}

/**
 * A top-level window, as a browser's tab is: shows its first document — the
 * test's, or the address a window was opened at — and then whatever its
 * scripts navigate it to, each the next of one session history
 * (`HtmlSessionHistory`), in an `<Html>` of its own. A document left that
 * the session keeps to show again (its back-forward cache) stays mounted,
 * hidden and frozen, and a step back or forward to it shows it again. The
 * test's window hands its handle out and reads what the test's harness
 * reports; a window the test opened (`main` false) does neither.
 */
function Tab(props: {
  first: Loaded | string;
  /** Its tab id, where it is no window of the test's. */
  id?: number;
  network: HtmlNetwork;
  page: Current;
  main: boolean;
  open: (
    url: string,
    name?: string,
    source?: HtmlNavigationSource,
    post?: Posted | null,
  ) => void;
  popups: HtmlPopups;
  /** The window a page opened this is, with an opener. */
  popup?: HtmlPopup;
  /** It closed. */
  close?: () => void;
  /** What a tab was opened under. */
  name?: string;
  /** The document a tab was opened from. */
  source?: HtmlNavigationSource;
  /** Whether WebDriver made the window. */
  driver?: boolean;
  /** What a form opened it with. */
  post?: Posted | null;
  /** Hears the window's session, as it is made. */
  onSession?: (session: HtmlSessionHistory) => void;
  /** Hears how the window loads an address as its user would. */
  onLoader?: (load: (url: string) => void) => void;
}): React.ReactElement | null {
  const handleOf = useHtmlHandle();
  const { network, page, main, popup } = props;
  // a folding screen, as `set_device_posture` and `set_display_features`
  // emulate one: the main window's alone
  const [display, setDisplay] = useState<HtmlDisplay | undefined>(undefined);
  const [orientation, setOrientation] = useState<
    HtmlScreenOrientation | undefined
  >(undefined);
  useEffect(() => {
    if (!main) return;
    const watch = (): void => {
      setDisplay(
        page.posture || page.features.length
          ? { posture: page.posture ?? 'continuous', features: page.features }
          : undefined,
      );
      setOrientation(page.orientation ?? undefined);
    };
    page.displayWatchers.add(watch);
    return () => void page.displayWatchers.delete(watch);
  }, [main, page]);
  // a tab a page opened with no opener is a top-level window of its own,
  // with its own session storage; a popup's is its opener's, copied
  const [storage] = useState(() =>
    main || popup ? page.storage : ownSession(page.storage),
  );
  if (main) handle = handleOf;
  const [session] = useState(() => {
    const made = new HtmlSessionHistory(undefined, {
      backForwardCache: BFCACHE,
    });
    props.onSession?.(made);
    return made;
  });
  // the address of the entry shown, which a fragment the page went to
  // itself moves with no new document: what `baseUrl` hands `<Html>` for
  // `:target`, as the example browser's tab hands it the entry's address
  const [entryUrl, setEntryUrl] = useState<string | null>(null);
  const [win, setWin] = useState<{ docs: WindowDoc[]; shown: number }>({
    docs: popup
      ? // the `about:blank` it opened with, which no session has
        [
          {
            n: 0,
            doc: {
              source: '',
              baseUrl: 'about:blank',
              charset: 'utf-8',
              contentType: 'text/html',
            },
            number: 0,
          },
        ]
      : typeof props.first === 'string'
        ? []
        : [{ n: 0, doc: props.first }],
    shown: 0,
  });
  const { docs, shown } = win;
  // the documents whose `<Html>` is in, whose scripts have started
  const mounted = useRef(new Set<number>());
  useLayoutEffect(() => {
    mounted.current = new Set(docs.map((d) => d.n));
  });
  const seq = useRef(0);
  /** The window's next document, loaded from `url`: `number` is the one
   *  the session will know it by where that is known before it arrives —
   *  a reload's, the current entry's; a step's, its entry's. */
  const load = (
    url: string,
    number?: number,
    post?: { body: string | Uint8Array; contentType: string } | null,
    /** The document that sent the window there (`Sec-Fetch-Site`). */
    source?: HtmlNavigationSource,
  ) => {
    // a document of no response, as a browser makes one itself
    const blank: {
      source: string;
      url: string;
      status: number;
      type: string;
      charset: string;
      headers: [string, string][];
      redirects: HtmlDocumentHop[];
      prefetched: boolean;
      timing?: ResourceClock;
      earlyHints?: [string, string][];
    } = {
      source: '',
      url,
      status: 200,
      type: 'text/html',
      charset: 'utf-8',
      headers: [],
      redirects: [],
      prefetched: false,
    };
    const show = (doc: typeof blank) => {
      if (page !== current) return;
      // no content is no navigation (HTML 7.4.2.3.3): the window goes on
      // showing what it was, its initial `about:blank` among it
      if (doc.status === 204 || doc.status === 205) return;
      // at the fragment it was asked for, which a fetch's answer drops
      const hash = url.indexOf('#');
      const at =
        doc.url.includes('#') || hash < 0 ? doc.url : doc.url + url.slice(hash);
      const n = ++seq.current;
      setWin((w) => ({
        docs: [
          ...w.docs,
          {
            n,
            doc: {
              source: doc.source,
              baseUrl: at,
              charset: doc.charset,
              contentType: doc.type,
              headers: doc.headers,
              redirects: doc.redirects,
              prefetched: doc.prefetched,
              timing: doc.timing,
              earlyHints: doc.earlyHints,
              sentBy: source,
            },
            number,
          },
        ],
        shown: n,
      }));
    };
    // a window a sandbox opened with no `allow-downloads` cancels what would
    // be saved, and stays as it was (WPT's
    // iframe_sandbox_anchor_download_block_downloads)
    let cancelled = false;
    void (
      url === 'about:blank'
        ? Promise.resolve(blank)
        : network.html(url, {
            post: post ? { ...post, from: session.current?.url ?? url } : null,
            source,
            ...(popup && {
              viewport: {
                width: popup.width || popup.features.width || WIDTH,
                height: popup.height || popup.features.height || HEIGHT,
                devicePixelRatio: 1,
              },
            }),
            ...(popup?.downloads === false && {
              refuse: (response) =>
                (cancelled = dispositionOf(response.disposition).attachment),
            }),
          })
    )
      .then(show)
      .catch((error) => {
        if (page !== current || cancelled) return;
        if (page.errors.length < 8) {
          page.errors.push(`navigation to ${url}: ${String(error)}`);
        }
        // and the window shows an error page, of an origin of its own, as a
        // browser's does where a navigation fails: a top-level window sent to
        // `about:srcdoc` (WPT's sandbox-window-open-srcdoc)
        show({
          ...blank,
          source: '<!doctype html><title>Navigation failed</title>',
          url: 'data:text/html,error',
        });
      });
  };
  // a window opened at an address loads it as it opens
  const opening = useRef(typeof props.first === 'string' ? props.first : null);
  useEffect(() => {
    // what a window opened by a page is on its way to may have moved since
    const to = popup ? popup.url : opening.current;
    // `about:blank` with a query or a fragment is the document it opened with
    // as much: nothing loads it, and an error page took its place
    if (to && !/^about:blank(?:[?#]|$)/i.test(to)) {
      load(
        to,
        undefined,
        popup?.post ?? props.post,
        popup?.source ?? props.source,
      );
    }
    opening.current = null;
    // a user's navigation, which WebDriver's Navigate To is: what it reads
    // is all the window's own and lives as long as it
    props.onLoader?.((url) => load(url));
    return popup?.onClose(() => props.close?.());
  }, []);
  useEffect(() => {
    // the first document came in before this listened
    setWin((w) => follow(w, session, mounted.current));
    setEntryUrl(session.current?.url ?? null);
    return session.onChange(() => {
      setWin((w) => follow(w, session, mounted.current));
      setEntryUrl(session.current?.url ?? null);
    });
  }, []);
  if (!docs.length) return null;
  const html = ({ n, doc, number }: WindowDoc): React.ReactElement => {
    const visible = n === shown;
    // the entry's address where it is this document's and differs only in
    // its fragment: the document's own address otherwise
    const at =
      visible &&
      entryUrl &&
      session.current?.document === number &&
      entryUrl.split('#')[0] === doc.baseUrl.split('#')[0]
        ? entryUrl
        : doc.baseUrl;
    const resources = network.resources(doc.baseUrl);
    const onResource = (request: ResourceRequest) => {
      if (request.kind === 'script') {
        const path = request.url
          .replace(/^[a-z]+:\/\/[^/]+/i, '')
          .split('?')[0];
        // in UTF-8, as wptserve names it for a `.js`, or a page in UTF-16
        // decodes them in its own
        if (path === '/resources/testharnessreport.js') {
          return {
            kind: 'script' as const,
            bytes: Buffer.from(
              /^\/webxr\/|-xr-session\./.test(new URL(doc.baseUrl).pathname)
                ? `${REPORTER}\n${XR_TEST}`
                : REPORTER,
            ),
            charset: 'utf-8',
          };
        }
        if (path === '/resources/testdriver-vendor.js') {
          return {
            kind: 'script' as const,
            bytes: Buffer.from(DRIVER),
            charset: 'utf-8',
          };
        }
        const mock = mockAt(path, doc.baseUrl);
        if (mock !== null) {
          return {
            kind: 'script' as const,
            bytes: Buffer.from(mock),
            charset: 'utf-8',
          };
        }
        if (path === '/resources/test-only-api.js') {
          return Promise.resolve(resources(request)).then((own) =>
            own && own.kind === 'script' && 'bytes' in own
              ? {
                  ...own,
                  bytes: Buffer.from(
                    testOnlyApi(
                      path,
                      doc.baseUrl,
                      Buffer.from(own.bytes).toString(),
                    ),
                  ),
                }
              : own,
          );
        }
      }
      return resources(request);
    };
    const fetcher = network.fetcher(doc.baseUrl);
    const scripts: HtmlScripts = {
      headers: doc.headers,
      redirects: doc.redirects,
      prefetched: doc.prefetched,
      ...(doc.earlyHints && { earlyHints: doc.earlyHints }),
      ...(doc.timing && { navigationTiming: doc.timing }),
      sentBy: doc.sentBy,
      // WPT's `.any.serviceworker.html` variants register their tests' worker
      serviceWorkers: network.serviceWorkers ?? false,
      // what WebDriver's Set Global Privacy Control set, which the network
      // sends as `Sec-GPC`
      get globalPrivacyControl() {
        return network.globalPrivacyControl;
      },
      session,
      navigate: (url, how, post, name, source) => {
        // a window of its own, beside this one
        if (how === 'tab') {
          props.open(url, name, source);
          return;
        }
        // a fragment the document went to itself, which its engine wrote:
        // one of the current document's entries, where a `pushState` a
        // `popstate` handler made may have gone past it by the time the
        // host hears (WPT's pushState-inside-popstate)
        const shown = session.current;
        if (
          url.includes('#') &&
          shown &&
          session.entries.some(
            (e) => e.url === url && e.document === shown.document,
          )
        ) {
          return;
        }
        load(url, undefined, post, source);
      },
      popups: props.popups,
      // what its speculation rules ask for, kept for its next navigation
      prefetch: (request) => network.prefetch(request),
      ...(popup && { popup }),
      ...(props.name && { windowName: props.name }),
      // a tab a script opened with no opener is its own to close, one
      // WebDriver made only while its session has the one entry (HTML
      // 7.2.2.1, "script-closable"), and the test's window is the harness's
      close: (alone) => {
        if (main || (props.driver && !alone)) return false;
        props.close?.();
        return true;
      },
      // asked for as from the document that sent the window there, and with
      // the document's own strict cookies (WPT's cookies/samesite/*-reload)
      reload: (source) => {
        const entry = session.current;
        load(
          entry?.url ?? doc.baseUrl,
          entry?.document,
          undefined,
          source ?? undefined,
        );
      },
      // a step to an entry of a document the window keeps shows it again
      // as the session tells of it; to another document's, loads it
      go: (delta) => {
        const to = session.go(delta);
        // asked for as from the document that first sent the window there
        if (to) load(to.url, to.document, undefined, to.source);
      },
      // `document.cookie` is the jar the network sends with, a jar a test
      cookies: network.cookies ?? undefined,
      // the test's, its session storage its own; `WPT_PROFILE`: a
      // profile's, IndexedDB in SQLite
      storage,
      // WPT's WebTransport server, `./wpt serve --webtransport-h3`, over quico
      // as wptrunner starts Chrome (`--autoplay-policy=no-user-gesture-required`)
      // and asks it of Safari
      autoplay: 'allowed',
      webTransport: network.webTransport,
      // WPT's pywebsocket handlers, on the ports the server chose, over the
      // runtime's own WebSocket, as the example browser's
      webSocket: network.webSockets(doc.baseUrl),
      // what `set_rph_registration_mode` says of a registration
      protocolHandlers,
      // a synchronous request, on a thread of its own that resolves WPT's
      // hosts as this one does
      syncNetwork: network.syncNetwork(),
      // two peers in one page, over werift
      webRTC: network.webRTC,
      mediaDevices: Object.assign(page.media, {
        photo: page.fake.photos.photo,
        panTiltZoom: () =>
          page.permissions['pan-tilt-zoom'] ??
          page.permissions.camera ??
          'prompt',
      }),
      webnn,
      // a page's WebGL on this machine's GPU, as the example browser's; with
      // none, a context keeps its state and draws nothing
      webgl,
      // what the example browser answers on a Mac, whose player opens MP4,
      // its audio and HLS: WPT's media helpers pick a file by it
      canPlayType: canPlayMedia,
      clipboard: page.clipboard,
      notifications: page.notifications,
      // the runner's process holds nothing but WPT's: its jars, its caches
      // and every page it shows are the tests' (docs/prd-cross-origin-
      // isolation.md, "The conformance runner may grant it as it is")
      crossOriginIsolation: 'concrete',
      // the process is the test's alone
      measureMemory: () => process.memoryUsage().rss,
      bounceTracking: page.bounces,
      clientHints: network.clientHints ?? undefined,
      // a browser keeps a screen on, which here is nobody's to keep
      wakeLock: async () => () => {},
      // a Picture-in-Picture window, as a browser wptrunner drives opens
      // one: a fixed width at the video's aspect
      pictureInPicture: {
        open: async (video) => {
          const width = 400;
          const height =
            video.width > 0
              ? Math.round((width * video.height) / video.width)
              : 225;
          return { width, height };
        },
        close: () => {},
      },
      // a screen that does not fold, until `set_device_posture` emulates one
      // through `display`
      devices: {
        // a machine's, which a browser on one tells
        deviceMemory: () => 8,
        ...page.fake.devices,
        usb: page.fake.usb,
        bluetooth: page.fake.bluetooth,
        watch: (listener) => {
          page.deviceWatchers.add(listener);
          return () => page.deviceWatchers.delete(listener);
        },
        // the test machine's processor, which tells nothing until
        // `create_virtual_pressure_source` stands in for it
        pressure: {
          supported: (source) => page.pressure.get(source)?.supported ?? true,
          watch: (source, listener) => {
            let set = page.pressureWatches.get(source);
            if (!set) page.pressureWatches.set(source, (set = new Set()));
            set.add(listener);
            const v = page.pressure.get(source);
            if (v?.latest) {
              listener(v.latest[0] as HtmlPressureState, v.latest[1]);
            }
            return () => void set.delete(listener);
          },
        },
        // nowhere, until \`set_geolocation_override\` says where
        geolocation: {
          position: () => page.geolocation,
          watch: (listener) => {
            page.geolocationWatches.add(listener);
            return () => void page.geolocationWatches.delete(listener);
          },
        },
        // none, until `add_virtual_authenticator` attaches one
        authenticators: () => page.authenticators,
        // Secure Payment Confirmation's transaction mode, which stands for
        // the user (SPC, 9.1): with none set, nobody answers. And a host that
        // wants the payment apps a method names, which its tests watch being
        // looked for from the server.
        payments: {
          confirm: () =>
            page.spcMode === 'none'
              ? new Promise(() => {})
              : Promise.resolve(SPC_ANSWERS[page.spcMode]),
          apps: () => {},
        },
        xr: page.headsets,
        // none, until `create_virtual_sensor` makes one
        sensors: {
          source: (type) => {
            const v = page.sensors.get(type);
            return v
              ? {
                  connected: v.connected,
                  minSamplingFrequency: v.minSamplingFrequency,
                  maxSamplingFrequency: v.maxSamplingFrequency,
                }
              : null;
          },
          watch: (type, frequency, listener) => {
            const v = page.sensors.get(type);
            const watch = { frequency, listener };
            v?.watches.add(watch);
            // the newest reading it has, at once
            if (v?.latest) listener(v.latest.reading, v.latest.time);
            return {
              frequency: (hz) => {
                watch.frequency = hz;
              },
              stop: () => void v?.watches.delete(watch),
            };
          },
        },
      },
      // minimized by `minimize_window`, and shown again by `set_window_rect`
      visibility: {
        hidden: () => page.hidden,
        watch: (listener) => {
          page.shownWatchers.add(listener);
          return () => page.shownWatchers.delete(listener);
        },
      },
      permissions: {
        state: (name) => page.permissions[name] ?? 'prompt',
        request: (name) => {
          page.permissions[name] ??= 'granted';
          return Promise.resolve(page.permissions[name]);
        },
        watch: (listener) => {
          page.watchers.add(listener);
          return () => page.watchers.delete(listener);
        },
      },
      fetch: (request, signal) => {
        const path = request.url.replace(/^[a-z]+:\/\/[^/]+/i, '');
        if (path.startsWith('/__testdriver__/')) {
          return driver(path.slice('/__testdriver__/'.length), request.body, {
            tab: props.id ?? null,
            handle: handleOf,
            client: request.client,
          })
            .then((answer) => answer)
            .catch((error) => JSON.stringify({ error: String(error) }))
            .then((body) => ({
              url: request.url,
              status: 200,
              statusText: 'OK',
              redirected: false,
              // a sandboxed frame drives the pointer too, from an origin of
              // none
              headers: [
                ['content-type', 'application/json'],
                ['access-control-allow-origin', '*'],
              ],
              body,
              type: 'basic' as const,
            }));
        }
        // a worker's `importScripts` of a mock is a request of the page's
        const mock = mockAt(path.split('?')[0], doc.baseUrl);
        if (mock !== null) {
          return Promise.resolve({
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/javascript']] as [
              string,
              string,
            ][],
            body: mock,
            type: 'basic' as const,
          });
        }
        if (path.split('?')[0] === '/resources/test-only-api.js') {
          return Promise.resolve(fetcher(request, signal)).then((own) => ({
            ...own,
            body: testOnlyApi(
              '/resources/test-only-api.js',
              doc.baseUrl,
              own.bytes ? Buffer.from(own.bytes).toString() : own.body,
            ),
            bytes: undefined,
          }));
        }
        return fetcher(request, signal);
      },
      log: (level, text) => {
        if (process.env.WPT_DEBUG) {
          console.error(
            main ? `[${level}]` : `[window ${level}]`,
            text.slice(0, 500),
          );
        }
        if (page.headsets.heard(text)) return;
        if (page !== current) return;
        // a worker's line says which worker it is of first, and a frame's
        const said = /^\[(?:worker|frame) /.test(text)
          ? text.slice(text.indexOf('] ') + 2)
          : text;
        if (said.startsWith(FAKE)) {
          page.fake.heard(said);
          return;
        }
        // a harness in a window the test opened is that window's
        if (!main && text.startsWith(MARK)) return;
        if (text.startsWith(MARK)) {
          const report = JSON.parse(text.slice(MARK.length));
          if (report.kind === 'result') {
            const t = report.test;
            page.results.set(t.name, {
              name: t.name,
              status: SUBTEST[t.status] ?? String(t.status),
              message: t.message,
            });
          } else {
            page.done = {
              status: HARNESS[report.status] ?? String(report.status),
              message: report.message,
              tests: report.tests.map((t: Subtest & { status: number }) => ({
                name: t.name,
                status: SUBTEST[t.status] ?? String(t.status),
                message: t.message,
              })),
            };
          }
          return;
        }
        if (text.startsWith(CONSOLE_CALL)) {
          const [said] = page.logged ?? [];
          if (said !== undefined) {
            (page.calls ??= []).push({
              type: 'console',
              ...JSON.parse(text.slice(CONSOLE_CALL.length)),
              text: said,
            });
          }
          page.logged = [];
          return;
        }
        // a call's own text comes just before it is told of
        page.logged = [text];
        if (level === 'error' && page.errors.length < 8) {
          page.errors.push(text.slice(0, 300));
        }
      },
      timeout: 10000,
      userAgent: USER_AGENT,
    };
    const htmlProps: HtmlProps & { ref?: React.Ref<unknown>; key: number } = {
      // the handle is the document shown's
      ...(visible && {
        ref: (node: unknown) => {
          const ref = handleOf.ref as React.Ref<unknown>;
          if (typeof ref === 'function') ref(node);
          else if (ref) (ref as React.MutableRefObject<unknown>).current = node;
          if (main) view = node as typeof view;
        },
      }),
      key: n,
      source: doc.source,
      contentType: doc.contentType,
      // the bars wpt.fyi's browsers run the suite with, which take room:
      // WPT's scrollbar tests measure it
      scrollbars:
        process.env.WPT_SCROLLBARS === 'overlay' ? 'overlay' : 'classic',
      charset: doc.charset,
      partial: false,
      ...(main && display && { foldingScreen: display }),
      ...(main && orientation && { screenOrientation: orientation }),
      baseUrl: at,
      visitedLinks: ownPageVisited(at),
      // a browser's own defaults, as `wpt.tsx` has them: `medium` is 16px
      // and the default face a serif one. Left to the palette, a document
      // was 14px sans-serif, and a test that sets `font: 16px Ahem` beside
      // a reference sized in `1em` compared 16px squares with 14px ones.
      fontSize: 16,
      fontFamily: 'serif',
      monoFamily: 'monospace',
      onResource,
      // a form aimed at a window of no name, which a script may submit; and
      // in a window the test opened, one aimed at that window, which goes
      // there as its links do: a popup's form submitted in its `onload` went
      // nowhere (WPT's navigation-in-onload)
      onSubmit: (submission) => {
        const post =
          submission.body === null
            ? null
            : {
                body: submission.body,
                contentType: submission.contentType ?? '',
              };
        if (/^_blank$/i.test(submission.target)) {
          props.open(submission.url, undefined, submission.source, post);
        } else if (!main && /^(_self)?$/i.test(submission.target)) {
          load(submission.url, undefined, post);
        }
      },
      // a link activated in a window the test opened goes where it says, as
      // that window's own navigation: only the test's window keeps its
      // document, or the harness that reports for it would go. One aimed at
      // a new window opens it from either: a script's `click()` reaches
      // `navigate` as a tab, and a user's press this (WPT's
      // target_blank_useractivation)
      onLink: (href, ev) => {
        let link = handleOf.elementAt(ev.x, ev.y);
        while (link && link.name !== 'a' && link.name !== 'area') {
          link = link.parent?.type === 'tag' ? (link.parent as Element) : null;
        }
        if (/^_blank$/i.test(link?.attribs.target ?? '')) props.open(href);
        else if (!main) load(href);
      },
      // what a page has saved is read to its end and kept nowhere, which is
      // all a server that waits for it hears of a browser's download (WPT's
      // iframe_sandbox_anchor_download_allow_downloads)
      onDownload: (request) => {
        void (async () => {
          const file = await network.download(
            request,
            new AbortController().signal,
            session.current?.url ?? null,
          );
          for await (const _ of file.body);
        })().catch(() => {});
      },
      scripts,
      onLoaded: () => {
        if (!main) return;
        page.loaded = true;
        // The window a browser runs a test in has the focus, and its
        // document is the focused area where nothing in it has the focus,
        // so a key a test sends to the document element reaches the page:
        // the document's surface takes it here, where nothing of the
        // page's has it, as a press on the document would give it.
        if (!handleOf.activeElement) focusSurface(view?.parent);
      },
      // one kept to show again is laid out nowhere
      style: visible ? { flexGrow: 1 } : { display: 'none' },
    };
    return h(Html, htmlProps);
  };
  return h(React.Fragment, null, ...docs.map(html));
}

let serial = 0;

function tree(element: React.ReactElement | null): React.ReactElement {
  return h(
    'window',
    { width: WIDTH, height: HEIGHT, title: 'react-x11 test' },
    h(
      ThemeProvider,
      { value: PALETTE, colorScheme: 'light' } as Record<string, unknown>,
      h(
        'box',
        {
          style: {
            width: WIDTH,
            height: HEIGHT,
            backgroundColor: '#ffffff',
            flexDirection: 'column',
          },
        },
        element,
      ),
    ),
  );
}

/** The `act()` running now. A `test_driver` action pumps while the page's
 *  own loop does, and a page is shown while it pumps; two `act()` scopes
 *  that overlap restore React's scope depth out of order, so it stays
 *  above zero for the rest of the process, every later update waits in
 *  the act queue, and a later page times out or loops ("Maximum update
 *  depth exceeded"). So each waits for the one before. */
let acting: Promise<unknown> = Promise.resolve();

function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const turn = acting.then(run);
  acting = turn.catch(() => {});
  return turn;
}

/** How long an `act()` is waited for. It flushes React until nothing is
 *  queued, and a page that changes its document in every task, as a
 *  `selectionchange` handler that edits does, queues an update before each
 *  look: no browser's such page comes to rest, and the `act()` never
 *  returns. As long as a page has to load, so that one that is only slow is
 *  waited for as it was, and longer on a machine told to be slow. */
const ACT_MS = Number(process.env.WPT_ACT_MS || 10000 * TIMEOUT_MULTIPLIER);
/** The `act()`s that outlasted that, until the page they wait on goes. */
let restless: Promise<unknown> | null = null;

/** `WPT_NATIVE=1`: the page's window is a native one — Cocoa on a Mac — in
 *  place of the in-process X server, so what only a native context does
 *  (a canvas drawn on it, say) is what the tests run. There is no server to
 *  inject input into and no window to read back: script tests only. */
async function nativeHarness(): Promise<RenderX11Result> {
  const { createRoot } = await import('react-x11');
  const root = await createRoot();
  root.render(tree(null));
  return {
    root,
    rerender: (element: React.ReactElement) => root.render(element),
    server: undefined,
    window: undefined,
    ctx: undefined,
  } as unknown as RenderX11Result;
}

/** `WPT_DISPLAY=:N`: the page's window is on a real X server there — an
 *  Xvfb, as `interop.ts --xvfb` starts one a job — in place of the
 *  in-process one, with the same fonts, and input sent through XTEST
 *  (`xvfb.ts`). Its pixels are pixman's, as a desktop's are. */
async function displayHarness(display: string): Promise<RenderX11Result> {
  const app = await connectDisplay(display, FONTS);
  const result = await renderX11(tree(null), {
    width: WIDTH,
    height: HEIGHT,
    app: app as RenderX11Options['app'],
  });
  const window = result.window as { id: number } | null;
  const server = await xtestServer(
    (app as { X: Parameters<typeof xtestServer>[0] }).X,
    window?.id ?? 0,
  );
  (result as { server: unknown }).server = server;
  return result;
}

async function show(element: React.ReactElement | null): Promise<void> {
  if (!harness) {
    // the first page is shown as the ones after it
    harness = process.env.WPT_NATIVE
      ? await nativeHarness()
      : process.env.WPT_DISPLAY
        ? await displayHarness(process.env.WPT_DISPLAY)
        : await renderX11(tree(null), {
            width: WIDTH,
            height: HEIGHT,
            fonts: FONTS,
          });
    const { windowNode } = harness as { windowNode?: unknown };
    if (windowNode) oneFrameAtATime(windowNode as FrameNode);
    // the in-process server has no platform codecs, so a page's peer
    // connections would offer no H.264, which WPT's WebRTC tests and Interop
    // 2026 count: react-x11/test's codecs stand in for VideoToolbox, Annex-B
    // shaped, so negotiation, packetization and key frames run as on a Mac.
    // On a Mac it is VideoToolbox itself, which needs no window: the fake's
    // bytes only the fake reads, and WPT's own files are H.264.
    // An app with codecs of its own (the native backend) keeps them.
    const app = harness.app as { videoCodecs?: unknown } | undefined;
    if (app && !app.videoCodecs) {
      const real = videoToolbox();
      if (real) app.videoCodecs = real;
      else fakeVideoCodecs(app as Parameters<typeof fakeVideoCodecs>[0]);
    }
    if (!process.env.WPT_NATIVE) {
      // all four or none, or the regular alone is the family
      const faces = FACES.filter(([, file]) => existsSync(file));
      for (const [family, file, weight, style] of faces) {
        if (faces.filter(([f]) => f === family).length < 4) continue;
        loadFont(harness.app as Parameters<typeof loadFont>[0], file, {
          family,
          weight,
          style,
        });
      }
    }
    await installAhem(harness.app as Parameters<typeof loadFont>[0]);
  }
  const rendered = harness;
  if (restless) {
    // the page goes from inside the `act()` that waits on it
    rendered.root.render(tree(null));
    await restless;
  }
  await rested(inTurn(() => rendered.rerender(tree(element))));
}

/** The machine a test's own mocks make up. */
function fakeDevices(): FakeDevices {
  return new FakeDevices(
    USER_AGENT,
    async () => {
      const file = await fetch(`http://${HOST}:${HTTP_PORT}/fonts/Ahem.ttf`);
      return new Uint8Array(await file.arrayBuffer());
    },
    (what) => {
      for (const listener of current?.deviceWatchers ?? []) listener(what);
    },
  );
}

/**
 * WPT's Ahem (`fonts/Ahem.ttf`), installed as a system font under its own
 * name, as wptrunner's `--install-fonts` installs it for every browser
 * wpt.fyi runs: a test may name `Ahem` with no `@font-face`
 * (`infrastructure/assumptions/ahem.html` checks it is there). Fetched from
 * the server, which serves the checkout; a server with none, a unit test's,
 * installs nothing. Registered last, so a character the other faces have is
 * never set in it as a fallback: a family no list names trails them all.
 */
async function installAhem(app: Parameters<typeof loadFont>[0]): Promise<void> {
  try {
    const response = await fetch(`http://${HOST}:${HTTP_PORT}/fonts/Ahem.ttf`);
    if (!response.ok) return;
    const bytes = new Uint8Array(await response.arrayBuffer());
    loadFont(app, bytes, { family: 'Ahem' });
    await warmAhemSheet(app, bytes);
  } catch {
    // no server, or no font there: the run goes on without it
  }
}

async function warmAhemSheet(
  app: Parameters<typeof loadFont>[0],
  bytes: Uint8Array,
): Promise<void> {
  const url = `http://${HOST}:${HTTP_PORT}/fonts/ahem.css`;
  const response = await fetch(url);
  if (!response.ok) return;
  const sheet = parseStylesheet(await response.text(), 0, new Map(), url);
  const fonts = new WebFonts(
    app,
    (request) =>
      request.kind === 'font' ? { kind: 'font' as const, bytes } : null,
    () => {},
    'sans-serif',
  );
  const element = new DomElement('style', {});
  fonts.setFaces(sheet.fontFaces.map((rule) => ({ rule, element })));
  await fonts.load(fonts.faces().map((face) => face.key));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An `act()`, waited for as long as a page that comes to rest takes. */
async function rested(acted: Promise<unknown>): Promise<void> {
  const tail = acting;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((r) => {
    timer = setTimeout(r, ACT_MS, true);
  });
  try {
    if (!(await Promise.race([acted.then(() => false), late]))) return;
  } finally {
    clearTimeout(timer);
  }
  const until = tail.then(() => {
    if (restless === until) restless = null;
  });
  restless = until;
}

async function pump(ms: number): Promise<void> {
  if (!restless) await rested(inTurn(() => act()));
  await wait(ms);
}

/** Inject a WebDriver action sequence: each tick runs every source's
 *  action at that index, as WebDriver's dispatch does. */
/** The devices a permission name sets what is answered for. */
const MEDIA_PERMISSIONS: Record<string, 'camera' | 'microphone' | 'display'> = {
  camera: 'camera',
  microphone: 'microphone',
  'display-capture': 'display',
};

/** Bytes of what WebDriver's WebAuthn commands write as base64url, which
 *  some tests write as plain base64 (`btoa`). */
const wdBytes = (v: unknown): Uint8Array => {
  if (typeof v !== 'string') throw new Error('invalid argument');
  const bytes = fromBase64url(v.replace(/\+/g, '-').replace(/\//g, '_'));
  if (!bytes) throw new Error('invalid argument');
  return bytes;
};

/** What the user of each SPC transaction mode answers (SPC, 9.1). */
const SPC_ANSWERS: Record<string, HtmlPaymentAnswer> = {
  autoAccept: 'accept',
  autoChooseToAuthAnotherWay: 'another-way',
  autoReject: 'cancel',
  autoOptOut: 'opt-out',
};

/** WebAuthn's WebDriver commands (WebAuthn 3, 11.3–11.11), on a page's
 *  virtual authenticators. */
async function webauthnCommand(
  authenticators: VirtualAuthenticator[],
  ask: Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
): Promise<string> {
  if (ask.op === 'add') {
    const c = ask.config ?? {};
    const protocols = ['ctap1/u2f', 'ctap2', 'ctap2_1'];
    const transports = [
      'usb',
      'nfc',
      'ble',
      'smart-card',
      'hybrid',
      'internal',
    ];
    if (!protocols.includes(c.protocol) || !transports.includes(c.transport)) {
      throw new Error('invalid argument');
    }
    const a = new VirtualAuthenticator({
      protocol: c.protocol as AuthenticatorProtocol,
      transport: c.transport as AuthenticatorTransport,
      hasResidentKey: c.hasResidentKey === true,
      hasUserVerification: c.hasUserVerification === true,
      isUserConsenting: c.isUserConsenting !== false,
      isUserVerified: c.isUserVerified === true,
      extensions: Array.isArray(c.extensions) ? c.extensions.map(String) : [],
      defaultBackupEligibility: c.defaultBackupEligibility === true,
      defaultBackupState: c.defaultBackupState === true,
    });
    authenticators.push(a);
    return JSON.stringify(a.id);
  }
  const a = authenticators.find((x) => x.id === ask.authenticator);
  if (!a) throw new Error('invalid argument: no such authenticator');
  if (ask.op === 'remove') {
    authenticators.splice(authenticators.indexOf(a), 1);
    return '{}';
  }
  if (ask.op === 'addCredential') {
    const c = ask.credential ?? {};
    const credential: VirtualCredential = {
      credentialId: wdBytes(c.credentialId),
      isResidentCredential: c.isResidentCredential === true,
      rpId: String(c.rpId ?? ''),
      privateKey: wdBytes(c.privateKey),
      userHandle: c.userHandle ? wdBytes(c.userHandle) : null,
      signCount: Number(c.signCount ?? 0),
      largeBlob: c.largeBlob ? wdBytes(c.largeBlob) : null,
      backupEligibility: c.backupEligibility ?? a.defaultBackupEligibility,
      backupState: c.backupState ?? a.defaultBackupState,
      userName: String(c.userName ?? ''),
      userDisplayName: String(c.userDisplayName ?? ''),
    };
    try {
      await a.addCredential(credential);
    } catch (error) {
      throw new Error(`invalid argument: ${(error as Error).message}`);
    }
    return '{}';
  }
  if (ask.op === 'getCredentials') {
    return JSON.stringify(
      a.credentials().map((c) => ({
        credentialId: base64url(c.credentialId),
        isResidentCredential: c.isResidentCredential,
        rpId: c.rpId,
        privateKey: base64url(c.privateKey),
        ...(c.userHandle ? { userHandle: base64url(c.userHandle) } : {}),
        signCount: c.signCount,
        ...(c.largeBlob ? { largeBlob: base64url(c.largeBlob) } : {}),
        backupEligibility: c.backupEligibility,
        backupState: c.backupState,
        userName: c.userName,
        userDisplayName: c.userDisplayName,
      })),
    );
  }
  if (ask.op === 'removeCredential') {
    if (!a.removeCredential(wdBytes(ask.credentialId))) {
      throw new Error('invalid argument: no such credential');
    }
    return '{}';
  }
  if (ask.op === 'removeAllCredentials') {
    a.removeAllCredentials();
    return '{}';
  }
  if (ask.op === 'setUserVerified') {
    a.isUserVerified = ask.isUserVerified === true;
    return '{}';
  }
  if (ask.op === 'setCredentialProperties') {
    if (
      !a.setCredentialProperties(
        wdBytes(ask.credentialId),
        ask.properties ?? {},
      )
    ) {
      throw new Error('invalid argument: no such credential');
    }
    return '{}';
  }
  throw new Error('invalid argument');
}

async function driver(
  what: string,
  body: string | null,
  asking: Asking | null = null,
): Promise<string> {
  if (what === 'minimize' || what === 'restore') {
    // a driver is across a socket, and a page's next microtask is before it
    await wait(0);
    const hidden = what === 'minimize';
    if (current && current.hidden !== hidden) {
      current.hidden = hidden;
      for (const listener of current.shownWatchers) listener();
    }
    return '{}';
  }
  if (what === 'console') {
    await wait(0);
    const entries = current?.calls ?? [];
    if (current) current.calls = [];
    return JSON.stringify({ entries });
  }
  if (what === 'usb-event') {
    if (!current) throw new Error('no document');
    return JSON.stringify(await current.fake.usb.nextEvent());
  }
  if (what === 'bluetooth-event') {
    if (!current) throw new Error('no document');
    return JSON.stringify(await current.fake.bluetooth.nextEvent());
  }
  if (what === 'bluetooth') {
    if (!current) throw new Error('no document');
    const { command, params } = JSON.parse(body ?? '{}') as {
      command: string;
      params?: Record<string, unknown>;
    };
    current.fake.bluetooth.command(command, params ?? {});
    return '{}';
  }
  if (what === 'idle-monitor') {
    if (!current) throw new Error('no document');
    return JSON.stringify({ id: await current.fake.nextMonitor() });
  }
  if (what === 'photo') {
    if (!current) throw new Error('no document');
    return JSON.stringify(await current.fake.photos.nextAsk());
  }
  if (what.startsWith('shapes-')) {
    if (!current) throw new Error('no document');
    return JSON.stringify(
      await current.fake.shapes.nextAsk(what.slice(7) as 'faces'),
    );
  }
  if (what === 'delete-cookies') {
    current?.cookies.clear();
    return '{}';
  }
  if (what === 'wallet') {
    if (current) current.fake.walletDoes = JSON.parse(body ?? '{}');
    return '{}';
  }
  if (what === 'bounce-tracking') {
    return JSON.stringify(current?.bounces.run(true) ?? []);
  }
  if (what === 'rph-mode') {
    protocolHandlers.mode = String(JSON.parse(body ?? '""'));
    return '{}';
  }
  if (what === 'storage-access') {
    const { origin, embedding, blocked } = JSON.parse(body ?? '{}') as {
      origin?: string;
      embedding?: string;
      blocked?: boolean;
    };
    current?.cookies.setThirdParty(!blocked, origin || '*', embedding || '*');
    return '{}';
  }
  if (what === 'cookies') {
    const { url, name } = JSON.parse(body ?? '{}') as {
      url?: string | null;
      name?: string;
    };
    if (!current || !url) throw new Error('no such window');
    return JSON.stringify({
      cookies: associatedCookies(current.cookies, url, name),
    });
  }
  if (what === 'create-window') {
    if (!windows) throw new Error('no session');
    const made = windows.create();
    // a driver is across a socket: the window is open by its answer
    await pump(20);
    return JSON.stringify({ handle: made });
  }
  if (what === 'navigate') {
    const {
      url,
      handle: named,
      window: at,
    } = JSON.parse(body ?? '{}') as {
      url?: string;
      handle?: string;
      window?: string | null;
    };
    if (!url) throw new Error('invalid argument');
    // a window just opened is in once it is drawn
    for (let i = 0; i < 100; i++) {
      if (windows?.navigate(url, named ?? null, at ?? null)) {
        await pump(20);
        return '{}';
      }
      await pump(20);
    }
    throw new Error('no such window');
  }
  if (what === 'report') {
    const { message } = JSON.parse(body ?? '{}') as { message?: string };
    // a driver is across a socket, and a page's next microtask is before it
    await wait(0);
    if (!handle?.generateTestReport(String(message ?? ''))) {
      throw new Error('no document to report for');
    }
    return '{}';
  }
  if (what === 'posture') {
    const { posture } = JSON.parse(body ?? '{}') as { posture?: unknown };
    if (!current) throw new Error('no document');
    if (posture !== null && posture !== 'continuous' && posture !== 'folded') {
      throw new Error('invalid argument');
    }
    // a driver is across a socket, and a page's next microtask is before it
    await wait(0);
    current.posture = posture;
    for (const listener of current.displayWatchers) listener();
    return '{}';
  }
  if (what === 'geolocation') {
    const { coordinates } = JSON.parse(body ?? '{}') as {
      coordinates?: Record<string, unknown> | null;
    };
    if (!current) throw new Error('no document');
    const n = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? v : null;
    current.geolocation = coordinates
      ? {
          latitude: n(coordinates.latitude) ?? 0,
          longitude: n(coordinates.longitude) ?? 0,
          accuracy: n(coordinates.accuracy) ?? 1,
          altitude: n(coordinates.altitude),
          altitudeAccuracy: n(coordinates.altitudeAccuracy),
          heading: n(coordinates.heading),
          speed: n(coordinates.speed),
        }
      : null;
    for (const listener of [...current.geolocationWatches]) listener();
    return '{}';
  }
  if (what === 'pressure') {
    const ask = JSON.parse(body ?? '{}') as {
      op?: string;
      source?: string;
      options?: { supported?: boolean };
      state?: string;
    };
    if (!current) throw new Error('no document');
    const source = String(ask.source);
    await wait(0);
    if (ask.op === 'create') {
      if (current.pressure.has(source)) {
        throw new Error('invalid argument: virtual pressure source exists');
      }
      current.pressure.set(source, {
        supported: ask.options?.supported !== false,
        latest: null,
      });
      return '{}';
    }
    const v = current.pressure.get(source);
    if (!v) throw new Error('invalid argument: no virtual pressure source');
    if (ask.op === 'update') {
      const state = String(ask.state) as HtmlPressureState;
      const time = performance.timeOrigin + performance.now();
      v.latest = [state, time];
      for (const listener of [...(current.pressureWatches.get(source) ?? [])]) {
        listener(state, time);
      }
      return '{}';
    }
    if (ask.op === 'remove') {
      current.pressure.delete(source);
      return '{}';
    }
    throw new Error('invalid argument');
  }
  if (what === 'gpc') {
    if (!current) throw new Error('no document');
    // WebDriver's Get and Set Global Privacy Control (GPC, 5)
    const ask = JSON.parse(body ?? '{}') as { gpc?: unknown };
    if (ask.gpc !== undefined) {
      if (typeof ask.gpc !== 'boolean') throw new Error('invalid argument');
      current.network.globalPrivacyControl = ask.gpc;
    }
    return JSON.stringify({ gpc: current.network.globalPrivacyControl });
  }
  if (what === 'spc') {
    // SPC's Set SPC Transaction Mode (9.1)
    if (!current) throw new Error('no document');
    const mode = JSON.parse(body ?? '{}').mode;
    if (mode !== 'none' && !Object.hasOwn(SPC_ANSWERS, mode)) {
      throw new Error('invalid argument');
    }
    current.spcMode = mode;
    return '{}';
  }
  if (what === 'webauthn') {
    if (!current) throw new Error('no document');
    return webauthnCommand(current.authenticators, JSON.parse(body ?? '{}'));
  }
  if (what === 'sensor') {
    const ask = JSON.parse(body ?? '{}') as {
      op?: string;
      type?: string;
      params?: Record<string, unknown>;
      reading?: HtmlSensorReading;
    };
    if (!current) throw new Error('no document');
    const type = String(ask.type);
    const v = current.sensors.get(type);
    await wait(0);
    if (ask.op === 'create') {
      if (v) throw new Error('invalid argument: virtual sensor exists');
      const p = ask.params ?? {};
      const hz = (n: unknown): number | undefined =>
        typeof n === 'number' && n > 0 ? n : undefined;
      current.sensors.set(type, {
        connected: p.connected !== false,
        minSamplingFrequency: hz(p.minSamplingFrequency),
        maxSamplingFrequency: hz(p.maxSamplingFrequency),
        latest: null,
        watches: new Set(),
      });
      return '{}';
    }
    if (!v) throw new Error('invalid argument: no virtual sensor');
    if (ask.op === 'update') {
      const reading = ask.reading ?? {};
      const time = performance.timeOrigin + performance.now();
      v.latest = { reading, time };
      for (const watch of [...v.watches]) watch.listener(reading, time);
      return '{}';
    }
    if (ask.op === 'remove') {
      current.sensors.delete(type);
      v.watches.clear();
      return '{}';
    }
    if (ask.op === 'info') {
      let requested = 0;
      for (const watch of v.watches) {
        requested = Math.max(requested, watch.frequency);
      }
      return JSON.stringify({ requestedSamplingFrequency: requested });
    }
    throw new Error('invalid argument');
  }
  if (what === 'orientation') {
    const { orientation } = JSON.parse(body ?? '{}') as {
      orientation?: { natural?: unknown; type?: unknown } | null;
    };
    if (!current) throw new Error('no document');
    if (orientation) {
      const read: HtmlScreenOrientation = {
        type: orientation.type as HtmlScreenOrientation['type'],
        natural: orientation.natural === 'portrait' ? 'portrait' : 'landscape',
      };
      if (orientationAngle(read) === null) throw new Error('invalid argument');
      current.orientation = read;
    } else current.orientation = null;
    for (const listener of current.displayWatchers) listener();
    // answered once the window is drawn with it, so that the page reads it
    await wait(50);
    return '{}';
  }
  if (what === 'display') {
    const { features } = JSON.parse(body ?? '{}') as { features?: unknown };
    if (!current) throw new Error('no document');
    if (!Array.isArray(features)) throw new Error('invalid argument');
    const read: HtmlDisplayFeature[] = [];
    for (const f of features as Record<string, unknown>[]) {
      const orientation = f?.orientation;
      if (orientation !== 'vertical' && orientation !== 'horizontal') {
        throw new Error('invalid argument');
      }
      read.push({
        orientation,
        offset: Number(f.offset) || 0,
        maskLength: Number(f.maskLength) || 0,
      });
    }
    await wait(0);
    current.features = read;
    for (const listener of current.displayWatchers) listener();
    return '{}';
  }
  if (what === 'permission') {
    const { name, state, panTiltZoom } = JSON.parse(body ?? '{}') as {
      name?: string;
      panTiltZoom?: boolean;
      state?: string;
    };
    const kind = MEDIA_PERMISSIONS[name ?? ''];
    if (
      !name ||
      !current ||
      (state !== 'granted' && state !== 'denied' && state !== 'prompt')
    ) {
      // what test_driver says where its vendor script has none
      throw new Error(
        'set_permission() is not implemented by testdriver-vendor.js',
      );
    }
    // a driver is across a socket, and a page's next microtask is before it
    await wait(0);
    if (panTiltZoom) {
      // a camera's movement is granted with the camera, and refused alone
      current.permissions['pan-tilt-zoom'] = state;
      if (state !== 'granted') return '{}';
    }
    if (kind) current.media.setPermission(kind, state);
    current.permissions[name] = state;
    for (const listener of current.watchers) listener(name);
    return '{}';
  }
  if (what === 'accessibility') {
    // a driver is across a socket: the page's task, and what it changed,
    // is over before it is asked, or a role is read of a tree not yet told
    // of the element the test just put in
    await wait(0);
    const { path = [] } = JSON.parse(body ?? '{}') as { path?: number[] };
    const told = (at: readonly number[]) => {
      const el = elementAtPath(handle?.document ?? null, at);
      return el ? (handle?.accessibility(el) ?? null) : null;
    };
    const own = told(path);
    if (!own) throw new Error('no such element');
    // an accessibility node is named by its element's path. Those under it
    // are the nearest elements in the tree, and the one it is under the same
    const inTree = (at: readonly number[]): boolean => {
      const role = told(at)?.role;
      return role !== undefined && role !== 'none' && role !== 'generic';
    };
    const children: string[] = [];
    const walk = (at: readonly number[]): void => {
      const el = elementAtPath(handle?.document ?? null, at);
      el?.children.forEach((_, i) => {
        const child = [...at, i];
        if (inTree(child)) children.push(JSON.stringify(child));
        else walk(child);
      });
    };
    walk(path);
    let up = path.slice(0, -1);
    while (up.length && !inTree(up)) up = up.slice(0, -1);
    return JSON.stringify({
      ...own,
      label: own.name,
      accessibilityId: JSON.stringify(path),
      parent: JSON.stringify(up),
      children,
    });
  }
  // the first page of a run starts its scripts while the window it is in
  // is still being made, before `show` has its harness
  for (let i = 0; !harness && i < 200; i++) await wait(10);
  const server = harness?.server;
  if (!server) throw new Error('no server');
  if (what !== 'actions') throw new Error(`unsupported: ${what}`);
  const { actions, window: at } = JSON.parse(body ?? '{}') as {
    actions: Array<{ type: string; actions: Array<Record<string, unknown>> }>;
    window?: string | null;
  };
  // one sequence at a time, as WebDriver takes them: a test that goes on as
  // its `keydown` is heard asks for the next while the last has a `keyUp`
  // to go, and interleaved they hold each other's modifiers
  const turn = sequences.then(async () => {
    // a window the page opened just now is mounted by the time a driver's
    // command gets there
    if (at === 'about:blank') await pump(20);
    // where the frame is as each move is made, and not as the command came:
    // what the command before it told a page may have moved it since
    const inFrame = fronting?.(at ?? null, asking) === false && asking;
    return perform(
      server,
      actions,
      inFrame ? () => frameCorner(inFrame) : undefined,
    );
  });
  sequences = turn.catch(() => {});
  return turn;
}

/** A cookie as WebDriver serializes one. */
interface DriverCookie {
  name: string;
  value: string;
  path: string;
  domain: string;
  secure: boolean;
  httpOnly: boolean;
  expiry?: number;
  sameSite: 'Strict' | 'Lax' | 'None';
}

const DRIVER_SAME_SITE = {
  strict: 'Strict',
  lax: 'Lax',
  none: 'None',
  // one that names no policy is held to `Lax`, and ChromeDriver says so
  default: 'Lax',
} as const;

/**
 * The cookies WebDriver's Get All Cookies answers for the document at
 * `url` (its "associated cookies"): those its domain and path match, the
 * secure ones only for a secure address, `HttpOnly` ones too, in the order a
 * request would send them, or those named `name`. A host-only cookie's
 * domain is its host and a domain cookie's has its dot, as ChromeDriver
 * writes them, and a session cookie has no `expiry`.
 */
function associatedCookies(
  jar: CookieJar,
  url: string,
  name?: string,
): DriverCookie[] {
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return [];
  }
  const host = at.hostname.toLowerCase();
  const secure =
    at.protocol === 'https:' ||
    at.protocol === 'wss:' ||
    host === 'localhost' ||
    host === '127.0.0.1';
  return jar
    .all()
    .filter(
      (c) =>
        (c.hostOnly ? c.domain === host : domainMatch(host, c.domain)) &&
        pathMatch(at.pathname || '/', c.path) &&
        (secure || !c.secure) &&
        (name === undefined || c.name === name),
    )
    .sort((a, b) => b.path.length - a.path.length || a.created - b.created)
    .map((c) => ({
      name: c.name,
      value: c.value,
      path: c.path,
      // the cookie's domain as it is kept (WebDriver's serialized cookie),
      // a domain cookie's as much as a host-only one's, with no dot before
      // it: cookieListItem_attributes reads it so
      domain: c.domain,
      secure: c.secure,
      httpOnly: c.httpOnly,
      ...(c.expires !== null && { expiry: Math.floor(c.expires / 1000) }),
      sameSite: DRIVER_SAME_SITE[c.sameSite],
    }));
}

/** The element a path from the vendor script's `pathOf` leads to in the
 *  document the host holds: child indices down, -1 into a shadow root. */
function elementAtPath(
  doc: HtmlHandle['document'],
  path: readonly number[],
): Element | null {
  type Parent = { type?: string; children?: Parent[] };
  let at: Parent | null = doc as Parent | null;
  for (const step of path) {
    if (!at) return null;
    at =
      step === -1
        ? (shadowRootOf(at as unknown as Element) as Parent | null)
        : (at.children?.[step] ?? null);
  }
  return at?.type === 'tag' ? (at as unknown as Element) : null;
}

/** Where the last action sequence is. */
let sequences: Promise<unknown> = Promise.resolve();
/** The buttons and keys actions left down, which a test that ended early
 *  would leave down for the next: wptrunner releases them between tests. */
const buttonsDown = new Set<number>();
const keysDown = new Set<number>();

function releaseActions(): void {
  touching = false;
  contact = {};
  const server = harness?.server;
  if (!server) return;
  for (const button of buttonsDown) server.injectButton(button, false);
  for (const key of keysDown) server.injectKey(key, false);
  buttonsDown.clear();
  keysDown.clear();
  // and the pointer is taken off the page, which hovers nothing until a
  // sequence of its own moves it, as a browser hovers nothing in a page it
  // was given no move in: the option a press left it over was drawn hovered
  // in the next test's list
  if (pointerX !== 0 || pointerY !== 0) {
    server.injectPointerMove(WIDTH + 50, HEIGHT + 50);
    pointerX = 0;
    pointerY = 0;
  }
}
/** Where the pointer was left: a sequence relative to it goes on from there. */
let pointerX = 0;
let pointerY = 0;

type Server = NonNullable<RenderX11Result['server']>;

/**
 * Whether the pointer events the server is sending now are a finger's.
 * The in-process X server has no touch device and no smooth scrolling, so a
 * `touch` source's actions are its pointer's and a scroll is one turn of the
 * wheel, and the window's events say what they stand for as they are
 * emitted (`tagInput`): a finger's as react-x11's Wayland seat tags what it
 * emulates of a touch point (`pointerType: 'touch'` and a `touchId`), which
 * `<Html>` pans and flings under as a browser's touch scrolling does, and a
 * turn as the pixels it was asked to scroll.
 */
let touching = false;
/** What the finger's action says of its contact (WebDriver's pointer
 *  action `width`, `height` and `pressure`), which its events carry as a
 *  backend's do. */
let contact: { width?: number; height?: number; pressure?: number } = {};
const TAGGED = new Set(['mousedown', 'mouseup', 'mousemove']);
/** The pixels each turn just injected is to say it scrolled, in order — two
 *  wheel sources turn in one tick — which the window's next `wheel`s carry
 *  in notches of core's 48px (`WHEEL_NOTCH_PX`), with `smooth` as XI2's
 *  valuators have it. */
let wheelsOwed: { x: number; y: number }[] = [];
const WHEEL_NOTCH_PX = 48;
const tagged = new WeakSet<object>();

function tagInput(win: unknown): void {
  const w = win as {
    emit?: (name: string, ev: unknown, ...rest: unknown[]) => boolean;
  } | null;
  if (!w?.emit || tagged.has(w)) return;
  tagged.add(w);
  const emit = w.emit;
  w.emit = function (name: string, ev: unknown, ...rest: unknown[]) {
    if (touching && TAGGED.has(name) && ev && typeof ev === 'object') {
      Object.assign(ev, { pointerType: 'touch', touchId: 1, ...contact });
    }
    const owed = name === 'wheel' && ev ? wheelsOwed.shift() : undefined;
    if (owed) {
      Object.assign(ev as object, {
        deltaX: owed.x / WHEEL_NOTCH_PX,
        deltaY: owed.y / WHEEL_NOTCH_PX,
        smooth: true,
      });
    }
    return emit.call(this, name, ev, ...rest);
  };
}

/** Whether an action sequence's source is a finger. */
const isFinger = (source: Record<string, unknown>): boolean =>
  source.type === 'pointer' &&
  (source.parameters as { pointerType?: string } | undefined)?.pointerType ===
    'touch';

async function perform(
  server: Server,
  actions: Array<{ type: string; actions: Array<Record<string, unknown>> }>,
  /** Where the frame whose viewport the places are in is in its window. */
  corner?: () => { x: number; y: number } | null,
): Promise<string> {
  // a driver is a round trip away: what a page asked for just now, a frame's
  // worth of focus among it, has been done by the time it arrives
  await pump(20);
  // and one command's press is no second click of the last one's: a driver
  // counts within a command alone (chromedriver's `click` is always one),
  // and this runner's come faster than a double click
  (server as unknown as { _time: number })._time += 1000;
  const ticks = Math.max(0, ...actions.map((s) => s.actions.length));
  // where the server's one pointer is, and where each pointer source is:
  // WebDriver keeps a position per source, and two sources' presses are
  // each at their own, so the pointer goes to a source's place before its
  // press or release
  let px = pointerX;
  let py = pointerY;
  const places = new Map<unknown, { x: number; y: number }>();
  const placeOf = (source: { id?: unknown }) => {
    let place = places.get(source.id);
    if (!place) places.set(source.id, (place = { x: pointerX, y: pointerY }));
    return place;
  };
  const goTo = (place: { x: number; y: number }) => {
    if (
      Math.round(place.x) === Math.round(px) &&
      Math.round(place.y) === Math.round(py)
    ) {
      return;
    }
    px = place.x;
    py = place.y;
    server.injectPointerMove(Math.round(px), Math.round(py));
  };
  tagInput(harness?.window);
  for (let tick = 0; tick < ticks; tick++) {
    let lifted = false;
    // a tick takes as long as its longest pause, counted from its start and
    // not ahead of the source after it: a pause a test puts beside a move
    // is time for what the move brings about
    const started = Date.now();
    let lasts = 0;
    for (const source of actions) {
      const a = source.actions[tick];
      if (!a) continue;
      const type = a.type as string;
      if (isFinger(source) && type !== 'pause') {
        touching = true;
        if (type === 'pointerUp') lifted = true;
        contact = {};
        for (const key of ['width', 'height', 'pressure'] as const) {
          if (typeof a[key] === 'number') contact[key] = a[key] as number;
        }
      }
      if (type === 'pause') {
        lasts = Math.max(lasts, Math.min(Number(a.duration ?? 0), 2000));
        // which the server's clock, what core counts a double click by, has
        // to see go by
        (server as unknown as { _time: number })._time += lasts;
      } else if (type === 'pointerMove' || type === 'scroll') {
        const x = Number(a.x ?? 0);
        const y = Number(a.y ?? 0);
        const place = placeOf(source as { id?: unknown });
        const fromX = place.x;
        const fromY = place.y;
        if (a.origin === 'pointer') {
          place.x += x;
          place.y += y;
        } else {
          const viewport = a.origin === undefined || a.origin === 'viewport';
          const from = viewport ? corner?.() : null;
          place.x = x + (from?.x ?? 0);
          place.y = y + (from?.y ?? 0);
        }
        if (fromX !== px || fromY !== py) goTo({ x: fromX, y: fromY });
        px = place.x;
        py = place.y;
        // a move over a time is a move at each frame of it, as WebDriver's
        // "perform a pointer move" interpolates it
        const steps =
          type === 'pointerMove' ? Math.floor(Number(a.duration ?? 0) / 16) : 0;
        for (let i = 1; i < steps; i++) {
          server.injectPointerMove(
            Math.round(fromX + ((px - fromX) * i) / steps),
            Math.round(fromY + ((py - fromY) * i) / steps),
          );
          await pump(16);
        }
        server.injectPointerMove(Math.round(px), Math.round(py));
        if (type === 'scroll') {
          const dy = Number(a.deltaY ?? 0);
          const dx = Number(a.deltaX ?? 0);
          // one turn, which the window hears as a scroll of the pixels
          // asked for, as a touchpad's valuators say a fraction of a notch:
          // whole notches made 100px 96
          const button = dy ? (dy > 0 ? 5 : 4) : dx > 0 ? 7 : 6;
          if (dx || dy) {
            wheelsOwed.push({ x: dx, y: dy });
            server.injectButton(button, true);
            server.injectButton(button, false);
          }
        }
      } else if (type === 'pointerDown' || type === 'pointerUp') {
        goTo(placeOf(source as { id?: unknown }));
        const button = Number(a.button ?? 0);
        const x =
          button === 1
            ? 2
            : button === 2
              ? 3
              : button === 3
                ? 8
                : button === 4
                  ? 9
                  : 1;
        server.injectButton(x, type === 'pointerDown');
        if (type === 'pointerDown') buttonsDown.add(x);
        else buttonsDown.delete(x);
      } else if (type === 'keyDown' || type === 'keyUp') {
        // a character on a key's shifted level is that key with Shift, which
        // WebDriver's virtual keyboard presses by itself and this one must
        const value = String(a.value);
        const shifted =
          SHIFTED[value] ??
          (/^[A-Z]$/.test(value) ? value.toLowerCase() : null);
        const sym = keysymOf(shifted ?? value);
        const code = server.keymap.keycodeForKeysym(sym);
        const shift = server.keymap.keycodeForKeysym(0xffe1);
        if (code) {
          if (shifted && type === 'keyDown') server.injectKey(shift, true);
          server.injectKey(code, type === 'keyDown');
          if (shifted && type === 'keyUp') server.injectKey(shift, false);
          if (type === 'keyDown') keysDown.add(code);
          else keysDown.delete(code);
        }
      }
    }
    await pump(16);
    const left = started + lasts - Date.now();
    if (left > 0) await wait(left);
    // the finger's release has been heard as one, and the turn as its
    // pixels
    if (lifted) touching = false;
    wheelsOwed = [];
  }
  pointerX = px;
  pointerY = py;
  await pump(30);
  return '{}';
}

function readViewport(): Promise<Uint8ClampedArray> {
  const ctx = harness!.ctx as {
    getImageData(
      x: number,
      y: number,
      w: number,
      h: number,
      cb: (err: unknown, image: { data: Uint8ClampedArray }) => void,
    ): void;
  };
  return new Promise((ok, fail) =>
    ctx.getImageData(0, 0, WIDTH, HEIGHT, (err, image) =>
      err ? fail(err) : ok(image.data),
    ),
  );
}

function sameBytes(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * A `reftest-wait` or `test-wait` document with what wptrunner runs in it
 * once it has loaded (`test-wait.js`): its fonts, two frames, then a
 * `TestRendered` that bubbles from the root, which a test that waits for its
 * first rendering listens for, at the root or at the document. Appended as
 * a script that takes itself out as it runs, since the runner has no
 * other way into the page. In an XML document it has to be in the root, and
 * in XHTML's namespace to be a script at all. The root's class is read as an
 * attribute: an SVG root's `className` is an `SVGAnimatedString`.
 */
function withTestRendered(
  source: string,
  type: string,
  crashtest = false,
): string {
  const wait = (
    crashtest
      ? /\bclass\s*=\s*["']?[^"'>]*(?<![\w-])(test-wait)\b/i
      : /\bclass\s*=\s*["']?[^"'>]*\b((?:ref)?test-wait)\b/i
  ).exec(source)?.[1];
  if (!wait) return source;
  const script =
    '(function(){var s=document.currentScript;if(s)s.remove();' +
    'function go(){var r=document.documentElement;' +
    `if(!/\\b${wait}\\b/.test(r.getAttribute('class')||''))return;` +
    'requestAnimationFrame(function(){requestAnimationFrame(function(){' +
    "r.dispatchEvent(new Event('TestRendered',{bubbles:true}));});});}" +
    'function fonts(){var f=document.fonts;' +
    'if(f&&f.ready)f.ready.then(go,go);else go();}' +
    "if(document.readyState==='complete')setTimeout(fonts,0);" +
    "else addEventListener('load',function(){setTimeout(fonts,0);},{once:true});" +
    '})();';
  // after a tag the source leaves open at its end, which a parser drops at
  // the end of the input and would read the script into: css-position's
  // position-change.html ends with `</html`, and the script was its text,
  // drawn under the test and never run
  const open = /<\/?[a-z][^>]*$/i.test(source) ? '>' : '';
  if (!isXmlType(type)) return `${source}${open}<script>${script}</script>`;
  const end = source.lastIndexOf('</');
  return `${source.slice(0, end)}<script xmlns="http://www.w3.org/1999/xhtml"><![CDATA[${script}]]></script>${source.slice(end)}`;
}

/** Whether the root still says `reftest-wait` or `test-wait`, or for a
 *  crashtest `test-wait` (`waitClass`). */
function stillWaiting(crashtest = false): boolean {
  return rootWaits(
    handle?.document as Parameters<typeof rootWaits>[0],
    crashtest,
  );
}

/** Load a document, run it until it has loaded and stopped waiting, and
 *  read the viewport once two reads agree. */
async function render(
  url: string,
  budgetMs: number,
  crashtest = false,
): Promise<{
  page: Current;
  pixels: Uint8ClampedArray | null;
  source: string;
  error?: string;
}> {
  // what keeps the test's service workers, as a tab's process holds them;
  // the threads of the test before go with it
  lastWorkers?.dispose();
  const serviceWorkers = new HtmlServiceWorkers();
  lastWorkers = serviceWorkers;
  // a cookie that names no `SameSite` is Lax, as WPT's cookies/samesite has it
  const cookies = new CookieJar({ laxByDefault: true });
  const storage = testStorage();
  const network = new HtmlNetwork({
    connectTimeout: 2500,
    serviceWorkers,
    storage,
    cookies,
    threadSetup: THREAD_SETUP,
    userAgent: USER_AGENT,
    networkErrorLogging: true,
    clientHints: CLIENT_HINTS(),
  });
  const page: Current = {
    url,
    results: new Map(),
    done: null,
    errors: [],
    loaded: false,
    cookies,
    bounces: new BounceTracking({ cookies }),
    network,
    // a prompt the automation answers yes, as wptrunner's fake UI does,
    // until `set_permission` says otherwise
    media: fakeMediaDevices({ permission: 'prompt' }),
    permissions: {},
    watchers: new Set(),
    hidden: false,
    shownWatchers: new Set(),
    notifications: memoryNotifications(),
    clipboard: memoryClipboard(),
    storage,
    posture: null,
    deviceWatchers: new Set(),
    features: [],
    orientation: null,
    displayWatchers: new Set(),
    sensors: new Map(),
    authenticators: [],
    spcMode: 'none',
    headsets: new RunnerHeadsets(),
    pressure: new Map(),
    pressureWatches: new Map(),
    geolocation: null,
    geolocationWatches: new Set(),
    fake: fakeDevices(),
  };
  protocolHandlers.mode = '';
  protocolHandlers.urls.clear();
  current = page;
  let doc;
  try {
    doc = await network.html(url);
  } catch (error) {
    return { page, pixels: null, source: '', error: String(error) };
  }
  await show(
    h(Run, {
      key: `${serial++}`,
      first: {
        source: withTestRendered(doc.source, doc.type, crashtest),
        baseUrl: doc.url,
        charset: doc.charset,
        contentType: doc.type,
        headers: doc.headers,
        redirects: doc.redirects,
        prefetched: doc.prefetched,
        timing: doc.timing,
        earlyHints: doc.earlyHints,
      },
      network,
      page,
    }),
  );
  const deadline = performance.now() + budgetMs;
  while (
    (!page.loaded || stillWaiting(crashtest)) &&
    performance.now() < deadline
  ) {
    await pump(10);
  }
  if (!page.loaded || stillWaiting(crashtest)) {
    return { page, pixels: null, source: doc.source, error: 'TIMEOUT' };
  }
  // and for the window's `load`, which the frames the document is loading
  // hold as well (WPT's adopt-from-image-document): `onLoaded` is of what
  // the document itself asked for
  const complete = (): boolean => {
    const state = handle?.evaluate('document.readyState');
    return !state || state.threw || state.text.includes('complete');
  };
  while (!complete() && performance.now() < deadline) await pump(10);
  // wptrunner waits two animation frames once the document is ready for
  // its screenshot (`reftest-wait_webdriver.js`), and a test that resizes
  // something in a `requestAnimationFrame` without `reftest-wait` counts
  // on them
  for (let i = 0; i < 4; i++) await pump(12);
  let last = await readViewport();
  for (let i = 0; i < 8; i++) {
    await pump(i < 2 ? 8 : 30);
    const next = await readViewport();
    if (sameBytes(last, next))
      return { page, pixels: next, source: doc.source };
    last = next;
  }
  return { page, pixels: last, source: doc.source };
}

/**
 * A reftest against its references, as WPT has a test with several
 * (docs/writing-tests/reftests.md, "Multiple References"): it passes where
 * one of its match references matches, if it has any, and every mismatch
 * reference does not. A match reference after one that matched is not
 * rendered, and the outcome's `diff` is the nearest match's.
 */
async function runReftest(test: string, source: string): Promise<Outcome> {
  const started = performance.now();
  const url = urlFor(test);
  const refs = referencesOf(source);
  const ms = () => Math.round(performance.now() - started);
  const shot = await render(url, 10000);
  if (!shot.pixels) {
    return {
      test,
      kind: 'reftest',
      status: shot.error === 'TIMEOUT' ? 'TIMEOUT' : 'ERROR',
      message: shot.error,
      ms: ms(),
    };
  }
  const allowed = fuzzyOf(source);
  const a = shot.pixels;
  const compare = (b: Uint8ClampedArray) => {
    let diff = 0;
    let maxDiff = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
      );
      if (d > 0) {
        diff++;
        if (d > maxDiff) maxDiff = d;
      }
    }
    const same =
      diff === 0 ||
      (maxDiff <= allowed.maxDifference && diff <= allowed.totalPixels);
    return { diff, same };
  };
  const matches = refs.filter((ref) => ref.kind === 'match');
  let matched = matches.length === 0;
  let mismatched = true;
  let diff: number | undefined;
  let shown: Uint8ClampedArray | null = null;
  for (const ref of refs) {
    if (ref.kind === 'match' && matched) continue;
    // `about:blank` is an empty page, which no session fetches: white, as
    // a browser draws a document with nothing in it
    const refShot =
      ref.href.trim() === 'about:blank'
        ? {
            pixels: new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255),
            error: undefined,
          }
        : await render(referenceUrl(ref.href, url), 10000);
    if (!refShot.pixels) {
      return {
        test,
        kind: 'reftest',
        status: 'ERROR',
        message: `reference: ${refShot.error}`,
        ms: ms(),
      };
    }
    const result = compare(refShot.pixels);
    if (ref.kind === 'match') {
      if (diff === undefined || result.diff < diff || result.same) {
        diff = result.diff;
        shown = refShot.pixels;
      }
      if (result.same) matched = true;
    } else {
      if (result.same) mismatched = false;
      if (!shown) {
        diff = result.diff;
        shown = refShot.pixels;
      }
    }
  }
  if (process.env.WPT_SHOTS && shown) shots(test, a, shown);
  const pass = matched && mismatched;
  return {
    test,
    kind: 'reftest',
    status: pass ? 'PASS' : 'FAIL',
    diff,
    ms: ms(),
    errors: shot.page.errors.length ? shot.page.errors : undefined,
  };
}

/** `WPT_SHOTS=<dir>`: the test and its reference side by side, as a PNG. */
/**
 * Focus the document's surface as a press on it does, which is the focus a
 * browser's window gives its document: with no ring round it, and scrolling
 * nothing. Core scrolls a node focused any other way into view through the
 * pane around it, at the pane's next pass, and a surface the window's width
 * at the document's left took a page that had scrolled across since back to
 * its left edge (WPT's fixed-positioned-001).
 */
function focusSurface(surface: object | null | undefined): void {
  const root = (
    surface as {
      root?: { events?: { focus(node: object, reason: 'pointer'): void } };
    } | null
  )?.root;
  if (surface) root?.events?.focus(surface, 'pointer');
}

function shots(test: string, a: Uint8ClampedArray, b: Uint8ClampedArray) {
  const png = new PNG({ width: WIDTH * 2, height: HEIGHT });
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      for (const [image, dx] of [
        [a, 0],
        [b, WIDTH],
      ] as const) {
        const from = (y * WIDTH + x) * 4;
        const to = (y * WIDTH * 2 + x + dx) * 4;
        png.data[to] = image[from];
        png.data[to + 1] = image[from + 1];
        png.data[to + 2] = image[from + 2];
        png.data[to + 3] = 255;
      }
    }
  }
  writeFileSync(
    join(process.env.WPT_SHOTS!, test.replace(/[/?]/g, '__') + '.png'),
    PNG.sync.write(png),
  );
}

async function runTestharness(test: string, source: string): Promise<Outcome> {
  const started = performance.now();
  const long = /<meta\s+name=["']?timeout["']?\s+content=["']?long/i.test(
    source,
  );
  const budget = (long ? 60000 : 10000) * TIMEOUT_MULTIPLIER + 6000;
  // what keeps the test's service workers, as a tab's process holds them;
  // the threads of the test before go with it
  lastWorkers?.dispose();
  const serviceWorkers = new HtmlServiceWorkers();
  lastWorkers = serviceWorkers;
  // a cookie that names no `SameSite` is Lax, as WPT's cookies/samesite has it
  const cookies = new CookieJar({ laxByDefault: true });
  const storage = testStorage();
  const network = new HtmlNetwork({
    connectTimeout: 2500,
    serviceWorkers,
    storage,
    cookies,
    threadSetup: THREAD_SETUP,
    userAgent: USER_AGENT,
    networkErrorLogging: true,
    clientHints: CLIENT_HINTS(),
  });
  const url = urlFor(test);
  const page: Current = {
    url,
    results: new Map(),
    done: null,
    errors: [],
    loaded: false,
    cookies,
    bounces: new BounceTracking({ cookies }),
    network,
    // a prompt the automation answers yes, as wptrunner's fake UI does,
    // until `set_permission` says otherwise
    media: fakeMediaDevices({ permission: 'prompt' }),
    permissions: {},
    watchers: new Set(),
    hidden: false,
    shownWatchers: new Set(),
    notifications: memoryNotifications(),
    clipboard: memoryClipboard(),
    storage,
    posture: null,
    deviceWatchers: new Set(),
    features: [],
    orientation: null,
    displayWatchers: new Set(),
    sensors: new Map(),
    authenticators: [],
    spcMode: 'none',
    headsets: new RunnerHeadsets(),
    pressure: new Map(),
    pressureWatches: new Map(),
    geolocation: null,
    geolocationWatches: new Set(),
    fake: fakeDevices(),
  };
  protocolHandlers.mode = '';
  protocolHandlers.urls.clear();
  current = page;
  let doc;
  try {
    doc = await network.html(url);
  } catch (error) {
    return {
      test,
      kind: 'testharness',
      status: 'ERROR',
      message: String(error),
      ms: 0,
    };
  }
  await show(
    h(Run, {
      key: `${serial++}`,
      first: {
        source: doc.source,
        baseUrl: doc.url,
        charset: doc.charset,
        contentType: doc.type,
        headers: doc.headers,
        redirects: doc.redirects,
        prefetched: doc.prefetched,
        timing: doc.timing,
        earlyHints: doc.earlyHints,
      },
      network,
      page,
    }),
  );
  const deadline = performance.now() + budget;
  while (!page.done && performance.now() < deadline) await pump(10);
  const ms = Math.round(performance.now() - started);
  if (page.done) {
    return {
      test,
      kind: 'testharness',
      status: page.done.status,
      message: page.done.message,
      subtests: page.done.tests,
      ms,
      errors: page.errors.length ? page.errors : undefined,
    };
  }
  // The harness never finished: the subtests it did report, and one more
  // for what it never got to, as a harness timeout scores in wpt.fyi.
  return {
    test,
    kind: 'testharness',
    status: 'TIMEOUT',
    message: page.loaded ? 'harness did not complete' : 'document did not load',
    subtests: [
      ...page.results.values(),
      { name: '(harness timeout)', status: 'TIMEOUT' },
    ],
    ms,
    errors: page.errors.length ? page.errors : undefined,
  };
}

async function runCrashtest(test: string): Promise<Outcome> {
  const started = performance.now();
  const shot = await render(urlFor(test), 10000, true);
  return {
    test,
    kind: 'crashtest',
    status: shot.pixels
      ? 'PASS'
      : shot.error === 'TIMEOUT'
        ? 'TIMEOUT'
        : 'ERROR',
    message: shot.error,
    ms: Math.round(performance.now() - started),
  };
}

process.on('uncaughtException', (error) => {
  console.error('uncaught', error);
  process.exit(3);
});

const tests = readFileSync(listFile, 'utf8').split('\n').filter(Boolean);
for (const test of tests) {
  // what a test that ended early left running would be pressed into the next
  await sequences;
  releaseActions();
  let outcome: Outcome;
  try {
    const head = await new HtmlNetwork().html(urlFor(test));
    const source = head.source;
    if (isCrashtestName(test)) outcome = await runCrashtest(test);
    else if (referencesOf(source).length) {
      outcome = await runReftest(test, source);
    } else if (/testharness\.js/.test(source)) {
      outcome = await runTestharness(test, source);
    } else outcome = await runCrashtest(test);
  } catch (error) {
    outcome = {
      test,
      kind: 'testharness',
      status: 'ERROR',
      message: String((error as Error)?.stack ?? error).slice(0, 400),
      ms: 0,
    };
  }
  appendFileSync(outFile, JSON.stringify(outcome) + '\n');
}
await show(null);
process.exit(0);

/**
 * The links a page in a browser finds visited: its own address, which the
 * browser has in its history from the moment it shows the page, and
 * nothing else, `#` after it another address. WPT's `:visited` tests link
 * to `""` for that reason.
 */
function ownPageVisited(page: string): (url: string) => boolean {
  return (url) => url === page;
}
