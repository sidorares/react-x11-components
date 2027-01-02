// A page's dedicated workers (HTML 10.2.6.3), on the page process's side.
// Each is a thread of its own (`worker-thread.ts`) with a script engine and
// a host of its own, over an empty document: the same facade as a page's,
// made a worker's global (`__becomeWorker`). What reaches it from here and
// back is strings and the network's answers: a message is serialized in the
// realm that posts it and made again in the one it is posted to
// (`serializeClone`), as only primitives cross into a realm.
//
// A worker's network is the page's, asked from here, so the browser's
// policy holds for it. `importScripts` is the one call that has to have its
// answer before it returns: the thread asks on a port of its own and waits
// on a shared word (`Atomics.wait`) while this side fetches, then reads the
// answer off the port (`receiveMessageOnPort`). The thread blocks; the page
// does not.
import { isClassicScriptType } from '../dom.js';
import { facadeCache } from './engine.js';
import type { ValueModule } from './script-origin.js';
import { readDataUrl } from '../network.js';
import {
  determineReferrer,
  referrerPolicyOf,
  referrerPolicyOfHeaders,
} from '../referrer.js';
import type { ReferrerPolicy } from '../referrer.js';
import type { FetchMode } from '../fetch-metadata.js';
import { trustworthy } from '../fetch-metadata.js';
import { documentPolicyProfiles } from '../document-policy.js';
import { originOf } from './fetch-hops.js';
import {
  embedderPolicyOf,
  embedderReportingOf,
  type EmbedderPolicy,
  type EmbedderReporting,
} from './coop.js';
import { reportEndpointsOf } from './csp-host.js';
import type { CspRequest } from '../csp.js';
import { builtinModule, threadEntry } from './platform.js';
import type {
  AbortControllerClass,
  AbortSignalLike,
  MessagePortLike as MessagePort,
  UrlClass,
  WorkerLike,
  WorkerThreadsModule,
} from './platform.js';
import { wholeBytes } from './host.js';
import type { Primitive } from './dom.js';
import { keepFrameAs } from '../frame-store.js';
import { gpuLockBuffer } from '../webgl.js';
import type {
  FetchRequest,
  FetchResponse,
  PageWorkersLike,
  WorkerInit,
} from './host.js';
import type { HtmlWebTransport } from '../transport.js';
import { TransportRelay } from './transport-relay.js';
import type { TransportAsk, TransportTell } from './transport-relay.js';
import { SocketRelay } from './socket-relay.js';
import type { UsbAsk, UsbMessage, UsbPort, UsbTell } from './usb.js';
import { PageCodecs } from './codecs.js';
import type { CodecRelay } from './codecs.js';
import { MLRelay, mlInit } from './ml-relay.js';
import type { MLAsk, MLInit, MLTell } from './ml-relay.js';
import type { HtmlWebNN } from '../webnn.js';
import type { SocketAsk, SocketTell } from './socket-relay.js';
import type { HtmlWebSocket } from '../socket.js';
import type { HtmlGLContext, HtmlGLOptions, HtmlWebGL } from '../webgl.js';
import type { CanvasText, TextSetting } from '../canvas-text.js';
import type { FontFaceInit } from '../css/parse.js';
import type {
  HtmlNotification,
  HtmlNotifications,
  HtmlShownNotification,
} from '../notifications.js';
import type {
  HtmlDevices,
  HtmlIdleState,
  HtmlPressure,
  HtmlPressureSource,
} from '../devices.js';
import type { ChannelRelay } from './peers.js';
import { answerDatabases } from './idb-remote.js';
import type { DatabasesAsk } from './idb-remote.js';
import { FsError, opfsOp, releaseOwner } from './opfs.js';
import {
  closeChannel,
  openChannel,
  postChannel,
  queryLocks,
  releaseClient,
  releaseLock,
  requestLock,
} from './page-channels.js';
import type { ChannelEnd } from './page-channels.js';
import type { HtmlCacheAnswer, HtmlCacheAsk } from '../cache-storage.js';
import type { HtmlIndexedDB } from '../storage.js';
import { arrived, besideText } from './shared-memory.js';
import type { Beside } from './shared-memory.js';

declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };
declare const performance: { now(): number; timeOrigin: number };
declare const URL: UrlClass;
declare const setTimeout: (fn: () => void, ms: number) => { unref?(): void };
declare const clearTimeout: (timer: unknown) => void;
declare const setInterval: (fn: () => void, ms: number) => unknown;
declare const clearInterval: (timer: unknown) => void;
declare const AbortController: AbortControllerClass;
type AbortController = InstanceType<AbortControllerClass>;

const { MessageChannel, Worker: Thread } =
  builtinModule<WorkerThreadsModule>('worker_threads');

/** What a page's workers are given by the page they are the workers of. */
export interface PageWorkersSeams {
  /** A worker's request, and the worker that made it. */
  fetch(
    request: FetchRequest,
    signal: AbortSignalLike,
    id?: number,
  ): Promise<FetchResponse>;
  /** A port to the page's USB devices for a worker (`usb.ts`). */
  usb?(tell: (message: UsbMessage) => void): UsbPort;
  /** What a worker's WebTransport sessions are carried over: the page's
   *  own seam, read as each session opens. */
  readonly webTransport?: HtmlWebTransport;
  /** What a worker's WebSockets are carried over: the page's own seam,
   *  read as each connection opens. */
  readonly webSocket?: HtmlWebSocket;
  /** What a worker's WebGL contexts draw through: the page's own seam, read
   *  as each context opens. */
  readonly webgl?: HtmlWebGL;
  /** What a worker's WebNN runs its graphs on: the page's own engine, read as
   *  each context is made. */
  readonly webnn?: HtmlWebNN;
  /** The page's text engine, which a worker's canvases set their text in:
   *  asked as each string is drawn or measured. */
  canvasText?(): CanvasText | null;
  /** A blob URL the page made, for the worker `id` (`ownerBlob`): its type
   *  and its bytes as base64, or null for none. Asked only for one of the
   *  worker's own origin. */
  blob?(id: number, url: string): { type: string; base64: string } | null;
  /** One the worker made, for the page's documents to read, and one it
   *  revoked, whoever made it. */
  blobMade?(id: number, url: string, type: string, base64: string): void;
  blobRevoked?(url: string): void;
  /** The page's shared workers (`DomShared.sharedWorkers`), which every
   *  realm of the page connects to: where there are none, each set of
   *  workers has its own. */
  sharedWorkers?(): Map<string, SharedThread>;
  /** What a worker's `Notification`s reach: the page's own seam. */
  readonly notifications?: HtmlNotifications;
  /** What a worker's `PressureObserver`s read: the page's source. */
  readonly pressure?: HtmlPressure;
  /** The machine's memory as a page is told it (`deviceMemoryOf`). */
  readonly deviceMemory?: number | null;
  /** What a worker's `IdleDetector` and its badge reach: the page's. */
  readonly devices?: HtmlDevices;
  /** Where each permission stands for the page, handed to a worker as it
   *  starts. */
  permissions?(): Record<string, string>;
  log(level: string, text: string): void;
  userAgent: string;
  language: string;
  globalPrivacyControl?: boolean;
  /** A worker asked for a connection its frozen document cannot hold
   *  (`freeze`): the document goes, as one the cache drops. */
  letGo(): void;
  /** A worker posted a message, for the page's `Worker`. */
  message(id: number, data: string): void;
  /** A worker asked of a data channel the page handed it. */
  rtc?(id: number, message: ChannelRelay): void;
  /** A worker's script threw what nothing there caught; or, `failed`, its
   *  script did not come or did not parse, which is a plain `error` at its
   *  `Worker` (HTML 10.2.4, "run a worker", step 24). */
  error(
    id: number,
    message: string,
    filename: string,
    line: number,
    column: number,
    failed?: boolean,
  ): void;
  /** What a worker's `caches` ask, in the store the page's are kept in. */
  caches?(origin: string, ask: HtmlCacheAsk): Promise<HtmlCacheAnswer>;
  /** Where a worker's IndexedDB databases are kept: the store its page's
   *  are, so what either writes the other reads. Absent or null, a worker's
   *  are its thread's own memory. */
  databases?(): HtmlIndexedDB | null;
  /** What a service worker's `cookieStore` asks of the jar (`DomHost`'s
   *  `cookie` op: `list` or `store`, for `url`), which this process holds:
   *  held here to the worker's own origin, whatever the thread says. */
  cookie?(id: number, op: string, url: string, arg: string): Primitive;
  /** What a service worker's realm said to its registry, and the bytes of a
   *  body it handed on (`sw-registry.ts`). */
  service?(id: number, text: string, bytes?: Uint8Array): void;
  /** A script a worker imports, where it does not come from the network: a
   *  service worker's, from those it was installed with, and `type` where it
   *  imports a JSON or a text module. */
  script?(
    id: number,
    url: string,
    type?: ValueModule,
    written?: CspRequest['written'],
  ): Promise<string | null | { source: string; url: string }>;
  /** A worker's thread started, or ended, whoever ended it. */
  started?(id: number, init: WorkerInit): void;
  exited?(id: number): void;
}

/** What the thread is started with. */
export interface WorkerThreadData {
  init: WorkerInit;
  /** The facade's code cache, so a worker's realm is not compiled from its
   *  source again (`engine.ts`, `installFacade`). */
  facade: Uint8Array | null;
  userAgent: string;
  language: string;
  globalPrivacyControl?: boolean;
  /** The port `importScripts` asks on, and the word it waits on. */
  sync: MessagePort;
  flag: SharedArrayBuffer;
  /** The word that says whether the page's document is frozen, and the one
   *  that counts the threads stopped for it (`PageWorkers.freeze`). */
  frozen: SharedArrayBuffer;
  stopped: SharedArrayBuffer;
  /** Where each permission stands, which `permissionMoved` keeps current. */
  permissions: Record<string, string>;
  /** Whether the page process keeps the worker's IndexedDB databases, and
   *  whether that store keeps blobs apart from their records; null where
   *  they are the thread's own. */
  databases: { blobs: boolean } | null;
  /** Whether the page has anything to show a notification with. */
  notifies: boolean;
  /** `navigator.deviceMemory`, or null where the page's host says nothing. */
  deviceMemory: number | null;
  /** Whether the page can tell whether its user is there. */
  tellsIdle: boolean;
  /** The detectors its page's host has (`HtmlShapes`). */
  shapes: string[];
  /** Whether the page has a GPU, which the thread may open one of its own
   *  on (`gpuWebGL`): its contexts then draw here, where the page's thread
   *  is not held up by a glass panel's frames. */
  gpu: boolean;
  /** What the page's WebNN engine runs, or null where it has none. */
  webnn: MLInit | null;
  /** The lock every thread takes its turns at the GPU by (`useGpuLock`). */
  gpuLock: SharedArrayBuffer;
  /** One word: the frames this thread shipped that the page has not taken. */
  gpuInflight: SharedArrayBuffer;
  /** When the page made it, as `performance.timeOrigin +
   *  performance.now()` reads it here, which a thread's own origin and
   *  `now` come to alike: where the worker's time starts (HR Time 3, the
   *  time origin), however long its thread takes to come up. */
  born: number;
}

/** What the thread tells this side. */
export type FromWorker =
  /** Its modules are in, and it can be terminated (`PageWorkers.end`). */
  | { kind: 'up' }
  /** It opened a GPU context of its own, which ending it has to let go of
   *  first (`PageWorkers.end`). */
  | { kind: 'gpu' }
  /** It let its contexts go. */
  | { kind: 'gpuGone' }
  /** A frame its GPU drew, for a canvas of the page's: the pixels are moved,
   *  and the number is the one the message that names it will carry. */
  | {
      kind: 'gpuFrame';
      id: number;
      width: number;
      height: number;
      data: Uint8ClampedArray;
    }
  /** A worker's `Notification`, over the page's seam. */
  | { kind: 'notification'; id: number; show: HtmlNotification }
  | { kind: 'notification'; id: number; close: true }
  | { kind: 'notification'; id: number; focus: true }
  /** A worker's pressure connection, over the page's seam. */
  | { kind: 'pressure'; id: number; source: string }
  | { kind: 'pressure'; id: number; stop: true }
  /** A worker's idle detector, and one that stopped. */
  | { kind: 'idle'; id: number; threshold: number | null }
  | {
      kind: 'shapes';
      id: number;
      of: 'faces' | 'barcodes' | 'text';
      ask: 'detect' | 'formats' | 'ready';
      given: unknown[];
    }
  | { kind: 'badge'; badge: number | 'flag' | null }
  /** A blob URL the worker made, with what it names, or revoked. */
  | { kind: 'blob'; url: string; type?: string; base64?: string }
  | { kind: 'message'; data: string; memory?: Beside }
  | {
      kind: 'error';
      message: string;
      filename: string;
      line: number;
      column: number;
      failed?: boolean;
    }
  | { kind: 'fetch'; id: number; request: FetchRequest }
  | { kind: 'abort'; id: number }
  | { kind: 'log'; level: string; text: string }
  | { kind: 'close' }
  /** What a service worker's realm says to its registry. */
  | { kind: 'service'; text: string; bytes?: Uint8Array }
  /** What a worker's `caches` ask. */
  | { kind: 'caches'; id: number; origin: string; ask: HtmlCacheAsk }
  /** A worker's own `Worker` (HTML 10.2.6.3): started, posted to and ended
   *  by this process, which is where its thread runs. */
  | { kind: 'nested'; op: 'start'; child: number; init: WorkerInit }
  | {
      kind: 'nested';
      op: 'post';
      child: number;
      data: string;
      memory?: Beside;
    }
  | { kind: 'nested'; op: 'end'; child: number }
  /** Where a module of its own worker's graph may be asked for, or null
   *  where the worker's policies refuse it. */
  | { kind: 'nested'; op: 'policy'; ask: number; url: string | null }
  /** A `BroadcastChannel` of the worker's opened, posted to or closed
   *  (`HostSeams.broadcast`): every channel of the process is this one's.
   *  It opens with the worker's origin, `''` for an opaque one, and its
   *  name. */
  | {
      kind: 'bc';
      op: 'open' | 'post' | 'close';
      id: number;
      origin: string;
      name: string;
      message: string;
      memory?: Beside;
    }
  /** An op of a codec of the platform's, which is the page process's. */
  | { kind: 'codec'; op: CodecRelay }
  | TransportAsk
  | SocketAsk
  | UsbAsk
  | MLAsk
  | ChannelRelay;

/** What this side tells the thread. A message has the shared memory its text
 *  names beside it (`shared-memory.ts`), both ways. */
export type ToWorker =
  | { kind: 'message'; data: string; memory?: Beside }
  | UsbTell
  /** Let go of the GPU contexts: it is to end. */
  | { kind: 'releaseGpu' }
  /** What a service worker's registry says to its realm. */
  | { kind: 'service'; text: string }
  /** What a worker's `caches` asked came to. */
  | { kind: 'caches'; id: number; answer: HtmlCacheAnswer }
  | { kind: 'permission'; name: string; state: string }
  /** What became of a worker's notification. */
  | { kind: 'notification'; id: number; told: string }
  /** A pressure source's state, for one of the worker's connections. */
  | { kind: 'pressure'; id: number; state: string; time: number }
  /** Whether the user is there, for one of its idle detectors. */
  | { kind: 'idle'; id: number; state: HtmlIdleState }
  | { kind: 'shapes'; id: number; found?: unknown; failed?: string }
  /** What a codec of the platform's came to (`CodecRelay`). */
  | { kind: 'codec'; id: number; said: string; what: unknown }
  /** What another channel of the worker's channel's posted. */
  | { kind: 'bc'; id: number; message: string; memory?: Beside }
  | {
      kind: 'fetched';
      id: number;
      /** Its headers; with `streaming`, its body follows as `chunk`s. */
      response?: FetchResponse & { streaming?: boolean };
      error?: string;
    }
  | { kind: 'chunk'; id: number; bytes: Uint8Array }
  | { kind: 'fetchEnd'; id: number; error: string | null }
  /** The word that says whether the page's document is frozen changed. */
  | { kind: 'suspended' }
  /** A lock the worker asked for is held, or was stolen from it. */
  | { kind: 'lock'; id: number; stolen?: true }
  /** What a worker's own `Worker` said: a message, or an error, by the
   *  number the worker knows it by. */
  | {
      kind: 'nested';
      op: 'message';
      child: number;
      data: string;
      memory?: Beside;
    }
  | {
      kind: 'nested';
      op: 'error';
      child: number;
      message: string;
      filename: string;
      line: number;
      column: number;
      failed?: boolean;
    }
  /** Whether its policies let its own worker's graph have a module. */
  | {
      kind: 'nested';
      op: 'policy';
      ask: number;
      request: Pick<CspRequest, 'url' | 'destination' | 'written'>;
    }
  | TransportTell
  | SocketTell
  | MLTell
  | ChannelRelay;

const threadSource = threadEntry(
  (import.meta as { url: string }).url,
  'worker-thread',
);

/** Take a notification down, whatever the host's hook makes of it. */
function closeNotification(shown: HtmlShownNotification | null | undefined) {
  try {
    void Promise.resolve(shown?.close()).catch(() => {});
  } catch {
    // nothing is left to hear it did not close
  }
}

/** What a thread asks on its synchronous port, where it sleeps until it is
 *  answered: an `importScripts`, or a synchronous `XMLHttpRequest`, which the
 *  page's network is awake to make. */
type SyncAsk =
  | {
      url: string;
      type?: ValueModule;
      /** What it is to Fetch: the worker's own script, or one it imports
       *  (`Sec-Fetch-Dest`, `-Mode`). */
      destination?: string;
      mode?: FetchMode;
      /** Whether it is a module's, whose type is judged with its graph. */
      module?: boolean;
      credentials?: 'omit' | 'same-origin' | 'include';
      /** Its URL as the page wrote it (`WorkerInit.written`). */
      written?: string;
      /** And an import's, as the script that imports it says it. */
      importing?: CspRequest['written'];
    }
  | { id: number; request: FetchRequest }
  | { id: number; abort: true }
  /** An op on the origin private file system (`opfs.ts`), which this
   *  process holds for the worker's page and its workers alike. */
  | { id: number; opfs: [string, string, string, string, string] }
  /** An op on the store its IndexedDB databases are kept in
   *  (`PageWorkersSeams.databases`). */
  | { id: number; databases: DatabasesAsk }
  /** A blob URL the worker's page made (`PageWorkersSeams.blob`). */
  | { id: number; blob: string }
  /** Whether the page's pressure source is supported (`pressure.ts`). */
  | { id: number; pressure: string }
  /** A `navigator.locks` op (`HostSeams.locks`), which this process holds
   *  by origin for the page, its frames and every worker of theirs. */
  | {
      id: number;
      locks: [
        string,
        string,
        'request' | 'release' | 'query',
        number,
        string,
        boolean,
        string,
      ];
    }
  /** An op on the page's GPU (`HtmlWebGL`), which a worker's WebGL contexts
   *  draw through: a context is the page process's, its calls are asked
   *  and slept on, since `getError` and `readPixels` answer at once. */
  | { id: number; gl: GLAsk; quiet?: true }
  /** What a worker's canvas asks of the page's fonts (`canvas-text.ts`): a
   *  worker has no text engine, and sets its text in the page's. */
  | { id: number; text: TextAsk }
  /** A service worker's `cookieStore` op (`PageWorkersSeams.cookie`): the
   *  jar is this process's, and a read is answered at once. */
  | { id: number; cookie: [string, string, string] };

/** What a worker's canvas asks of the fonts, as `CanvasText` has them; and
 *  `face`, a face of its `fonts` that loaded, or with no bytes one taken
 *  out. */
export type TextAsk =
  | ['now']
  | ['font', string]
  | ['measure', string, string, TextSetting]
  | ['shape', string, string, TextSetting]
  | [
      'raster',
      string,
      string,
      number,
      TextSetting,
      number,
      (readonly [number, number][])?,
    ]
  | ['face', number, string, FontFaceInit, Uint8Array | null];

/** What a text ask comes to, for the thread asleep on it. */
type TextAnswer = { value?: unknown; none?: true; error?: string };

/** What a worker asks of its WebGL contexts: its own number for each. */
export type GLAsk =
  | ['open', HtmlGLOptions]
  | ['run', number, unknown[]]
  | ['resize', number, number, number]
  | ['present', number, number]
  | ['sync']
  | ['snapshot', number]
  | ['discard', number, number]
  | ['frame', number, number]
  | ['dispose', number];

interface Running {
  /** What waits for the worker's policies to say of its own workers'
   *  modules (`_nested`), by number. */
  policies: Map<number, (url: string | null) => void>;
  policyAsks: number;
  /** What it was started as. */
  init: WorkerInit;
  thread: WorkerLike;
  /** Whether its modules are in, as it said (`end`). */
  up: boolean;
  /** Whether it holds a GPU context of its own (`end`). */
  gpu: boolean;
  gpuInflight: SharedArrayBuffer;
  url: string;
  /** What its channels are keyed by where its owner's origin is opaque and
   *  is its own (`WorkerInit.opaque`). */
  opaque?: string;
  sync: MessagePort;
  fetches: Map<number, AbortController>;
  /** Its WebTransport sessions, made the first time it opens one. */
  transports: TransportRelay | null;
  /** Its WebSockets, made the first time it opens one. */
  sockets: SocketRelay | null;
  ml: MLRelay | null;
  /** Its notifications that are showing. */
  shown: Map<number, HtmlShownNotification | null>;
  /** Its pressure connections, by its number for each. */
  pressure: Map<number, () => void>;
  /** Its idle detectors, the same. */
  idle: Map<number, () => void>;
  /** Its WebGL contexts, made on the page's GPU as it opens them. */
  gl: Map<number, HtmlGLContext>;
  /** What its canvases set text in: the page's engine and its own faces,
   *  made the first time it asks. */
  text: CanvasText | null;
  /** The workers it started itself, run from here, made the first time it
   *  starts one: what each is known by there, and here. */
  /** The clients the worker's locks went by, and their origins: let go of
   *  as its thread ends. */
  lockClients: Map<string, string>;
  /** Its `BroadcastChannel`s, closed as its thread ends. */
  channels: Map<number, { key: string; end: ChannelEnd }>;
  /** The platform's codecs the worker has open. */
  codecs: PageCodecs | null;
  /** Its ports to the page's USB devices, by the number it knows each by. */
  usb: Map<number, UsbPort>;
  nested: {
    workers: PageWorkers;
    ids: Map<number, number>;
    /** And the other way round. */
    byChild: Map<number, number>;
  } | null;
}

/** How many workers one page may have running at once. A page that spawns
 *  without end would otherwise make a thread each time; past this the
 *  request is logged and dropped, as a browser caps a page's workers.
 *  Firefox allows 512 to a site and Chrome none this low; an idle thread
 *  here is some 20 MB, so 64 is about a gigabyte and a half. Nothing
 *  collects a worker its page can no longer reach, as a browser does, so
 *  a page that makes one a test and ends none holds them all: WPT's
 *  `transfer-datachannel` makes 37, and at 16 every test after the
 *  sixteenth waited for a worker that never started. */
const MAX_WORKERS = 64;

/** What a worker's thread may hold, in megabytes of V8's old and young
 *  space, read as each thread starts. Node ends a thread that grows past it
 *  with `ERR_WORKER_OUT_OF_MEMORY`; Bun 1.4 does not enforce it (the pane's
 *  own bounds are the backstop there), so it is a hint, not a guarantee. A
 *  thread uses some 90 MB of it before its worker's script does anything, so
 *  the worker's own code has the rest, where Chrome gives one gigabytes: a
 *  worker that holds a lot at once is ours to keep small (`handing` in
 *  `caches.ts`). Exported from this module though not from the package, so a
 *  test can lower it, as `stallClock` is held.
 *
 *  The young space is a cap V8 grows to as a thread starts, which allocates
 *  fast, and then keeps: at 64 every thread held 67 MB of it whatever its
 *  worker went on to do, a third of what a worker cost, and WPT's
 *  `transfer-datachannel`, 45 workers none of which its page ends, peaked
 *  past 7 GB. At 16 a thread holds some 10 MB of it, and starts as fast. */
export const workerResourceLimits = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 16,
};

/** How long a thread started ahead waits for a worker to take it before it
 *  is let go: a page that starts one worker starts more as a rule, and one
 *  that stopped has no thread held for it after this. */
const SPARE_IDLE_MS = 30_000;

/** A thread started before a worker asks for one: its modules are loaded
 *  as a thread's are, and it waits for what a worker is to it
 *  (`WorkerThreadData`) on a port of its own. Loading them is most of what
 *  starting a worker costs, half a second from source and a good part of it
 *  from the build, which a page that makes workers one after another paid
 *  for each. One is kept, for the process, made once a worker has started
 *  a thread, and let go after `SPARE_IDLE_MS`. It holds the process open
 *  for nothing while it waits (`unref`). */
interface SpareThread {
  thread: WorkerLike;
  take: { postMessage(message: unknown, transfer?: unknown[]): void };
  /** the limits it was started with, which a test may have changed since */
  limits: string;
  up: boolean;
  /** what its owner listens with once it is taken */
  heard: {
    message: ((m: FromWorker) => void)[];
    error: ((e: Error) => void)[];
    exit: ((code: number) => void)[];
  };
  taken: boolean;
  gone: boolean;
  /** settled as its thread exits */
  exited: Promise<void>;
}

let spareThread: SpareThread | null = null;
let spareTimer: unknown = null;
let sparesOn = true;

/** Whether workers start on a thread started ahead, and whether one is kept:
 *  off, the one waiting is let go. For a test that holds what a thread does
 *  as it starts. */
export function useSpareThreads(on: boolean): Promise<void> {
  sparesOn = on;
  const spare = spareThread;
  if (on || !spare) return Promise.resolve();
  dropSpare(spare);
  // it holds the process open while its end is waited for, or a caller with
  // nothing else to do ends in the middle of the wait
  if (!spare.gone) spare.thread.ref();
  return spare.exited;
}

function limitsKey(): string {
  return JSON.stringify(workerResourceLimits);
}

/** Start the spare, where there is none. */
/** How many worker threads are loading their modules: the spare waits for
 *  none to be (`threadFor`). */
let threadsLoading = 0;

function primeSpare(): void {
  if (threadsLoading > 0) return;
  if (spareThread || !sparesOn) return;
  const { port1, port2 } = new MessageChannel();
  const source = threadSource();
  const thread = new Thread(source, {
    workerData: { spare: port2 },
    transferList: [port2],
    name: 'worker',
    eval: typeof source === 'string',
    resourceLimits: { ...workerResourceLimits },
  });
  let exit = (): void => {};
  const spare: SpareThread = {
    exited: new Promise<void>((resolve) => (exit = resolve)),
    thread,
    take: port1,
    limits: limitsKey(),
    up: false,
    heard: { message: [], error: [], exit: [] },
    taken: false,
    gone: false,
  };
  (port1 as { unref?(): void }).unref?.();
  thread.on('message', (m: FromWorker) => {
    if (m.kind === 'up') spare.up = true;
    if (spare.taken) for (const fn of spare.heard.message) fn(m);
  });
  // after its listener: Node refs a worker again as it is given one
  thread.unref();
  thread.on('error', (error: Error) => {
    if (spare.taken) for (const fn of spare.heard.error) fn(error);
    else dropSpare(spare);
  });
  thread.on('exit', (code: number) => {
    spare.gone = true;
    exit();
    if (spare.taken) for (const fn of spare.heard.exit) fn(code);
    else if (spareThread === spare) spareThread = null;
  });
  spareThread = spare;
  armSpareTimer();
}

function armSpareTimer(): void {
  if (spareTimer) clearTimeout(spareTimer);
  const timer = setTimeout(() => {
    spareTimer = null;
    if (spareThread) dropSpare(spareThread);
  }, SPARE_IDLE_MS);
  timer.unref?.();
  spareTimer = timer;
}

/** Let the spare go: once it is up, since a thread ended in the middle of
 *  loading its modules can take the process with it (`PageWorkers.end`). */
function dropSpare(spare: SpareThread): void {
  if (spareThread === spare) spareThread = null;
  if (spare.taken || spare.gone) return;
  if (spare.up) void spare.thread.terminate();
  else {
    const wait = setInterval(() => {
      if (spare.gone) clearInterval(wait);
      else if (spare.up) {
        clearInterval(wait);
        void spare.thread.terminate();
      }
    }, 50);
    (wait as { unref?(): void }).unref?.();
  }
}

/** A thread for a worker: the spare, handed what the worker is, where one
 *  is waiting, else one started for it; and a spare started for the next. */
function threadFor(
  data: WorkerThreadData,
  name: string,
): { thread: WorkerLike; up: boolean } {
  const spare = spareThread;
  let got: { thread: WorkerLike; up: boolean } | null = null;
  if (spare && sparesOn && !spare.gone && spare.limits === limitsKey()) {
    spareThread = null;
    spare.taken = true;
    spare.take.postMessage(data, [data.sync]);
    spare.thread.ref();
    const facade: WorkerLike = {
      postMessage: (message, transfer) =>
        spare.thread.postMessage(message, transfer),
      on: ((event: 'message' | 'error' | 'exit', fn: never) => {
        (spare.heard[event] as unknown[]).push(fn);
      }) as WorkerLike['on'],
      terminate: () => spare.thread.terminate(),
      ref: () => spare.thread.ref(),
      unref: () => spare.thread.unref(),
    };
    got = { thread: facade, up: spare.up };
  }
  if (!got) {
    const source = threadSource();
    got = {
      thread: new Thread(source, {
        workerData: data,
        transferList: [data.sync],
        name,
        eval: typeof source === 'string',
        resourceLimits: { ...workerResourceLimits },
      }),
      up: false,
    };
  }
  // the next spare is started once no worker's thread is loading, never
  // beside one: threads loading their modules at once on a runner of two
  // cores took a worker's first message past the five seconds a test gives
  // it (canvas-text's and cross-origin-reads' workers, after #3522; the
  // latter starts three workers in one task, so waiting for the first alone
  // was not enough)
  if (got.up) primeSpare();
  else {
    threadsLoading += 1;
    let done = false;
    const settle = (): void => {
      if (done) return;
      done = true;
      threadsLoading -= 1;
      if (threadsLoading === 0) primeSpare();
    };
    got.thread.on('message', (m: never) => {
      if ((m as FromWorker).kind === 'up') settle();
    });
    got.thread.on('error', settle);
    got.thread.on('exit', settle);
  }
  armSpareTimer();
  return got;
}

let pageWorkersMade = 0;

/** A blob URL's origin, as its path names it (`blob:<origin>/<id>`), or
 *  null where it names none. */
function blobOrigin(url: string): string | null {
  const m = /^blob:(.*)\/[^/]*$/i.exec(url.replace(/#.*$/, ''));
  if (!m) return null;
  try {
    return new URL(m[1]).origin;
  } catch {
    return null;
  }
}

/** Whether a blob URL is of a worker's origin: its own to read, to hand its
 *  page and to revoke. */
function ownsBlob(init: WorkerInit, url: string): boolean {
  return init.origin !== 'null'
    ? !/^data:/i.test(init.url) && blobOrigin(url) === init.origin
    : /^blob:null\//i.test(init.url) && /^blob:null\//i.test(url);
}

/**
 * A shared worker's thread, which every realm of a page connects to (HTML
 * 10.2.6.4, "the SharedWorker constructor": one for the origin that made
 * it, its script and its name), its frames' with a script among them, each
 * of which has a set of workers of its own. It runs in the set of the realm
 * that made it, and each realm that connects is a number on its one
 * channel: what a realm posts reaches the thread as `{ r, t }`, and what
 * the thread posts as `{ r, t }` goes to that realm alone, so the
 * connections and the ports of two realms never meet (`sharedMessage`).
 */
export interface SharedThread {
  key: string;
  /** The set it runs in, and its number there. */
  owner: PageWorkers;
  id: number;
  options: string;
  /** Each realm connected, by its number on the channel: its set, and the
   *  number it knows the thread by. */
  realms: Map<number, { workers: PageWorkers; id: number }>;
  next: number;
  /** Made with `extendedLifetime`: it goes on for `LINGER_MS` once no realm
   *  is connected to it. */
  extended: boolean;
  /** What ends it then, while none is. */
  lingering: ReturnType<typeof setTimeout> | null;
}

/** How long a shared worker made with `extendedLifetime` goes on with no
 *  realm connected to it, for the next page to connect to or for it to
 *  finish what it is at: what Chrome gives one. */
const LINGER_MS = 30_000;

/** How a shared worker is found (HTML 10.2.6.4): by the storage key of what
 *  made it, its URL and its name. */
const sharedKey = (storage: string, url: string, name: string): string =>
  `${storage}\u0000${url}\u0000${name}`;

export class PageWorkers implements PageWorkersLike {
  private _running = new Map<number, Running>();
  private _seq = 0;
  /** This set of workers' own, apart from every other page's. */
  private readonly _uid = ++pageWorkersMade;
  private _disposed = false;
  /** The word that says the document is frozen, and the count of threads
   *  stopped for it: the page's, which its workers' own workers share. */
  private readonly _frozen: SharedArrayBuffer;
  private readonly _stopped: SharedArrayBuffer;
  /** Threads ended before they were up, which go on loading until they are
   *  (`end`) and hold what a running thread holds, so they count against the
   *  limit: a page that starts and ends workers in a loop has no other. */
  private readonly _ending = new Set<Running>();
  /** The shared workers this set is connected to, by the number each is
   *  known by here, and its number on each's channel. */
  private readonly _connections = new Map<
    number,
    { thread: SharedThread; r: number }
  >();
  /** The shared workers whose threads this set runs, by their number. */
  private readonly _shares = new Map<number, SharedThread>();

  constructor(
    private readonly _seams: PageWorkersSeams,
    private readonly _limit: number = MAX_WORKERS,
    /** Whether a thread keeps the process alive only while something waits
     *  on it (`hold`): a service worker's stays with no page to answer for
     *  it, and held the process 30 seconds past its last client. */
    private readonly _background: boolean = false,
    /** The page's set, where this is a worker's own: its threads count
     *  against the page's limit, which nesting would otherwise multiply
     *  without end, and stop with the page's document. */
    private readonly _root: PageWorkers | null = null,
  ) {
    this._frozen = _root?._frozen ?? new SharedArrayBuffer(4);
    this._stopped = _root?._stopped ?? new SharedArrayBuffer(4);
  }

  /** The threads this set holds, its workers' own among them. */
  private _live(): number {
    let live = this._running.size + this._ending.size;
    for (const running of this._running.values()) {
      if (running.nested) live += running.nested.workers._live();
    }
    return live;
  }

  /** A worker's number, for one that is never started: refused before its
   *  script was asked for. */
  refuse(): number {
    return ++this._seq;
  }

  sharedRuns(storage: string, url: string, name: string): boolean {
    const found = this._seams
      .sharedWorkers?.()
      .get(sharedKey(storage, url, name));
    return !!found && found.owner._running.has(found.id);
  }

  start(init: WorkerInit): number {
    // an opaque origin is no other's (HTML 7.1.1.1), so a sandbox's is a
    // thread of its own, which no other realm connects to
    const index =
      init.shared && init.origin !== 'null'
        ? this._seams.sharedWorkers?.()
        : undefined;
    const key = sharedKey(
      init.storage ?? init.origin,
      init.url,
      init.name ?? '',
    );
    const found = index?.get(key);
    if (found && found.owner._running.has(found.id)) {
      const id = ++this._seq;
      if (this._disposed) return id;
      // one made with other options is no connection to it: the
      // `SharedWorker` hears `error`, a task later, and its port nothing
      if (found.options !== (init.sharedOptions ?? '')) {
        setTimeout(() => {
          if (!this._disposed) this._seams.error(id, '', '', 0, 0, true);
        }, 0);
        return id;
      }
      const r = found.next++;
      found.realms.set(r, { workers: this, id });
      if (found.lingering) {
        clearTimeout(found.lingering);
        found.lingering = null;
        found.owner.hold(found.id, true);
      }
      this._connections.set(id, { thread: found, r });
      return id;
    }
    const id = ++this._seq;
    if (this._disposed) return id;
    if ((this._root ?? this)._live() >= this._limit) {
      this._seams.log(
        'warn',
        `A page tried to start more than ${this._limit} workers at once; ${init.url} was not started.`,
      );
      return id;
    }
    const { port1, port2 } = new MessageChannel();
    const flag = new SharedArrayBuffer(4);
    const gpuInflight = new SharedArrayBuffer(4);
    // an opaque origin's databases are its own, a data: URL worker's among
    // them, whatever keeps its page's
    const databases =
      init.origin === 'null' || /^data:/i.test(init.url)
        ? null
        : (this._seams.databases?.() ?? null);
    const data: WorkerThreadData = {
      init,
      facade: facadeCache(),
      userAgent: this._seams.userAgent,
      language: this._seams.language,
      globalPrivacyControl: this._seams.globalPrivacyControl === true,
      sync: port2,
      flag,
      frozen: this._frozen,
      stopped: this._stopped,
      permissions: this._seams.permissions?.() ?? {},
      databases: databases && { blobs: !!databases.blobs },
      notifies: !!this._seams.notifications,
      deviceMemory: this._seams.deviceMemory ?? null,
      tellsIdle: !!this._seams.devices?.idle,
      shapes: Object.keys(this._seams.devices?.shapes ?? {}),
      gpu: !!this._seams.webgl,
      webnn: mlInit(this._seams.webnn),
      gpuLock: gpuLockBuffer(),
      gpuInflight,
      born: performance.timeOrigin + performance.now(),
    };
    const started = threadFor(data, init.name || init.url);
    const thread = started.thread;
    /** Who holds the file locks this worker takes (`opfs.ts`), let go as
     *  its thread ends. */
    const owner = `worker:${this._uid}:${id}`;
    const running: Running = {
      init,
      thread,
      up: started.up,
      policies: new Map(),
      policyAsks: 0,
      url: init.url,
      ...(init.opaque !== undefined && { opaque: init.opaque }),
      sync: port1,
      gpu: false,
      gpuInflight,
      fetches: new Map(),
      shown: new Map(),
      pressure: new Map(),
      idle: new Map(),
      gl: new Map(),
      text: null,
      transports: null,
      sockets: null,
      ml: null,
      nested: null,
      lockClients: new Map(),
      channels: new Map(),
      codecs: null,
      usb: new Map(),
    };
    this._running.set(id, running);
    if (index) {
      const thread: SharedThread = {
        key,
        owner: this,
        id,
        options: init.sharedOptions ?? '',
        realms: new Map([[1, { workers: this, id }]]),
        next: 2,
        extended: init.extended === true,
        lingering: null,
      };
      index.set(key, thread);
      this._shares.set(id, thread);
      this._connections.set(id, { thread, r: 1 });
    }
    this._seams.started?.(id, init);
    thread.on('message', (m: FromWorker) => this._heard(id, running, m));
    thread.on('error', (error: Error) => {
      this._seams.error(id, String(error?.message ?? error), init.url, 0, 0);
    });
    thread.on('exit', () => {
      // its own workers go with it (HTML 10.2.4: a worker none of whose
      // owners is left is closed)
      for (const sub of running.nested?.ids.values() ?? []) {
        running.nested!.workers.end(sub);
      }
      releaseOwner(owner);
      for (const [client, origin] of running.lockClients) {
        releaseClient(origin, client);
      }
      for (const context of running.gl.values()) context.dispose();
      running.gl.clear();
      running.text?.destroy();
      running.text = null;
      this._seams.exited?.(id);
      this._unshare(id);
      this._running.delete(id);
      this._ending.delete(running);
      running.transports?.dispose();
      running.sockets?.dispose();
      running.ml?.dispose();
      for (const port of running.usb.values()) port.dispose();
      running.usb.clear();
      port1.close();
    });
    if (this._background) thread.unref();
    const word = new Int32Array(flag);
    /** What a synchronous request of the thread's is waiting on. */
    let waited: AbortController | null = null;
    const answer = (message: unknown): void => {
      port1.postMessage(message);
      Atomics.store(word, 0, 1);
      Atomics.notify(word, 0);
    };
    let nextGl = 1;
    port1.on('message', (m: SyncAsk) => {
      if ('gl' in m) {
        const done = this._gl(running, m.gl, () => nextGl++);
        // a batch posted and not waited for has no one to answer
        if (!m.quiet) answer({ id: m.id, ...done });
        return;
      }
      if ('text' in m) {
        const done = this._text(running, m.text);
        if (done instanceof Promise) {
          void done.then((value) => answer({ id: m.id, ...value }));
        } else answer({ id: m.id, ...done });
        return;
      }
      if ('locks' in m) {
        answer({ id: m.id, value: this._locks(id, running, m.locks) });
        return;
      }
      if ('cookie' in m) {
        const [op, url, arg] = m.cookie;
        let value: Primitive = null;
        try {
          value = this._seams.cookie?.(id, op, url, arg) ?? null;
        } catch {
          // a jar's throw is no answer the thread can be left without
        }
        answer({ id: m.id, value });
        return;
      }
      if ('databases' in m) {
        try {
          answer({
            id: m.id,
            value:
              databases &&
              answerDatabases(
                databases,
                init.storage ?? init.origin,
                m.databases,
              ),
          });
        } catch (error) {
          answer({
            id: m.id,
            failed: String((error as Error)?.message ?? error),
          });
        }
        return;
      }
      if ('blob' in m) {
        // a blob URL of the worker's own origin alone, whatever the thread
        // names (File API 8.3, "resolve a blob URL"): a data: URL worker's
        // is no other's, and has its own realm's store and none of its
        // page's. An opaque owner's is a worker's that was made of one of
        // its blobs, whose origin is that owner's (HTML 10.2.4), and what
        // the page answers with is the owner's own
        let value: { type: string; base64: string } | null = null;
        if (ownsBlob(init, m.blob)) {
          try {
            value = this._seams.blob?.(id, m.blob) ?? null;
          } catch {
            // a page that cannot answer has no such blob
          }
        }
        answer({ id: m.id, value });
        return;
      }
      if ('pressure' in m) {
        answer({
          id: m.id,
          value:
            this._seams.pressure?.supported(
              m.pressure as HtmlPressureSource,
            ) === true,
        });
        return;
      }
      if ('opfs' in m) {
        const [origin, op, a, b, c] = m.opfs;
        try {
          answer({ id: m.id, value: opfsOp(origin, owner, op, a, b, c) });
        } catch (error) {
          const e = error as Partial<FsError>;
          answer({
            id: m.id,
            error: [
              error instanceof FsError ? e.kind! : 'UnknownError',
              String(e.message ?? error),
            ],
          });
        }
        return;
      }
      if ('abort' in m) {
        waited?.abort();
        return;
      }
      if ('request' in m) {
        const controller = new AbortController();
        waited = controller;
        void this._seams
          .fetch(m.request, controller.signal, id)
          .then(async (response) => {
            const { chunks: _chunks, ...rest } = response;
            const bytes = await wholeBytes(response);
            return { ...rest, bytes };
          })
          .then(
            (response) => answer({ id: m.id, response }),
            (error: unknown) =>
              answer({
                id: m.id,
                failed: String((error as Error)?.message ?? error),
              }),
          );
        return;
      }
      // the worker's own script says what its requests' referrers are made
      // under (HTML 10.2.5.1, "run a worker", a policy container from its
      // response)
      const own = m.destination !== undefined;
      // and its `Referer` is its owner's, under its owner's policy, as the
      // owner was when it made the worker
      const referrer =
        own && init.referrer !== undefined
          ? {
              from: init.referrer,
              policy: referrerPolicyOf(init.referrerPolicy),
            }
          : undefined;
      void (
        this._seams.script?.(id, m.url, m.type, m.importing) ??
        this._load(
          m.url,
          id,
          m.destination,
          m.mode,
          own,
          m.credentials,
          referrer,
          m.module,
          m.written,
        )
      ).then((loaded) =>
        answer(
          typeof loaded === 'object' && loaded !== null
            ? loaded
            : { source: loaded },
        ),
      );
    });
    if (this._background) port1.unref?.();
    return id;
  }

  post(id: number, data: string): void {
    const shared = this._connections.get(id);
    if (shared) {
      // to the thread, wherever it runs, as this realm's
      const { thread, r } = shared;
      const message: ToWorker = {
        kind: 'message',
        data: JSON.stringify({ r, t: data }),
        memory: besideText(data),
      };
      thread.owner._running.get(thread.id)?.thread.postMessage(message);
      return;
    }
    const message: ToWorker = {
      kind: 'message',
      data,
      memory: besideText(data),
    };
    this._running.get(id)?.thread.postMessage(message);
  }

  /** The connection this set's realm has by `id` to a shared worker goes.
   *  The thread goes with the last realm connected to it (HTML 10.2.4, a
   *  worker none of whose owners is left is closed), wherever it runs:
   *  where the realm that made it goes first, the thread goes on for the
   *  others in the set it was made in. True where it goes on, and so is
   *  not to be ended here: one made with `extendedLifetime` does for
   *  `LINGER_MS` more, for a realm that connects to it by then, and keeps no
   *  process alive for it. */
  private _disconnect(id: number, closing: boolean): boolean {
    const connection = this._connections.get(id);
    if (!connection) return false;
    this._connections.delete(id);
    const { thread, r } = connection;
    thread.realms.delete(r);
    if (thread.realms.size > 0)
      return thread.owner === this && thread.id === id;
    if (thread.extended && !closing) {
      thread.owner.hold(thread.id, false);
      thread.lingering = setTimeout(() => {
        thread.lingering = null;
        thread.owner.end(thread.id, true);
      }, LINGER_MS);
      thread.lingering.unref?.();
      return true;
    }
    if (thread.owner !== this || thread.id !== id) {
      thread.owner.end(thread.id, true);
    }
    return false;
  }

  /** A shared worker's thread this set runs has gone, and no realm connects
   *  to it after it. */
  private _unshare(id: number): void {
    const thread = this._shares.get(id);
    if (!thread) return;
    this._shares.delete(id);
    if (thread.lingering) clearTimeout(thread.lingering);
    const index = this._seams.sharedWorkers?.();
    if (index?.get(thread.key) === thread) index.delete(thread.key);
    for (const realm of thread.realms.values()) {
      realm.workers._connections.delete(realm.id);
    }
    thread.realms.clear();
  }

  /** Whether something waits on a background thread, which keeps the process
   *  alive for as long as it does. */
  hold(id: number, waited: boolean): void {
    const running = this._running.get(id);
    if (waited) running?.thread.ref();
    else running?.thread.unref();
  }

  /** A service worker's registry to its realm. */
  service(id: number, text: string): void {
    const message: ToWorker = { kind: 'service', text };
    this._running.get(id)?.thread.postMessage(message);
  }

  rtc(id: number, message: ChannelRelay): void {
    this._running.get(id)?.thread.postMessage(message);
  }

  /**
   * A worker goes. Its thread is terminated once its modules are in (`up`)
   * and no sooner: in Node 24.14 to 24.18, 25.7 to 25.9 and 26.0 to 26.3 a
   * thread terminated in the middle of the native CommonJS lexer fails a
   * `ToLocalChecked`, which aborts the process (nodejs/node#63323), so a page
   * left as its worker started took every page in the process with it. It can
   * go back to terminating at once when `engines` leaves those behind.
   */
  end(id: number, closing = false): void {
    // a shared worker another realm is connected to goes on, but where it
    // closed itself
    if (this._disconnect(id, closing) && !closing) return;
    this._unshare(id);
    const running = this._running.get(id);
    if (!running) return;
    this._running.delete(id);
    for (const controller of running.fetches.values()) controller.abort();
    for (const { key, end } of running.channels.values()) {
      closeChannel(key, end);
    }
    running.channels.clear();
    running.transports?.dispose();
    running.sockets?.dispose();
    running.ml?.dispose();
    running.codecs?.dispose();
    for (const port of running.usb.values()) port.dispose();
    running.usb.clear();
    for (const shown of running.shown.values()) closeNotification(shown);
    for (const stop of running.pressure.values()) stop();
    running.pressure.clear();
    for (const stop of running.idle.values()) stop();
    running.idle.clear();
    if (running.gpu) {
      // a context of its own is let go of by the thread that made it, and
      // the thread ended once it has, or after a moment where it cannot
      running.thread.postMessage({ kind: 'releaseGpu' } satisfies ToWorker);
      setTimeout(() => void running.thread.terminate(), 2000).unref?.();
    } else if (running.up) void running.thread.terminate();
    else this._ending.add(running);
  }

  dispose(): void {
    this._disposed = true;
    // a shared worker's thread is its realm's connection too, and is ended
    // once: a second `end` would take it from the realms still connected
    for (const id of new Set([
      ...this._running.keys(),
      ...this._connections.keys(),
    ])) {
      this.end(id);
    }
  }

  /** A permission moved: each thread's copy follows. */
  permissionMoved(name: string, state: string): void {
    for (const running of this._running.values()) {
      running.thread.postMessage({ kind: 'permission', name, state });
    }
  }

  /** A worker's `BroadcastChannel` op, on the process's channels, which
   *  its page's and every other realm's of the process are on as well. */
  private _broadcast(
    id: number,
    running: Running,
    m: Extract<FromWorker, { kind: 'bc' }>,
  ): void {
    if (m.op === 'open') {
      // an opaque origin talks to itself alone, and what it is is decided
      // here, by the worker: a token its thread made is every thread's
      // first host's. One made of its owner's blob is of its owner's origin
      const key = m.origin
        ? `${m.origin} ${m.name}`
        : `${running.opaque ?? `worker:${this._uid}:${id}`} ${m.name}`;
      const end: ChannelEnd = {
        id: m.id,
        tell: (channel, message) => {
          if (this._running.get(id) !== running) return;
          running.thread.postMessage({
            kind: 'bc',
            id: channel,
            message,
            memory: besideText(message),
          } satisfies ToWorker);
        },
        // none of `frozen` here: what is posted while its page is kept waits
        // for the thread to go on, and lets go of no page (Chrome, Firefox
        // and Safari, WPT's broadcastchannel/dedicatedworker)
      };
      running.channels.set(m.id, { key, end });
      openChannel(key, end);
      return;
    }
    const channel = running.channels.get(m.id);
    if (!channel) return;
    if (m.op === 'post') {
      arrived(m.memory, true);
      postChannel(channel.key, channel.end, m.message, (fn) =>
        setTimeout(fn, 0),
      );
    } else {
      closeChannel(channel.key, channel.end);
      running.channels.delete(m.id);
    }
  }

  /** A worker's `Notification`: the page's seam, told back across. */
  private _notification(
    id: number,
    running: Running,
    m: Extract<FromWorker, { kind: 'notification' }>,
  ): void {
    const seam = this._seams.notifications;
    const told = (word: string): void => {
      if (this._running.get(id) !== running) return;
      running.thread.postMessage({
        kind: 'notification',
        id: m.id,
        told: word,
      });
    };
    if ('focus' in m) {
      seam?.focus?.();
    } else if ('close' in m) {
      closeNotification(running.shown.get(m.id));
      running.shown.delete(m.id);
    } else if (!seam) {
      told('error');
    } else {
      running.shown.set(m.id, null);
      void seam
        .show(m.show, {
          click: () => {
            if (running.shown.has(m.id)) told('click');
          },
          close: () => {
            if (running.shown.delete(m.id)) told('close');
          },
        })
        .then(
          (shown) => {
            if (!running.shown.has(m.id)) {
              closeNotification(shown);
              return;
            }
            running.shown.set(m.id, shown);
            told('show');
          },
          () => {
            if (running.shown.delete(m.id)) told('error');
          },
        );
    }
  }

  /**
   * The document is in the back-forward cache, and its workers stop with it
   * (HTML 10.2.4: a worker none of whose owners is fully active is
   * suspendable, and its script does not run), each at its own engine. A
   * thread reads the word, since one still starting hears no message until
   * its script has run, and the message is what has one that is waiting read
   * it. A task under way runs to its end: what it asks reaches a frozen
   * document (`_refused`). Their WebTransport sessions end now, told after
   * the thread has heard it stopped.
   */
  freeze(): void {
    this._suspend(1);
    for (const running of this._running.values()) {
      running.transports?.contextCleanup();
      running.nested?.workers.freeze();
    }
  }

  /** It is shown again, and they go on from where they stopped. */
  thaw(): void {
    this._suspend(0);
  }

  private _suspend(frozen: 0 | 1): void {
    Atomics.store(new Int32Array(this._frozen), 0, frozen);
    const message: ToWorker = { kind: 'suspended' };
    for (const running of this._running.values()) {
      running.thread.postMessage(message);
      running.nested?.workers._suspend(frozen);
    }
  }

  /** How many threads have stopped for the back-forward cache, which is
   *  what a test waits on: a stopped thread does nothing else to say so. */
  get stopped(): number {
    return Atomics.load(new Int32Array(this._stopped), 0);
  }

  /** Whether the document is in the back-forward cache. */
  private get _kept(): boolean {
    return Atomics.load(new Int32Array(this._frozen), 0) === 1;
  }

  /**
   * Whether a connection a worker asked for goes no further: one a task
   * under way as the document was frozen asked for, which `connected` did
   * not know of yet. A peer would see it held, so the document is let go and
   * nothing is opened, as a browser evicts a page that comes to use what
   * would have kept it out of the cache. A WebTransport session keeps no
   * document out, and fails instead (`TransportRelay.refuse`).
   */
  private _refused(m: SocketAsk): boolean {
    if (!this._kept || m.op !== 'connect') return false;
    this._seams.letGo();
    return true;
  }

  /** Whether a worker has a WebSocket open, which keeps the page out of the
   *  back-forward cache as one of its own would. A peer connection a worker
   *  cannot make, and a data channel it is handed stays the page's. */
  get connected(): boolean {
    for (const running of this._running.values()) {
      if (
        running.sockets?.open ||
        [...running.usb.values()].some((port) => port.open) ||
        running.nested?.workers.connected
      ) {
        return true;
      }
    }
    return false;
  }

  /** A script's source, through the page's network: null where there is
   *  none to be had. */
  private async _load(
    url: string,
    id: number,
    destination = 'script',
    mode: FetchMode = 'no-cors',
    own = false,
    credentials?: 'omit' | 'same-origin' | 'include',
    /** Where its `Referer` is made from, and under what policy: the owner's,
     *  for the worker's own script. Absent, the network's client's. */
    referrer?: { from: string | null; policy: ReferrerPolicy },
    module = false,
    written?: string,
  ): Promise<
    | string
    | null
    | {
        source: string | null;
        policy: string;
        csp?: [string, string][];
        /** Its embedder policy, its response's (HTML 7.1.4). */
        embedder?: EmbedderPolicy;
        /** Whether its Document Policy lets it make a `Profiler`. */
        profiles?: boolean;
        /** What that and its report-only kin report to, and the groups its
         *  response names. */
        reporting?: EmbedderReporting;
        endpoints?: [string, string][];
        permissions?: [string, string][];
        /** Where it came from, after its redirects. */
        url?: string;
        status?: number;
        headers?: [string, string][];
      }
  > {
    // a `data:` script is read here, whatever the mode: Fetch hands a data:
    // URL to its scheme fetch before it asks whose it is (4.1, "main fetch")
    if (/^data:/i.test(url)) {
      const read = readDataUrl(url);
      // and what a classic script imports is one only where its type says
      // so, whatever its scheme (HTML 8.1.5.1, "fetch a classic
      // worker-imported script"), where the worker's own script is held to
      // its type over HTTP(S) alone
      const typed = own || !read || isClassicScriptType(read.type);
      const source =
        read && typed ? new TextDecoder().decode(read.bytes) : null;
      return own ? { source, policy: '' } : source;
    }
    try {
      // the worker's own script is a `same-origin` request, a module's root
      // as much as a classic one (HTML 8.1.4.2, "fetch a classic worker
      // script" and "fetch a single module script"), and so are the requests
      // its redirects make: one that leaves the origin is a network error,
      // though it come back (Fetch 4.4, step 7, and 4.1)
      const home = originOf(url);
      const response = await this._seams.fetch(
        {
          url,
          method: 'GET',
          headers: [],
          body: null,
          mode,
          destination,
          ...(module && { module }),
          ...(written !== undefined && { written }),
          ...(own && {
            nextHop: (to: string) => (originOf(to) === home ? to : null),
          }),
          ...(credentials ? { credentials } : {}),
          // worked out for the first hop, and again at each redirect the
          // network follows (Fetch 4.1, step 9; 4.4)
          ...(referrer
            ? {
                referrer:
                  referrer.from === null
                    ? null
                    : determineReferrer(referrer.from, url, referrer.policy),
                referrerPolicy: referrer.policy,
              }
            : {}),
        },
        new AbortController().signal,
        id,
      );
      // and by where it landed, where the network could not ask
      if (own && response.url && originOf(response.url) !== home) {
        void response.chunks?.[Symbol.asyncIterator]().return?.();
        return null;
      }
      // a classic worker's script and what it imports, over HTTP(S), are
      // scripts only where their response says so (HTML 8.1.5.1, "fetch a
      // classic worker script" and "fetch a classic worker-imported
      // script"): `text/plain` is a network error, as a 404 is. A module's
      // type is judged where its graph is (`judgeScript`)
      const typed =
        module ||
        !/^https?:/i.test(response.url || url) ||
        isClassicScriptType(
          (response.headers.find(([k]) => /^content-type$/i.test(k))?.[1] ?? '')
            .split(';')[0]
            .trim(),
        );
      // and are UTF-8, whatever their response's charset says: "UTF-8
      // decode" (HTML 8.1.3.2, "create a classic script" from a worker's
      // fetch), which takes a UTF-8 BOM off and reads any other as text
      const source =
        typed && response.status >= 200 && response.status < 300
          ? new TextDecoder().decode(await wholeBytes(response))
          : null;
      return own
        ? {
            source,
            // where it came from, which is the worker's URL (HTML 10.2.4,
            // "run a worker": the response's URL)
            url: response.url || url,
            policy: referrerPolicyOfHeaders(response.headers),
            csp: response.headers.filter(([k]) =>
              /^(content-security-policy|connection-allowlist)(-report-only)?$/i.test(
                k,
              ),
            ),
            permissions: response.headers.filter(
              ([k]) => k.toLowerCase() === 'permissions-policy',
            ),
            // and its embedder policy, a worker's own (HTML 7.1.4)
            embedder: embedderPolicyOf(
              response.headers,
              trustworthy(response.url || url),
            ),
            profiles: documentPolicyProfiles(response.headers),
            // with what it reports, to its own observers and to the groups
            // its response names
            reporting: embedderReportingOf(
              response.headers,
              trustworthy(response.url || url),
            ),
            endpoints: [...reportEndpointsOf(response.headers)],
          }
        : // an import's, with where it came from, which says whose its
          // errors are (HTML 8.1.4.6, "muted errors"), and its status and
          // headers, which its resource timing entry is made of
          {
            source,
            policy: '',
            url: response.url || url,
            status: response.status,
            headers: response.headers,
          };
    } catch {
      return null;
    }
  }

  /**
   * A worker's own `Worker`: a thread of this process's like any, owned by
   * the worker, whose messages and errors go to the worker's thread and not
   * to the page, and its requests to the page's network as the worker's do.
   */
  private _nested(
    id: number,
    running: Running,
    m: Extract<FromWorker, { kind: 'nested' }>,
  ): void {
    const told = (message: ToWorker): void => {
      if (this._running.get(id) === running)
        running.thread.postMessage(message);
    };
    if (m.op === 'start') {
      if (!running.nested) {
        const byChild = new Map<number, number>();
        const childOf = (sub: number): number | undefined => byChild.get(sub);
        const workers = new PageWorkers(
          {
            ...this._seams,
            // gone with this worker, as its own workers are
            blobMade: (_sub, url, type, base64) =>
              this._seams.blobMade?.(id, url, type, base64),
            message: (sub, data) => {
              const child = childOf(sub);
              if (child) {
                told({
                  kind: 'nested',
                  op: 'message',
                  child,
                  data,
                  memory: besideText(data),
                });
              }
            },
            // the modules its worker's graph imports are its to hold to its
            // policies, and not the document's (HTML 8.1.5.1, the outside
            // settings); its worker's own script was asked of them as the
            // worker was made
            fetch: async (request, signal, sub) => {
              const graph =
                request.graph ||
                request.destination === 'worker' ||
                request.destination === 'sharedworker';
              if (!graph) return this._seams.fetch(request, signal, sub);
              let url: string | null = request.url;
              if (request.importer !== undefined) {
                const { destination = '', written } = request;
                url = await new Promise<string | null>((answered) => {
                  const ask = ++running.policyAsks;
                  running.policies.set(ask, answered);
                  told({
                    kind: 'nested',
                    op: 'policy',
                    ask,
                    request: { url: request.url, destination, written },
                  });
                });
              }
              if (url === null) throw new TypeError('Failed to fetch');
              return this._seams.fetch(
                { ...request, url, policed: true },
                signal,
                sub,
              );
            },
            error: (sub, message, filename, line, column, failed) => {
              const child = childOf(sub);
              if (child) {
                told({
                  kind: 'nested',
                  op: 'error',
                  child,
                  message,
                  filename,
                  line,
                  column,
                  ...(failed && { failed }),
                });
              }
            },
            // a worker's own workers are no worker the page lists
            started: undefined,
            exited: undefined,
          },
          this._limit,
          false,
          this._root ?? this,
        );
        running.nested = { workers, ids: new Map(), byChild };
      }
      const nested = running.nested;
      const sub = nested.workers.start(m.init);
      nested.ids.set(m.child, sub);
      nested.byChild.set(sub, m.child);
      return;
    }
    if (m.op === 'policy') {
      running.policies.get(m.ask)?.(m.url);
      running.policies.delete(m.ask);
      return;
    }
    const sub = running.nested?.ids.get(m.child);
    if (sub === undefined) return;
    if (m.op === 'post') {
      arrived(m.memory);
      running.nested!.workers.post(sub, m.data);
    } else {
      running.nested!.workers.end(sub);
      running.nested!.ids.delete(m.child);
    }
  }

  /**
   * A worker's `navigator.locks` op, on the origin's table this process
   * keeps (`page-channels.ts`). A worker of a document in the back-forward
   * cache is frozen with it, and what it holds is let go of with the
   * document as another asks for it (`evictFrozen`).
   */
  private _locks(
    worker: number,
    running: Running,
    [origin, client, op, id, name, exclusive, flags]: Extract<
      SyncAsk,
      { locks: unknown }
    >['locks'],
  ): Primitive {
    if (op === 'query') return queryLocks(origin);
    if (op === 'release') {
      releaseLock(origin, id, client);
      return null;
    }
    running.lockClients.set(client, origin);
    const tell = (message: ToWorker): void => {
      if (this._running.get(worker) === running)
        running.thread.postMessage(message);
    };
    return requestLock(
      origin,
      {
        id,
        name,
        exclusive,
        client,
        granted: (held) => tell({ kind: 'lock', id: held }),
        stolen: (held) => tell({ kind: 'lock', id: held, stolen: true }),
        frozen: () => this._kept,
        evict: () => this._seams.letGo(),
      },
      flags.includes('i'),
      flags.includes('s'),
    );
  }

  /** A worker's `caches`, in the page's store. */
  private _caches(
    id: number,
    running: Running,
    m: Extract<FromWorker, { kind: 'caches' }>,
  ): void {
    const told = (answer: HtmlCacheAnswer): void => {
      if (this._running.get(id) !== running) return;
      const message: ToWorker = { kind: 'caches', id: m.id, answer };
      running.thread.postMessage(message);
    };
    if (!this._seams.caches) {
      told({ error: 'SecurityError' });
      return;
    }
    this._seams
      .caches(m.origin, m.ask)
      .then(told, () => told({ error: 'UnknownError' }));
  }

  /** A body handed to the thread a chunk at a time, until it ends or the
   *  thread lets it go. */
  private async _relay(
    running: Running,
    id: number,
    chunks: AsyncIterable<Uint8Array>,
    live: () => boolean,
  ): Promise<void> {
    const iterator = chunks[Symbol.asyncIterator]();
    let error: string | null = null;
    try {
      for (;;) {
        const { done, value } = await iterator.next();
        if (done) break;
        if (!live()) {
          void iterator.return?.();
          return;
        }
        running.thread.postMessage({ kind: 'chunk', id, bytes: value });
      }
    } catch {
      error = 'network error';
    }
    if (!live()) return;
    running.fetches.delete(id);
    running.thread.postMessage({ kind: 'fetchEnd', id, error });
  }

  /** One of a worker's asks of the page's fonts: what they came to, or
   *  `none` where the page has no text engine, which leaves the worker's
   *  text as it was, drawn as nothing. A face is answered once it is
   *  registered, and the thread sleeps until then, so text drawn after
   *  its `fonts.ready` is set in it. */
  private _text(
    running: Running,
    ask: TextAsk,
  ): TextAnswer | Promise<TextAnswer> {
    try {
      running.text ??= this._seams.canvasText?.()?.forWorker() ?? null;
      const fonts = running.text;
      if (!fonts) return { none: true };
      switch (ask[0]) {
        case 'face':
          return fonts
            .face(ask[1], ask[2], ask[3], ask[4])
            .then((value) => ({ value }))
            .catch((error: unknown) => ({
              error: String((error as Error)?.message ?? error),
            }));
        case 'now':
          return { value: [fonts.generation, fonts.direction(null)] };
        case 'font':
          return { value: fonts.font(ask[1], null) };
        case 'measure':
          return { value: fonts.measure(ask[1], ask[2], ask[3]) };
        case 'shape':
          return { value: fonts.shape(ask[1], ask[2], ask[3]) };
        case 'raster':
          return {
            value: fonts.raster(ask[1], ask[2], ask[3], ask[4], ask[5], ask[6]),
          };
      }
    } catch (error) {
      return { error: String((error as Error)?.message ?? error) };
    }
  }

  /** One of a worker's WebGL ops, on the page's GPU: what it came to, for
   *  the thread asleep on it. A page with no GPU answers `open` with null,
   *  and the worker's context draws nothing, as the page's own would. */
  private _gl(
    running: Running,
    ask: GLAsk,
    next: () => number,
  ): { value?: unknown; frame?: Uint8ClampedArray; error?: string } {
    try {
      switch (ask[0]) {
        case 'open': {
          const context = this._seams.webgl?.open(ask[1]);
          if (!context) return { value: null };
          const ctx = next();
          running.gl.set(ctx, context);
          return { value: { ctx, extensions: [...context.extensions] } };
        }
        case 'run':
          return {
            value:
              running.gl.get(ask[1])?.run(ask[2] as [string, ...unknown[]][]) ??
              null,
          };
        case 'resize':
          running.gl.get(ask[1])?.resize(ask[2], ask[3]);
          return { value: null };
        case 'present': {
          const frame = new Uint8ClampedArray(ask[2]);
          running.gl.get(ask[1])?.present(frame);
          return { value: null, frame };
        }
        case 'sync':
          return { value: null };
        case 'snapshot':
          return { value: running.gl.get(ask[1])?.snapshot?.() ?? null };
        case 'discard':
          running.gl.get(ask[1])?.discard?.(ask[2]);
          return { value: null };
        case 'frame': {
          const data = running.gl.get(ask[1])?.frameData?.(ask[2]) ?? null;
          return data
            ? { value: null, frame: new Uint8ClampedArray(data) }
            : { value: null };
        }
        case 'dispose':
          running.gl.get(ask[1])?.dispose();
          running.gl.delete(ask[1]);
          return { value: null };
      }
    } catch (error) {
      return { error: String((error as Error)?.message ?? error) };
    }
  }

  private _heard(id: number, running: Running, m: FromWorker): void {
    switch (m.kind) {
      case 'gpu':
        running.gpu = true;
        return;
      case 'gpuGone':
        void running.thread.terminate();
        return;
      case 'gpuFrame':
        keepFrameAs(
          m.id,
          { width: m.width, height: m.height, data: m.data },
          () => {
            Atomics.sub(new Int32Array(running.gpuInflight), 0, 1);
          },
        );
        return;
      case 'up':
        running.up = true;
        if (this._ending.has(running)) void running.thread.terminate();
        return;
      case 'message': {
        arrived(m.memory);
        // a shared worker's, to the realm it is for
        const shared = this._shares.get(id);
        if (shared && m.data.startsWith('{"r":')) {
          let wrapper: { r?: unknown; t?: unknown };
          try {
            wrapper = JSON.parse(m.data);
          } catch {
            return;
          }
          const to = shared.realms.get(Number(wrapper.r));
          to?.workers._seams.message(to.id, String(wrapper.t));
          return;
        }
        this._seams.message(id, m.data);
        return;
      }
      case 'error': {
        // and a shared worker's to every realm it is connected to
        const realms = this._shares.get(id)?.realms.values() ?? [
          { workers: this as PageWorkers, id },
        ];
        for (const to of [...realms]) {
          to.workers._seams.error(
            to.id,
            m.message,
            m.filename,
            m.line,
            m.column,
            m.failed,
          );
        }
        return;
      }
      case 'log':
        this._seams.log(m.level, `[worker ${running.url}] ${m.text}`);
        return;
      case 'close':
        this.end(id, true);
        return;
      case 'nested':
        this._nested(id, running, m);
        return;
      case 'service':
        this._seams.service?.(id, m.text, m.bytes);
        return;
      case 'caches':
        this._caches(id, running, m);
        return;
      case 'notification':
        this._notification(id, running, m);
        return;
      case 'blob':
        if (!ownsBlob(running.init, m.url)) return;
        if (m.base64 === undefined) this._seams.blobRevoked?.(m.url);
        else this._seams.blobMade?.(id, m.url, m.type ?? '', m.base64);
        return;
      case 'pressure': {
        running.pressure.get(m.id)?.();
        running.pressure.delete(m.id);
        if ('stop' in m) return;
        const stop = this._seams.pressure?.watch(
          m.source as HtmlPressureSource,
          (state, time) => {
            if (this._running.get(id) !== running) return;
            running.thread.postMessage({
              kind: 'pressure',
              id: m.id,
              state,
              time,
            } satisfies ToWorker);
          },
        );
        if (stop) running.pressure.set(m.id, stop);
        return;
      }
      case 'idle': {
        running.idle.get(m.id)?.();
        running.idle.delete(m.id);
        if (m.threshold === null) return;
        const stop = this._seams.devices?.idle?.watch(m.threshold, (state) => {
          if (this._running.get(id) !== running) return;
          running.thread.postMessage({
            kind: 'idle',
            id: m.id,
            state,
          } satisfies ToWorker);
        });
        if (stop) running.idle.set(m.id, stop);
        return;
      }
      case 'shapes': {
        const on = this._seams.devices?.shapes?.[m.of] as
          | Record<
              string,
              ((...given: unknown[]) => Promise<unknown>) | undefined
            >
          | undefined;
        const answer = (said: { found?: unknown; failed?: string }) => {
          if (this._running.get(id) !== running) return;
          running.thread.postMessage({
            kind: 'shapes',
            id: m.id,
            ...said,
          } satisfies ToWorker);
        };
        // a detector with no `ready` is
        Promise.resolve()
          .then(() => (on?.[m.ask] ? on[m.ask]!.call(on, ...m.given) : !!on))
          .then(
            (found) => answer({ found }),
            (error) => answer({ failed: String(error) }),
          );
        return;
      }
      case 'badge':
        this._seams.devices?.badge?.(m.badge, originOf(running.url));
        return;
      case 'bc':
        this._broadcast(id, running, m);
        return;
      case 'codec': {
        running.codecs ??= new PageCodecs((codec, said, what) => {
          if (this._running.get(id) !== running) return;
          running.thread.postMessage({
            kind: 'codec',
            id: codec,
            said,
            what,
          } satisfies ToWorker);
        });
        running.codecs.op(...m.op);
        return;
      }
      case 'abort':
        running.fetches.get(m.id)?.abort();
        running.fetches.delete(m.id);
        return;
      case 'rtc':
        // a data channel's the page handed it, which is the page's
        this._seams.rtc?.(id, m);
        return;
      case 'wt':
        // a WebTransport session's, over the page's own seam
        running.transports ??= new TransportRelay(
          () => this._seams.webTransport,
          (tell) => {
            if (this._running.get(id) === running) {
              running.thread.postMessage(tell);
            }
          },
        );
        if (m.op === 'connect' && this._kept) running.transports.refuse(m.s);
        else running.transports.heard(m);
        return;
      case 'usb': {
        // its USB devices are the page process's, as its page's are
        let port = running.usb.get(m.p);
        if (m.what === null) {
          port?.dispose();
          running.usb.delete(m.p);
          return;
        }
        if (!port) {
          port = this._seams.usb?.((message) => {
            if (this._running.get(id) === running) {
              running.thread.postMessage({
                kind: 'usb',
                p: m.p,
                message,
              } satisfies ToWorker);
            }
          });
          if (!port) return;
          running.usb.set(m.p, port);
        }
        port.op(m.what, m.id, m.given);
        return;
      }
      case 'ws':
        // a WebSocket's, over the page's own seam
        if (this._refused(m)) return;
        running.sockets ??= new SocketRelay(
          () => this._seams.webSocket,
          (tell) => {
            if (this._running.get(id) === running) {
              running.thread.postMessage(tell);
            }
          },
        );
        running.sockets.heard(m);
        return;
      case 'ml':
        // a graph of its WebNN's, on the page's own engine
        running.ml ??= new MLRelay(
          () => this._seams.webnn,
          (tell) => {
            if (this._running.get(id) === running) {
              running.thread.postMessage(tell);
            }
          },
        );
        running.ml.heard(m);
        return;
      case 'fetch': {
        const controller = new AbortController();
        running.fetches.set(m.id, controller);
        const live = (): boolean =>
          running.fetches.has(m.id) && this._running.get(id) === running;
        const answer = (message: ToWorker): void => {
          if (!live()) return;
          running.fetches.delete(m.id);
          running.thread.postMessage(message);
        };
        // what the thread asked of each hop, made a function here, where
        // the request is sent
        const request: FetchRequest = m.request.blockInsecureHops
          ? {
              ...m.request,
              nextHop: (to: string) =>
                /^(http|ws):/i.test(to) && !trustworthy(to) ? null : to,
            }
          : m.request;
        this._seams.fetch(request, controller.signal, id).then(
          (response) => {
            const { chunks, ...rest } = response;
            if (!chunks) {
              answer({ kind: 'fetched', id: m.id, response: rest });
              return;
            }
            // a body that arrives a chunk at a time crosses so, as the
            // page's own does
            if (!live()) {
              void chunks[Symbol.asyncIterator]().return?.();
              return;
            }
            running.thread.postMessage({
              kind: 'fetched',
              id: m.id,
              response: { ...rest, streaming: true },
            });
            void this._relay(running, m.id, chunks, live);
          },
          (error: unknown) =>
            answer({
              kind: 'fetched',
              id: m.id,
              error: String((error as Error)?.message ?? error),
            }),
        );
        return;
      }
    }
  }
}
