// A page's script engine: one `node:vm` context a document, hardened as
// docs/prd-html-scripts.md says, with the DOM facade (`dom.ts`) installed
// in it and every way in from the host a `vm.Script` run with a timeout.
//
// What keeps the page in its context, each closing one of the PRD's leaks:
//
//   1. The global is the context's own object (`DONT_CONTEXTIFY`, or a
//      null-prototype object where the runtime has none), so
//      `this.constructor.constructor` is the context's `Function`.
//   2. No host object is ever handed in. The bridge is a host function, and
//      it is in the facade's closure and nowhere a page can reach; what goes
//      in is strings, through `__in`, a data property the facade defines
//      and a page cannot turn into a setter; what comes back is primitives.
//   3. What the runtime reads as `Error.prepareStackTrace` is a function of
//      the engine's from before any page code runs, behind an accessor no
//      page can redefine, and the global's `Error`, which Node asks for it,
//      is locked, so no call site of the runtime's reaches a page. Where the
//      page set no formatter it writes the page's own frames and stops at
//      the host's (`stacks.ts`): every task is entered from the host, and a
//      stack named the host's files. Where it set one, its formatter is
//      handed call sites of its own realm for those frames.
//   4. Every function of the host's that calls into the context is strict
//      ESM, and it calls only through a `vm.Script`, never a page function
//      directly, so no `caller` leads out.
//   5. Every script compiled into the context has a host callback for
//      `import()`, and what it rejects with is the context's own
//      `TypeError`. Where a page's `import()` finds none — and where the
//      runtime ignores one, Node without `--experimental-vm-modules` — it
//      rejects with an error of the host's, whose `constructor.constructor`
//      is the host's `Function`: `import('x').catch((e) =>
//      e.constructor.constructor('return process')())` was the host's
//      `process`, on Node and on Bun. So scripts run only where the runtime
//      honours the callback (`SCRIPTS_CONTAINED`).
//
// A runaway page is stopped by the timeout, microtasks included
// (`microtaskMode: 'afterEvaluate'`), and the page is usable after it. The
// timeout is the page's own time: what the host does for an op — a style, a
// layout — is not the page's, and the runtime's watchdog, which counts it,
// is only the ceiling behind it (`_bridge`). The microtask mode has one
// other side: a promise the host settles runs its callbacks at the
// context's next evaluation, which is why every answer comes in through an
// entry. Nothing bounds the heap; the process — the tab — is the bound.
//
// **Not a boundary against a hostile page.** Node says so of `vm`, and the
// PRD's threat model says what is: the process, which is a weak one today.
// This is why scripts are off unless a switch turns them on.
import { installDom } from './dom.js';
import { isBun, builtinModule, runtimeProcess } from './platform.js';
import type {
  SetTimeout,
  UrlClass,
  UtilModule,
  VmContext,
  VmCreateContextOptions,
  VmModule,
  VmScript,
} from './platform.js';
import { installDataChannels } from './datachannel.js';
import { installMediaStreams } from './mediastream.js';
import { installWebAudio } from './webaudio.js';
import { installMse } from './mse.js';
import { installEme } from './eme.js';
import { installRaster } from './raster.js';
import { installBase64 } from './base64.js';
import { installMath } from './math.js';
import { installStreams } from './streams.js';
import { installWebRTC } from './webrtc.js';
import { installRtcTransports } from './rtc-transports.js';
import { installWebCrypto } from './webcrypto.js';
import { installDataTransfer } from './datatransfer.js';
import { installUIEvents } from './ui-events.js';
import { installPointers } from './pointers.js';
import { installEditing } from './editing.js';
import { installWebCodecs } from './webcodecs.js';
import { installWebCodecsCodecs } from './webcodecs-codecs.js';
import { installEncodedTransform } from './encoded-transform.js';
import { installTrackStreams } from './track-streams.js';
import { installSmil } from './smil.js';
import { installPathData } from './path-data.js';
import { installTextTracks } from './text-tracks.js';
import { installStorageManager } from './storage-manager.js';
import { installResourceTiming } from './resource-timing.js';
import { installWebGPU } from './webgpu.js';
import { installIdbKeys } from './idb-codec.js';
import { installMediaCapabilities } from './media-capabilities.js';
import { installBackgroundApis } from './background.js';
import { installObservable } from './observable.js';
import { installBoxQuads } from './box-quads.js';
import { installNavigatorApis } from './navigator-apis.js';
import { installMachineApis } from './machine-apis.js';
import { installShapedText } from './shaped-text.js';
import { installPeripheralApis } from './peripheral-apis.js';
import { installBluetoothApis } from './bluetooth-apis.js';
import { installDeviceIdl } from './device-idl.js';
import { installUsbApis } from './usb-apis.js';
import { installSensors } from './sensors.js';
import { installPressure } from './pressure.js';
import { installCredentials } from './credentials.js';
import { installPayment } from './payment.js';
import { installPrivateTokens } from './private-tokens.js';
import { installSpeech } from './speech.js';
import { installWebNN } from './webnn.js';
import { RealmProfiler } from './profiler.js';
import { webnnOperations } from './webnn-ops.js';
import { installMediaRecorder } from './mediarecorder.js';
import { installCsp } from './csp-page.js';
import { installPaintImages } from './paint-images.js';
import { installWorklets } from './worklets.js';
import { installTrustedTypes } from './trusted-types.js';
import { installSoftNavigation } from './soft-navigation.js';
import { installSanitizer } from './sanitizer.js';
import { installClipboard } from './clipboard.js';
import { installNotifications } from './notifications.js';
import { installWindows } from './windows.js';
import { installServiceWorkers } from './serviceworkers.js';
import { installCaches } from './caches.js';
import { installWebTransport } from './webtransport.js';
import { installWebSocket } from './websocket.js';
import { installWebGL } from './webgl.js';
import { installGeometry } from './geometry.js';
import { installSvgDom } from './svg-dom.js';
import { FACADE, lockStacks } from './stacks.js';
import { RealmMemory, collect, leave } from './shared-memory.js';
import type { Bridge, Primitive } from './dom.js';
import { blobModuleAllowed, isValueModule } from './script-origin.js';
import type { ModuleType, ValueModule } from './script-origin.js';

declare const setTimeout: SetTimeout;
declare const URL: UrlClass;
declare const performance: { now(): number };

/**
 * The clock a page's tasks are timed on (`_bridge`, `_spent`): what the
 * page's own code has spent, and how long the task has run. One object,
 * exported for a test to hold, as `timerClock` is in `./host.ts`: on a busy
 * runner a collection or a thread taken away lands in whatever the page was
 * running, and is the page's time by this clock, so a test that gives its
 * page a short time had a task of a millisecond's work stopped for it. The
 * runtime's watchdog, the ceiling, is the wall clock's whatever this says.
 */
export const taskClock = {
  now(): number {
    return performance.now();
  },
};

// The runtime's `vm` and `util`, loaded as this module is: it is reached
// only once a document's scripts are turned on (`./load.ts`).
const vm = builtinModule<VmModule>('vm');
const { types } = builtinModule<UtilModule>('util');

/** The runtime's promise hooks, where it has them: Node's `v8` does, and
 *  Bun's has none. What tells a promise the page handled in its own
 *  `unhandledrejection` (`ScriptEngine.rejected`). */
interface PromiseHooksLike {
  onInit(init: (promise: object, parent?: object) => void): () => void;
}
const promiseHooks = isBun()
  ? null
  : (builtinModule<{ promiseHooks?: PromiseHooksLike }>('v8').promiseHooks ??
    null);

/**
 * WebAssembly's JavaScript Promise Integration (`WebAssembly.Suspending`
 * and `WebAssembly.promising`), which Chrome and Firefox ship and Interop
 * 2026 tests. Node 24's V8 has it behind a flag, so the flag is set as
 * this module loads, before any page's context is made: a flag of the
 * process's, which adds the two to every context made after it and changes
 * nothing else. Only where the runtime has the flag and not the API; Bun's
 * JavaScriptCore has neither.
 */
function enableJspi(): void {
  const wasm = (globalThis as { WebAssembly?: { Suspending?: unknown } })
    .WebAssembly;
  if (!wasm || typeof wasm.Suspending === 'function' || isBun()) return;
  try {
    const v8 = builtinModule<{ setFlagsFromString(flags: string): void }>('v8');
    v8.setFlagsFromString('--experimental-wasm-jspi');
    // Node 20's and 22's V8 have an earlier proposal behind the flag —
    // `WebAssembly.Function` and a `Suspender` — which no browser ships and
    // a page should not find: taken back off where the standard API did
    // not come with it
    const found = new vm.Script('typeof WebAssembly.Suspending').runInContext(
      vm.createContext(Object.create(null) as never),
    );
    if (found !== 'function') {
      v8.setFlagsFromString('--no-experimental-wasm-jspi');
    }
  } catch {
    // a runtime with no such flag runs pages without it
  }
}
enableJspi();

/**
 * V8 keeps what an indirect `eval` and the `Function` constructors compile by
 * its text and nothing else, whichever context asks, and what the text's own
 * `import()` asks goes with it: the second document to compile a text was
 * handed the first's, whose modules run in the first document's realm, under
 * its URL and its policies, whatever the origins of the two; and where that
 * document was gone the import never settled. Two scripts of one document
 * shared one the same way, and so a base URL and a nonce. No callback can say
 * which context asked, and a page's `eval` cannot be wrapped and stay a direct
 * one, so the cache is turned off.
 *
 * **It is a flag of the whole process's**, the application's own code
 * included, and set only here, as the engine loads for the first document that
 * runs scripts: importing the package, or `<Html>`, sets nothing. What it costs
 * is a compile where one text is evaluated again, some 3µs for a short one. A
 * worker's thread is an isolate of its own, which shares no cache with its
 * page. Bun's JavaScriptCore keeps none, and is left alone.
 */
function keepCompiledApart(): void {
  if (isBun()) return;
  try {
    const v8 = builtinModule<{ setFlagsFromString(flags: string): void }>('v8');
    v8.setFlagsFromString('--no-compilation-cache');
    // and a regular expression that goes back over its text for ever, a
    // page's or a field's `pattern`, is finished by V8's other engine, as
    // Chrome has it finished, where that engine can run it
    v8.setFlagsFromString(
      '--enable-experimental-regexp-engine-on-excessive-backtracks',
    );
  } catch {
    // a runtime with no such flag has no such cache to turn off
  }
}
keepCompiledApart();

/**
 * The scheduling state a page's task runs with, carried to what descends
 * from it through the page's promises (Prioritized Task Scheduling, the
 * patches to HostMakeJobCallback and HostCallJobCallback): the state the
 * runtime keeps with a promise reaction as it is made and puts back as the
 * reaction runs, which a page's `await` reaches and no script can. One
 * store for the process, holding which engine the state is of and a number
 * the page's realm knows it by (`scheduling` and `enterScheduling` in
 * `_bridge`), so a frame's realm inherits none of the page's. Where the
 * runtime has none, the page's realm keeps the state for its task alone.
 *
 * **What it holds is a string, never an object.** Where `AsyncLocalStorage`
 * is built on `async_hooks` — Node 20 and 22 — the store is written onto
 * every promise made under it as a symbol-keyed own property, the page's
 * promises included, where `Object.getOwnPropertySymbols` reads it. An
 * object there was the host's, and its `constructor.constructor` the host's
 * `Function`; the engine itself was one. From Node 24 it rides V8's
 * continuation data, which no script reads, and Bun's is its own.
 */
interface AsyncStore<T> {
  getStore(): T | undefined;
  enterWith(store: T | undefined): void;
}
const { AsyncLocalStorage } = builtinModule<{
  AsyncLocalStorage?: new <T>() => AsyncStore<T>;
}>('async_hooks');
const schedulingStore = AsyncLocalStorage
  ? new AsyncLocalStorage<string>()
  : null;

export interface EngineOptions {
  /** How long the page's own code may run in one task — an entry, and
   *  what it runs — in milliseconds: the host's time in the ops it asks is
   *  not counted. The task is stopped outright at `ceiling`, ops and all
   *  (`_bridge`). */
  timeout: number;
  /** How long a task may take at all, the host's time in its ops included:
   *  the runtime's watchdog. Default `CEILING` times `timeout`. */
  ceiling?: number;
  /** A task ran past it and was stopped. */
  onTimeout(): void;
  /** The agent cluster the realm shares memory in, where its cluster's
   *  cross-origin isolation mode is "concrete" (HTML 7.1.2.1), and null
   *  where it is not, or where there is none of this: what the realm's
   *  `memory` ops are held to (`shared-memory.ts`). */
  sharedMemory?(): string | null;
  /** Where the engine says what went wrong. */
  log(level: string, text: string): void;
  /** The outermost entry is done: the moment to hand the tree's changes
   *  to `<Html>`, once a task. */
  settled(): void;
  /** A `<script type=module>`'s graph is evaluating, as it starts (`true`)
   *  and once its synchronous part is over (`false`): HTML's
   *  ignore-destructive-writes counter, which the host keeps. */
  evaluating?(on: boolean): void;
  /** Which global the context has: its own object (`DONT_CONTEXTIFY`),
   *  one over an object with no prototype, or the first where the runtime
   *  keeps a script's `var`s in it (`createPageContext`) — the default.
   *  Named, so a test holds both to the same escapes on any runtime. */
  global?: 'auto' | 'own' | 'object';
  /** A module's source, by its URL and what it is imported as, through the
   *  browser's network, or null where there is none or it is not what it was
   *  imported as (`judgeScript`). Without it a module imports nothing.
   *  `dynamic` is whether the module is of a graph an `import()` started,
   *  which is fetched as a `script` by the realm's own settings (HTML's
   *  HostLoadImportedModule with no load state), rather than of the graph
   *  of the realm's own module script, which a worker's is fetched under
   *  the document that started it, as the worker's script is. */
  load?(
    url: string,
    type: ModuleType,
    dynamic: boolean,
    /** Who imports it: the module, or the script, whose import it is. */
    from?: ModuleReferrer,
  ): Promise<string | LoadedModule | null>;
  /** What a classic script's `import()` resolves against: the document's
   *  address, which `history.pushState` moves. */
  base?(): string;
  /** Whether `import()` imports anything: false in a service worker, where
   *  each is a `TypeError`. Default: true. */
  dynamicImport?: boolean;
  /** Whether a module may be a CSS one: false in a worker, which has no
   *  document to adopt one, where `type: 'css'` is no module type and asks
   *  for nothing (HTML's "fetch a single module script"). Default: true. */
  cssModules?: boolean;
  /** The outermost entry begins, and ends: a page's task, which the
   *  animations' clock stands still for. */
  entered?(): void;
  left?(from: number, took: number): void;
  /** Whether a script's run is to be told of (`ran`): only for a page that
   *  observes long animation frames. */
  notesRuns?(): boolean;
  /** A script or a module of the page's ran as a task's own: its URL, when
   *  it was begun and when it was compiled, told before the task ends. */
  ran?(module: boolean, url: string, from: number, compiled: number): void;
  /** The runtime told of a promise of the page's that nothing caught, the
   *  `count`th: the page hears of it in a task from here. */
  rejected?(count: number): void;
  /** While frozen, more is waiting than a document kept to be shown again
   *  should hold (`HELD_MAX`): told once, for the host to let it go. */
  overflow?(): void;
  /** Whether the context is a worker's, whose global loses a window's
   *  members (`__becomeWorker`): a window's `[LegacyUnforgeable]` ones are
   *  made so only where it is not. */
  worker?: boolean;
}

/** `vm.SourceTextModule`, where the runtime has it: Bun always, Node behind
 *  `--experimental-vm-modules`, which the browser starts a page's pane with
 *  (`PANE_FLAGS`). Typed here, since `@types/node` leaves it out of `vm`'s
 *  declarations for the flag. */
/**
 * Who imports a module (HTML's HostLoadImportedModule): the URL of the module
 * or script whose import it is, which is its request's referrer, and the
 * fetch options that one was fetched under, which the host made — its
 * root's CORS setting, referrer policy and nonce — and the engine keeps by
 * module without reading (`_optionsOf`). Null options where no module or
 * script of the engine's says: a classic script's `import()`, whose options
 * are the host's to know.
 */
export interface ModuleReferrer {
  url: string;
  options: unknown;
}

/** A module's source as the host fetched it, with the fetch options what it
 *  imports is fetched under: its importer's, where its response sets no
 *  `Referrer-Policy` of its own (HTML's "create a JavaScript module
 *  script"). */
export interface LoadedModule {
  text: string;
  options: unknown;
  /** Where its response came from, after any redirect: a CSS module's
   *  `url()`s resolve against it. Absent, the URL it was asked for. */
  url?: string;
}

interface PageModule {
  readonly identifier: string;
  readonly status: string;
  /** What it failed with, once its `status` is `errored`. */
  readonly error?: unknown;
  /** Whether it, or a module it imports, has a top-level `await`: Node 24.9
   *  and later say so. */
  hasAsyncGraph?(): boolean;
  /** What `import()` hands a page: its exports. */
  readonly namespace: object;
  link(
    linker: (
      specifier: string,
      referencing: PageModule,
      extra?: LinkExtra,
    ) => Promise<PageModule>,
  ): Promise<void>;
  evaluate(options?: { timeout?: number }): Promise<void>;
}
type ModuleClass = new (
  source: string,
  options: {
    context: VmContext;
    identifier: string;
    lineOffset?: number;
    columnOffset?: number;
    initializeImportMeta(
      meta: Record<string, unknown>,
      module: PageModule,
    ): void;
    importModuleDynamically(
      specifier: string,
      referrer: { identifier?: string } | undefined,
      attributes?: ImportAttributes,
    ): Promise<object>;
  },
) => PageModule;
const SourceTextModule = vm.SourceTextModule as ModuleClass | undefined;

/** What became of a page's module script (`ScriptEngine.module`). */
type ModuleResult = 'ran' | 'failed' | 'unfetched' | 'unparsed';

/** Where an inline script's text starts in its document, a line and a
 *  column from 1 each. */
interface SourceAt {
  line: number;
  column: number;
}

/** `vm.SyntheticModule`, behind the same flag: a module whose exports the
 *  host sets, which a JSON or a text module is, its one export its value. */
type SyntheticModuleClass = new (
  exports: string[],
  evaluate: (this: { setExport(name: string, value: unknown): void }) => void,
  options: { context: VmContext; identifier: string },
) => PageModule;
const SyntheticModule = vm.SyntheticModule as SyntheticModuleClass | undefined;

/** An import's attributes as the runtime hands them over: the `with` clause,
 *  its values strings, in an object of the host's or with no prototype —
 *  never the page's, whose `Object.prototype` a page may add to. */
type ImportAttributes = Record<string, unknown>;

/** What the runtime hands the linker beside a static import's specifier:
 *  its attributes, as `attributes` and as `assert` on Node 20.20, 22 and
 *  later and Bun 1.4, and as `assert` alone on a Node 20 that had only
 *  import assertions. */
interface LinkExtra {
  attributes?: ImportAttributes;
  assert?: ImportAttributes;
}

/**
 * Whether an `import()` in a context hands the page a promise of its own
 * realm, asked once of a throwaway context of each kind the engine makes:
 * Node 21 to 23 make it in the host's, whatever the callback answers, and
 * its `constructor.constructor` is the host's `Function` —
 * `import('x').constructor.constructor('return process')()` was the host's
 * `process` there. Node 20, 24 and later, and Bun make it the page's.
 */
function importStaysInPage(): boolean {
  const constant = vm.constants?.DONT_CONTEXTIFY;
  const globals: object[] = [Object.create(null)];
  if (constant !== undefined) globals.push(constant as unknown as object);
  try {
    return globals.every((global) => {
      const context = vm.createContext(global as never);
      const made = new vm.Script('import("probe:")', {
        // answered never, so that nothing is left to reject
        importModuleDynamically: (() => new Promise(() => {})) as never,
      }).runInContext(context) as object;
      return (
        Object.getPrototypeOf(made) ===
        new vm.Script('Promise.prototype').runInContext(context)
      );
    });
  } catch {
    return false;
  }
}

/**
 * Whether this runtime can keep a page's `import()` in its context: Bun,
 * and Node with `--experimental-vm-modules` — what `vm.SourceTextModule`
 * being there says on both, since the flag that makes the class is the one
 * that makes Node call a script's `importModuleDynamically` at all — where
 * the promise an `import()` hands the page is the page's own
 * (`importStaysInPage`). Where it is false, no engine is made, and a page
 * is a browser's with scripts off. The browser starts every pane with the
 * flag (`PANE_FLAGS`), and its own process from `npm run
 * examples:browser`.
 */
export const SCRIPTS_CONTAINED = !!SourceTextModule && importStaysInPage();

/**
 * Whether a proxy may stand in a context's global prototype chain, which is
 * where the facade puts the window's named properties (HTML 7.2.2.3, in
 * `installDom`). JavaScriptCore refuses one there, and Bun 1.4 says so only
 * as the next script runs — "Proxy is not allowed in the global prototype
 * chain" — so a window that had one ran no script of the page's at all.
 * Asked once, of a throwaway context of each kind the engine makes; where
 * it is false the window has no named properties.
 */
let namedAccess: boolean | null = null;
export function namedAccessWorks(): boolean {
  if (namedAccess !== null) return namedAccess;
  const constant = vm.constants?.DONT_CONTEXTIFY;
  const globals: object[] = [Object.create(null)];
  if (constant !== undefined) globals.push(constant as unknown as object);
  try {
    namedAccess = globals.every((global) => {
      const context = vm.createContext(global as never);
      new vm.Script(
        'Object.setPrototypeOf(globalThis, new Proxy(' +
          'Object.create(Object.getPrototypeOf(globalThis)), {' +
          " has: (t, k) => k === '__named' || Reflect.has(t, k)," +
          " get: (t, k, r) => (k === '__named' ? 1 : Reflect.get(t, k, r)) }))",
      ).runInContext(context);
      return (
        new vm.Script(
          "var __declared = 1; typeof __named === 'number' && __declared === 1",
        ).runInContext(context) === true
      );
    });
  } catch {
    namedAccess = false;
  }
  return namedAccess;
}

/** The facade's source, made once, with the one name a transpiler may call
 *  that the facade does not define: tsx keeps a function's name with a
 *  `__name` helper at the module's top, which the context has to have. */
const INSTALL = `(function () {
  'use strict';
  const __name = (target, value) => {
    try { Object.defineProperty(target, 'name', { value, configurable: true }); } catch {}
    return target;
  };
  const stackNatives = (${lockStacks.toString()})(${JSON.stringify(FACADE)});
  (${installMath.toString()})();
  (${installBase64.toString()})();
  const install = (${installDom.toString()});
  const webgl = (${installWebGL.toString()});
  const raster = (${installRaster.toString()});
  const streams = (${installStreams.toString()});
  const transport = (${installWebTransport.toString()});
  const socket = (${installWebSocket.toString()});
  const media = (${installMediaStreams.toString()});
  const channels = (${installDataChannels.toString()});
  const webrtc = (${installWebRTC.toString()});
  const rtcTransports = (${installRtcTransports.toString()});
  const webaudio = (${installWebAudio.toString()});
  const mse = (${installMse.toString()});
  const eme = (${installEme.toString()});
  const geometry = (${installGeometry.toString()});
  const svgDom = (${installSvgDom.toString()});
  const webcrypto = (${installWebCrypto.toString()});
  const transfers = (${installDataTransfer.toString()});
  const clipboards = (${installClipboard.toString()});
  const notifying = (${installNotifications.toString()});
  const windowing = (${installWindows.toString()});
  const serviceWorkers = (${installServiceWorkers.toString()});
  const cacheStorage = (${installCaches.toString()});
  const uiEvents = (${installUIEvents.toString()});
  const pointers = (${installPointers.toString()});
  const editing = (${installEditing.toString()});
  const encoded = (${installEncodedTransform.toString()});
  const trackStreams = (${installTrackStreams.toString()});
  const textTracks = (${installTextTracks.toString()});
  const csp = (${installCsp.toString()});
  const smil = (${installSmil.toString()});
  const storageManager = (${installStorageManager.toString()});
  const pathData = (${installPathData.toString()});
  const worklets = (${installWorklets.toString()});
  const paintImages = (${installPaintImages.toString()});
  const trustedTypes = (${installTrustedTypes.toString()});
  const softNavigation = (${installSoftNavigation.toString()});
  const sanitizer = (${installSanitizer.toString()});
  const resourceTiming = (${installResourceTiming.toString()});
  const webgpu = (${installWebGPU.toString()});
  const idbKeys = (${installIdbKeys.toString()});
  const webcodecs = (${installWebCodecs.toString()});
  const webcodecsCodecs = (${installWebCodecsCodecs.toString()});
  const mediaCapabilities = (${installMediaCapabilities.toString()});
  const navigatorApis = (${installNavigatorApis.toString()});
  const peripheralApis = (${installPeripheralApis.toString()});
  const machineApis = (${installMachineApis.toString()});
  const shapedText = (${installShapedText.toString()});
  const deviceIdl = (${installDeviceIdl.toString()});
  const usbApis = (${installUsbApis.toString()});
  const bluetoothApis = (${installBluetoothApis.toString()});
  const sensors = (${installSensors.toString()});
  const pressure = (${installPressure.toString()});
  const mediaRecorder = (${installMediaRecorder.toString()});
  const credentials = (${installCredentials.toString()});
  const payment = (${installPayment.toString()});
  const speech = (${installSpeech.toString()});
  const background = (${installBackgroundApis.toString()});
  const privateTokens = (${installPrivateTokens.toString()});
  const observable = (${installObservable.toString()});
  const boxQuads = (${installBoxQuads.toString()});
  const webnn = (${installWebNN.toString()});
  const webnnOps = (${webnnOperations.toString()});
  const bridge = globalThis.__bridge;
  const named = globalThis.__named === true;
  const worker = globalThis.__worker === true;
  delete globalThis.__bridge;
  delete globalThis.__named;
  delete globalThis.__worker;
  install(bridge, webgl, raster, streams, transport, socket, media, channels, webrtc, rtcTransports, webaudio, mse, eme, geometry, svgDom, webcrypto, transfers, clipboards, notifying, windowing, serviceWorkers, cacheStorage, uiEvents, pointers, editing, encoded, trackStreams, textTracks, csp, smil, storageManager, pathData, worklets, paintImages, trustedTypes, softNavigation, sanitizer, resourceTiming, webgpu, idbKeys, webcodecs, webcodecsCodecs, mediaCapabilities, navigatorApis, peripheralApis, machineApis, shapedText, deviceIdl, usbApis, bluetoothApis, sensors, pressure, mediaRecorder, credentials, payment, speech, background, privateTokens, observable, boxQuads, webnn, webnnOps, named, worker, stackNatives);
})()`;

/** V8's code cache of `INSTALL`, once a realm has been made in this thread
 *  or one was handed to it. */
let installCache: Uint8Array | null = null;

/** The cache, for a thread that makes realms of its own: a worker's. */
export function facadeCache(): Uint8Array | null {
  return installCache;
}

export function useFacadeCache(cache: Uint8Array | null | undefined): void {
  installCache ??= cache ?? null;
}

/**
 * Compile `INSTALL` into `context` and run it. A script cannot be shared
 * between contexts, since its `import()` callback is one engine's, and
 * `keepCompiledApart` has turned off the cache V8 keeps by a source's text,
 * so every realm parsed and compiled the whole facade again: 150 ms of the
 * 300 a worker took to start. V8's code cache carries that work from one
 * realm to the next, of the thread or another.
 */
function installFacade(context: object, importer: unknown): void {
  const script = new vm.Script(INSTALL, {
    filename: FACADE,
    ...(installCache && { cachedData: installCache }),
    importModuleDynamically: importer as never,
  });
  script.runInContext(context);
  // made after it ran, so the functions the install compiled are in it
  if (!installCache || script.cachedDataRejected) {
    installCache = script.createCachedData?.() ?? null;
  }
}

/**
 * A promise the context's own queue settles, awaited by entering the
 * context until it has. A module's `evaluate()` answers one: on Node 20, and
 * on 22 before its later releases, it settles only as the context's queue
 * runs, which under `microtaskMode: 'afterEvaluate'` runs only as the host
 * enters the context — and what would enter it next was the `import()` that
 * waited on it, so every `import()` waited for ever. A later Node settles it
 * from outside, and the first turn finds it settled. `enter` answers false
 * where there is nothing to enter any more.
 */
async function settledIn<T>(
  promise: Promise<T>,
  enter: () => boolean,
): Promise<T> {
  let settled = false;
  const mark = (): void => {
    settled = true;
  };
  promise.then(mark, mark);
  for (let wait = 0; ; wait = Math.min(50, wait ? wait * 2 : 1)) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (settled || !enter()) return promise;
  }
}

/** A specifier as a URL where it is one (HTML 8.1.5.5, "resolve a
 *  URL-like module specifier"): one that starts with `/`, `./` or `../`,
 *  against `base`, or a whole URL; null for a bare one, `lodash`. */
function urlLike(specifier: string, base: string): string | null {
  if (/^(?:\/|\.\/|\.\.\/)/.test(specifier)) {
    try {
      return new URL(specifier, base).href;
    } catch {
      return null;
    }
  }
  try {
    return new URL(specifier).href;
  } catch {
    return null;
  }
}

/** An import map's specifier map, its keys as specifiers match them and
 *  its values URLs, the longest key first (HTML 8.1.5.6). */
type SpecifierMap = [string, string | null][];

/** A document's import map: the top-level imports, and the scopes, the
 *  most specific first. */
interface ImportMap {
  imports: SpecifierMap;
  scopes: [string, SpecifierMap][];
}

/** A specifier map as an import map's JSON writes it, normalized against
 *  the map's base URL (HTML 8.1.5.6, "sort and normalize a specifier
 *  map"): a value that is no URL maps its key to nothing, and of two keys
 *  that come to one URL, `/test` and `../test`, the later is kept. */
function specifierMap(raw: unknown, base: string): SpecifierMap {
  if (!raw || typeof raw !== 'object') return [];
  const out = new Map<string, string | null>();
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key) continue;
    const normalized = urlLike(key, base) ?? key;
    const address = typeof value === 'string' ? urlLike(value, base) : null;
    // a key ending in `/` maps a prefix, and only to one
    out.delete(normalized);
    out.set(
      normalized,
      key.endsWith('/') && address && !address.endsWith('/') ? null : address,
    );
  }
  return [...out].sort((a, b) => b[0].length - a[0].length);
}

/** The schemes a URL is special in (URL 4.1): only a specifier that parses
 *  to one is matched by a key's prefix, so `data:text/` names
 *  `data:text/` and nothing that goes on from it. */
const SPECIAL_URL = /^(?:ftp|file|https?|wss?):/i;

/** What a specifier map says a specifier is: its exact key's address, or
 *  the address of the longest prefix key it starts with, with the rest
 *  of it after; undefined where no key matches (HTML 8.1.5.5, "resolve an
 *  imports match"). A key mapped to nothing, or a prefix the rest goes
 *  back above, is a `TypeError`, which no other map is asked past. */
function mapped(
  specifier: string,
  url: string | null,
  map: SpecifierMap,
): string | undefined {
  for (const [key, address] of map) {
    if (key === specifier) {
      if (address === null) {
        throw new TypeError(`The import map blocks "${specifier}".`);
      }
      return address;
    }
    if (
      key.endsWith('/') &&
      specifier.startsWith(key) &&
      (url === null || SPECIAL_URL.test(url))
    ) {
      let out: string | null = null;
      try {
        if (address !== null) {
          out = new URL(specifier.slice(key.length), address).href;
        }
      } catch {
        // no URL, which blocks it as a null entry does
      }
      if (out === null || !out.startsWith(address as string)) {
        throw new TypeError(`The import map blocks "${specifier}".`);
      }
      return out;
    }
  }
  return undefined;
}

/**
 * A module specifier as a URL (HTML 8.1.5.5, "resolve a module
 * specifier"): through the document's import map where it has one — the
 * scopes the importing module is under first, the most specific first,
 * and then the top-level imports — and where it says nothing, one that is
 * a URL already. A bare one no map names is a `TypeError`.
 */
function resolveSpecifier(
  specifier: string,
  base: string,
  map: ImportMap | null = null,
  resolved?: ResolvedModule[],
): string {
  const url = urlLike(specifier, base);
  const normalized = url ?? specifier;
  const out = resolvedThrough(specifier, url, normalized, base, map);
  // what a later import map may no longer change (HTML 8.1.5.5, "add
  // module to resolved module set")
  resolved?.push({ base, specifier: normalized });
  return out;
}

/** A specifier resolved, by the base it was resolved against: what HTML's
 *  merge of a later import map keeps the map from changing. */
interface ResolvedModule {
  base: string;
  specifier: string;
}

/** Whether a key of a map changes what a specifier resolves to: the
 *  specifier itself, or a prefix of it ending in `/`. */
const keyReaches = (key: string, specifier: string): boolean =>
  key === specifier || (key.endsWith('/') && specifier.startsWith(key));

function resolvedThrough(
  specifier: string,
  url: string | null,
  normalized: string,
  base: string,
  map: ImportMap | null,
): string {
  if (map) {
    for (const [scope, imports] of map.scopes) {
      if (scope === base || (scope.endsWith('/') && base.startsWith(scope))) {
        const found = mapped(normalized, url, imports);
        if (found !== undefined) return found;
      }
    }
    const found = mapped(normalized, url, map.imports);
    if (found !== undefined) return found;
  }
  if (url !== null) return url;
  throw new TypeError(
    `Failed to resolve module specifier "${specifier}". Relative references must start with either "/", "./", or "../".`,
  );
}
/** The errors a module that did not come is refused with, which a module
 *  script whose graph holds it hands its element as `error` and reports to
 *  nothing else (`module`). */
const UNFETCHED = new WeakSet<object>();

/** The engines alive in this process, by their context's
 *  `Promise.prototype`: what tells a page's unhandled rejection from the
 *  host's (`watchRejections`). */
const ENGINES = new Map<object, ScriptEngine>();

/** The `Promise.prototype`s of the contexts of engines that were disposed: a
 *  rejection of a realm that is gone is no one's to hear (HTML 8.1.6.3: a
 *  document that is not fully active reports nothing), where it fell to the
 *  host's listeners as the host's own, and with none to Node's default, which
 *  ended the process. A frame's `unload` listener that awaited
 *  `registration.unregister()` did it as the frame was taken out. Weak, so a
 *  gone realm is not kept. */
const DISPOSED = new WeakSet<object>();

/** The listeners for `unhandledRejection` there were before the engine's
 *  (`watchRejections`), which hear every rejection that is not a page's. */
type RejectionListener = (reason: unknown, promise: Promise<unknown>) => void;
const LISTENED_BEFORE: RejectionListener[] = [];

/**
 * A page's promise rejected with nothing to catch it is the page's to
 * report, as a browser reports one, and not the process's to die of: in a
 * `vm` context with its own microtask queue it reaches `process` as any
 * other would, and its default is to end the process — the tab. Which
 * context a promise is of is its prototype's, read without running anything
 * of the page's: a promise is no proxy. Anything else goes to the listeners
 * that were there before, or is thrown again where there were none, as if
 * this had not listened.
 */
const onRejection: RejectionListener = (reason, promise) => {
  if (typeof reason === 'object' && reason !== null && QUIET.has(reason)) {
    muting = Math.max(0, muting + (QUIET.get(reason) ? 1 : -1));
    return;
  }
  const proto = Object.getPrototypeOf(promise) as object;
  const engine = ENGINES.get(proto);
  if (engine) {
    if (!muting) engine.rejected(reason, promise);
    return;
  }
  if (DISPOSED.has(proto)) return;
  if (!LISTENED_BEFORE.length) throw reason;
  for (const listener of LISTENED_BEFORE) {
    listener.call(runtimeProcess(), reason, promise);
  }
};

/**
 * A page's promise the page was told of as unhandled that has a handler
 * now (HTML 8.1.6.3, "HostPromiseRejectionTracker", "handle"): the runtime
 * tells it of a promise it told `unhandledRejection` of, which is HTML's
 * outstanding rejected promises, and the page hears `rejectionhandled`.
 */
const onHandled = (promise: Promise<unknown>): void => {
  ENGINES.get(Object.getPrototypeOf(promise) as object)?.handled(promise);
};

/**
 * A promise a muted script rejects is none of the page's to hear (HTML
 * 8.1.6.3, "HostPromiseRejectionTracker": a running script whose errors are
 * muted reports nothing). The runtime tells every rejection after the task it
 * happened in, in the order they happened — Node's and Bun's alike — so a
 * muted script runs between two rejections of the host's own (`quiet`), and
 * whatever is told between them is dropped. What the script left to a later
 * task, a timer or a promise the host settles, is told as the page's, since
 * nothing says whose a later task is.
 */
const QUIET = new WeakMap<object, boolean>();
let muting = 0;

/** A rejection of the host's, which opens a muted script's quiet (`true`) or
 *  closes it. A listener added since the last engine is taken over first, or
 *  it would hear the marks, and an application's that ends the process on a
 *  rejection would end it at every script of another origin. */
function quiet(from: boolean): void {
  watchRejections();
  const mark = {};
  QUIET.set(mark, from);
  void Promise.reject(mark);
}

/**
 * Listen, and alone: the listeners already there are taken off and hear
 * from this one. Every listener hears every rejection, and core's pane
 * registers one before it loads the page's module that ends the process at
 * the first — so a page's rejection reached it ahead of this one, and closed
 * the tab: x.com's refused `import()`, react.dev's Sandpack reaching for a
 * frame's `location`. A listener added since is taken over at the next
 * engine.
 */
function watchRejections(): void {
  const process = runtimeProcess();
  if (!process) return;
  for (const listener of process.listeners('unhandledRejection')) {
    if (listener === onRejection) continue;
    process.off('unhandledRejection', listener);
    LISTENED_BEFORE.push(listener as RejectionListener);
  }
  if (!process.listeners('unhandledRejection').includes(onRejection)) {
    process.on('unhandledRejection', onRejection);
  }
  if (!process.listeners('rejectionHandled').includes(onHandled)) {
    process.on('rejectionHandled', onHandled);
  }
}

const CONTEXT_OPTIONS: VmCreateContextOptions = {
  name: 'page',
  microtaskMode: 'afterEvaluate',
  // a page's own `eval` and `new Function` are the context's, and an
  // `on…` attribute is compiled with one. WebAssembly is compiled in it
  // too — yoga's layout in the react-x11 playground is — and its streaming
  // compile is the facade's (`installDom`), since the runtime's is the
  // host's. Node's timeout stops a module that runs away as it stops a
  // script; Bun's does not, and the pane's watchdog ends that tab.
  codeGeneration: { strings: true, wasm: true },
};

/**
 * How a script the page's code runs in is run: with its exceptions as they
 * were thrown. Node's `displayErrors`, on by default, writes the file, the
 * line of source and a caret into the `stack` of an error a script throws
 * out of `runInContext` — the page's own object, which its `onerror` is
 * then handed. A minified bundle's line is the whole bundle, and an error
 * logger that reports the stack in a URL refused it: Yandex Mail's said
 * its counter was 52,793 characters long against the 40,000 it allows.
 */
const UNDECORATED = { displayErrors: false } as const;

/** How many watchdogs entries have started, for a test to count them. */
let watchdogs = 0;
export function watchdogsStarted(): number {
  return watchdogs;
}

/** A context of nothing, whose one script calls the host back: host work
 *  run under a single watchdog (`underWatchdog`). */
let watchdogHost: { context: VmContext; script: VmScript } | null = null;
let watchdogRun: (() => void) | null = null;

/**
 * Run `run` under one runtime watchdog of `timeout` ms: an entry it makes
 * with no timeout of its own is stopped by this one, which throws
 * `ERR_SCRIPT_EXECUTION_TIMEOUT` out of here, through no `finally` of what
 * was running. The runtime stops the isolate, whichever context it is in.
 */
function underWatchdog(run: () => void, timeout: number): void {
  watchdogs += 1;
  if (!watchdogHost) {
    const context = vm.createContext({
      __run: () => watchdogRun?.(),
    }) as VmContext;
    watchdogHost = {
      context,
      script: new vm.Script('__run()', { filename: 'engine:__watchdog' }),
    };
  }
  const outer = watchdogRun;
  watchdogRun = run;
  try {
    watchdogHost.script.runInContext(watchdogHost.context, {
      timeout,
      ...UNDECORATED,
    });
  } finally {
    watchdogRun = outer;
  }
}

/** Whether a context's global keeps a script's `var`s: Bun 1.4's
 *  `DONT_CONTEXTIFY` context loses them, where Node's keeps them. */
let dontContextifyKeepsVars: boolean | null = null;

/**
 * A context for a page. Its global is the context's own ordinary object
 * (`DONT_CONTEXTIFY`) where the runtime has one that works, and else a
 * global over an object with no prototype, which closes the same leak —
 * `this.constructor` reaches nothing of the host's either way. Bun 1.4 has
 * the constant and drops every top-level `var` in a context made with it
 * (`var a = 5; typeof a` is `'undefined'`), which is every classic script's
 * way to share a name, so it is asked of once, and a runtime that answers
 * wrong gets the other.
 */
function createPageContext(
  global: 'auto' | 'own' | 'object',
  importer: (specifier: string) => Promise<unknown>,
): VmContext {
  // an `import()` in code no script of the host's is found from is the
  // context's own to answer
  const make = (sandbox: unknown): VmContext =>
    vm.createContext(sandbox, {
      ...CONTEXT_OPTIONS,
      importModuleDynamically: importer as never,
    });
  const constant = vm.constants?.DONT_CONTEXTIFY;
  if (constant !== undefined && global === 'own') return make(constant);
  if (
    constant !== undefined &&
    global === 'auto' &&
    dontContextifyKeepsVars !== false
  ) {
    const context = make(constant);
    dontContextifyKeepsVars ??=
      new vm.Script('var __probe = 1; typeof __probe').runInContext(context) ===
      'number';
    if (dontContextifyKeepsVars) return context;
  }
  return make(Object.create(null));
}

export class ScriptEngine {
  private readonly _context: VmContext;
  private readonly _promises: object;
  private _depth = 0;
  /** Whether the page has run a task with a scheduling state
   *  (`schedulingStore`), which a task of the host's is begun without. */
  private _scheduling = false;
  /** The interaction the host's next task of the page's runs for, 0 for
   *  none: a script's it put in, run as its source comes. */
  nextInteraction = 0;

  /** What the store holds for this realm, the scheduling state's number and
   *  the interaction's: 0 for none, or for another realm's. */
  private _stored(): [state: number, interaction: number] {
    const held = schedulingStore?.getStore();
    if (typeof held !== 'string') return [0, 0];
    const [serial, state, by] = held.split(':');
    return serial === this._serial ? [Number(state), Number(by)] : [0, 0];
  }
  private _store(state: number, by: number): void {
    if (state || by) this._scheduling = true;
    schedulingStore?.enterWith(
      state || by ? `${this._serial}:${state}:${by}` : undefined,
    );
  }
  /** The user's interaction the page's code runs for now, 0 for none. */
  interaction(): number {
    return this._stored()[1];
  }

  /** Which engine a scheduling state is of, in the string the store holds:
   *  a number, which nothing of the host's can be reached from. */
  private static _serials = 0;
  private readonly _serial = String((ScriptEngine._serials += 1));
  private _broken = false;
  private _disposed = false;
  /** An entry has timed out since the host last asked (`timedOutSince`).
   *  V8's termination can stop a tree-moving bridge op partway, so the
   *  host repairs the tree before it is drawn or read again. */
  private _timedOut = false;
  /** And one was stopped inside an op since the host last asked
   *  (`interruptedSince`): what the op was in the middle of — a style, a
   *  layout — ran none of its `finally`s. */
  private _interrupted = false;
  /** How long an entry may run at all, ops and all: the runtime's
   *  watchdog, which nothing can pause (`_bridge`). */
  private readonly _ceiling: number;
  /** The task under way — the outermost entry and all it runs — on the
   *  page's clock: when it began, how long the page's own code ran in it
   *  before `_since`, whether what has run since is the page's or an op's,
   *  and how many ops are under way (`_bridge`). */
  private _taskFrom = 0;
  private _busy = 0;
  private _pageUsed = 0;
  private _since = 0;
  private _inPage = false;
  private _ops = 0;
  /** The task has spent its time, and every op it asks is refused. */
  private _stopped = false;
  /** While the document is frozen (`freeze`), what the host asks of the
   *  page, in order, to run as it thaws; and the entries held once
   *  however often they were asked (`HELD_ONCE`). */
  private _held: (() => void)[] | null = null;
  private readonly _heldKeys = new Set<string>();

  /** This document's module map (HTML 8.1.4.6): one module a URL and type,
   *  however many import it — a script's by its URL, and a JSON or a text
   *  module's by its type before it (`_fetch`) — and each linked once and
   *  evaluated once, which the runtime allows a module only once, however
   *  many `import()`s are waiting on it at the same time. */
  private readonly _modules = new Map<string, Promise<PageModule>>();
  private readonly _linked = new WeakMap<PageModule, Promise<void>>();
  /** The proxies on the global's chain as the facade left it. */
  private readonly _ownProxies = new WeakSet<object>();
  /** The document's import map (`importMap`), where it has one. */
  private _importMap: ImportMap | null = null;
  /** What the page's modules resolved, each by its base (`_mergeImportMap`). */
  private readonly _resolved: ResolvedModule[] = [];
  /** The link under way, which the next waits for (`_link`). */
  private _linking: Promise<void> = Promise.resolve();
  private readonly _evaluated = new WeakMap<PageModule, Promise<void>>();
  /** The entries, compiled for this context, so that an `import()` in what
   *  they run is this document's (`_dynamic`). */
  private readonly _entries = new Map<string, VmScript>();
  private readonly _entryFunctions = new Map<string, () => unknown>();
  /** The callback every script compiled into the context has, and the
   *  context itself: a page's `import()`, resolved against the document. */
  private readonly _importer: (
    specifier: string,
    referrer?: unknown,
    attributes?: ImportAttributes,
  ) => Promise<object>;
  /** The context's own `TypeError`, taken before any page code runs: what a
   *  failed `import()` rejects with is the page's, never a host error, whose
   *  `constructor.constructor` is the host's `Function`. */
  private readonly _TypeError: new (message: string) => object;
  /** And its `SyntaxError`, for a classic script that does not parse. */
  private readonly _SyntaxError: new (message: string) => object;
  /** And its `JSON.parse`, which a JSON module is parsed with: its objects
   *  are the page's, and what fails to parse is the page's `SyntaxError`. */
  private readonly _parseJson: (text: string) => unknown;
  /** A constructed sheet of a CSS module's text, made in the page's realm
   *  with what it had before page code ran: null where it has no
   *  `CSSStyleSheet`, a worker's. */
  private readonly _makeSheet:
    ((text: string, baseURL: string, url: string) => unknown) | null;
  private readonly _handSheet: ((slot: number, sheet: unknown) => void) | null;
  /** Each CSS module's sheet, by its key in the module map, once it is
   *  there. */
  private readonly _sheets = new Map<string, unknown>();
  private _sheetSlots = 0;
  /** `import.meta.resolve` for a module at a base URL, made in the page's
   *  realm (HTML 8.1.6.4): it hands the specifier and the base over as
   *  strings, and throws its own `TypeError`. */
  private readonly _metaResolve: (base: string) => unknown;
  /** The context's global, the page's window (`global`). */
  private readonly _global: object;
  /** Each classic script's base URL and fetch options, by what it was
   *  compiled to (`exec`): what an `import()` in its code resolves
   *  against, and is fetched under — its element's nonce among them. */
  private readonly _classic = new WeakMap<object, ModuleReferrer>();
  /** The scripts at each address, by where each starts in it, a line and a
   *  column: which one a frame of the page's stack is in (`initiatorAt`). */
  private readonly _scriptsAt = new Map<
    string,
    { line: number; column: number; from: ModuleReferrer | PageModule }[]
  >();
  /** What the strings a page handed its timers are run as, each by the
   *  number it is asked for by, from 1 (`initiatorAt`). */
  private readonly _initiators: (ModuleReferrer | PageModule)[] = [];
  /** Which of them the string running now is run as, or 0. */
  private _initiating = 0;

  constructor(
    bridge: Bridge,
    private readonly _options: EngineOptions,
  ) {
    if (!SCRIPTS_CONTAINED) {
      throw new Error(
        "A page's scripts are not run where its import() would reach the host: run Node 20, or 24 or later, with --experimental-vm-modules, or Bun.",
      );
    }
    this._ceiling = Math.max(
      this._options.timeout,
      this._options.ceiling ?? this._options.timeout * CEILING,
    );
    // the script whose code it is, `eval`'s and `Function`'s too, is the one
    // that defined the calling code, and its base URL is the one it was made
    // with (HTML 8.1.5.3, "HostLoadImportedModule"); with none of the page's
    // — an event handler's, a string timer's — the document's as it is now
    this._importer = (specifier, referrer, attributes) => {
      const classic = referrer ? this._classic.get(referrer) : undefined;
      return this._imported(
        this._dynamic(
          specifier,
          classic?.url ?? this._options.base?.() ?? '',
          attributes,
          undefined,
          classic,
        ),
      );
    };
    this._context = createPageContext(
      this._options.global ?? 'auto',
      this._importer,
    );
    // the facade is compiled with the callback too: a page's `eval`, `new
    // Function` and string timers run from inside it, and are found from it.
    // With no watchdog, since all of it is ours and no page code is in the
    // context yet: under the page's ceiling, a page given little time on a
    // slow machine had its facade cut half way, and the throw was the host's
    const run = (code: string, filename?: string): unknown =>
      new vm.Script(code, {
        filename,
        importModuleDynamically: this._importer as never,
      }).runInContext(this._context);
    // the one host object that ever goes in, taken out of the global by
    // the facade before any page code runs, with whether the window can
    // have its named properties
    (this._context as Record<string, unknown>).__bridge = this._bridge(bridge);
    (this._context as Record<string, unknown>).__named = namedAccessWorks();
    (this._context as Record<string, unknown>).__worker =
      this._options.worker === true;
    // under a name of its own, which the page's stacks leave out
    // (`lockStacks`)
    installFacade(this._context, this._importer);
    this._promises = run('Promise.prototype') as object;
    this._global = run('globalThis') as object;
    for (
      let at: object | null = this._global;
      at;
      at = Object.getPrototypeOf(at) as object | null
    ) {
      if (types.isProxy(at)) this._ownProxies.add(at);
    }
    this._TypeError = run('TypeError') as new (message: string) => object;
    this._SyntaxError = run('SyntaxError') as new (message: string) => object;
    this._parseJson = run('JSON.parse') as (text: string) => unknown;
    this._metaResolve = (
      run(
        `((resolveIn) => (base) => {
          const TypeError_ = TypeError;
          const DOMException_ = DOMException;
          const String_ = String;
          return {
            resolve(specifier) {
              const r = resolveIn('importResolve', String_(specifier), base);
              if (typeof r === 'string' && r.charCodeAt(0) === 2) {
                throw new TypeError_(r.slice(1));
              }
              // the task's time spent, as any op of the bridge's is
              if (typeof r === 'string' && r.charCodeAt(0) === 1) {
                const parts = r.split('\u0001');
                throw new DOMException_(parts[2] || '', parts[1] || 'Error');
              }
              return r;
            },
          }.resolve;
        })`,
      ) as (resolveIn: Bridge) => (base: string) => unknown
    )(this._bridge((_op, a, b) => this._resolveForPage(String(a), String(b))));
    this._makeSheet = run(
      `(() => {
        const Sheet = globalThis.CSSStyleSheet;
        if (typeof Sheet !== 'function') return null;
        const replace = Sheet.prototype.replaceSync;
        const call = Function.prototype.call.bind(replace);
        const made = globalThis.__moduleSheetMade;
        delete globalThis.__moduleSheetMade;
        return (text, baseURL, url) => {
          const sheet = new Sheet({ baseURL });
          call(sheet, text);
          made(sheet, url);
          return sheet;
        };
      })()`,
      FACADE,
    ) as ((text: string, base: string, url: string) => unknown) | null;
    // what hands the facade a module's sheet, which no entry's input can
    this._handSheet = run(
      `(() => {
        const entry = globalThis.__adoptDeclared;
        const hand = entry?.hand ?? null;
        if (hand) delete entry.hand;
        return hand;
      })()`,
      FACADE,
    ) as ((slot: number, sheet: unknown) => void) | null;
    ENGINES.set(this._promises, this);
    watchRejections();
  }

  /** An entry's script, compiled once for this context. */
  private _entry(name: string): VmScript {
    let script = this._entries.get(name);
    if (!script) {
      script = new vm.Script(`${name}()`, {
        filename: `engine:${name}`,
        importModuleDynamically: this._importer as never,
      });
      this._entries.set(name, script);
    }
    return script;
  }

  /** An entry's function, called from inside another entry (`call`): the
   *  facade defines each on the global before any page code runs, not
   *  writable and not configurable, so what the global holds is its own. */
  private _entryFunction(name: string): () => unknown {
    let fn = this._entryFunctions.get(name);
    if (!fn) {
      const found = (this._context as Record<string, unknown>)[name];
      if (typeof found !== 'function') {
        throw new ReferenceError(`${name} is not defined`);
      }
      fn = found as () => unknown;
      this._entryFunctions.set(name, fn);
    }
    return fn;
  }

  /**
   * A page's module script (HTML 8.1.4.4): compiled, its imports fetched and
   * linked, and evaluated with the timeout every entry has. Resolves once it
   * has run to its first `await` — a top-level `await` goes on in the
   * page's own time — to what became of it (HTML's "execute the script
   * element"): it ran, or it `failed` with what it failed with
   * reported in the page, as a classic script's error is — a module that
   * did not parse, an import that names nothing, an attribute or a type no
   * module has — or a module of its graph did not come (`unfetched`), which
   * is reported to nothing but its element, as its `error`.
   */
  async module(
    code: string,
    url: string,
    external: boolean,
    /** A worker's own script, whose graph that did not parse or link is
     *  its `Worker`'s plain `error`, reported nowhere here: `unparsed`. */
    quiet = false,
    /** Where an inline one's text starts in its document, which its errors
     *  and its stack number their lines and columns from. */
    at?: SourceAt | null,
    /** Told what became of it as soon as that is known, in the same turn as
     *  what it threw was reported: its element's `load` follows its error at
     *  once, before another script's turn comes between them. */
    settled?: (result: ModuleResult) => void,
    /** The fetch options it was fetched under, which its imports are
     *  fetched under (`ModuleReferrer`): its element's, and its response's
     *  `Referrer-Policy`. */
    options?: unknown,
    /** Where an external one's response landed, a redirect's end: its base
     *  URL and `import.meta.url`, where the map keeps it by `url`. */
    landed: string = url,
  ): Promise<ModuleResult> {
    const done = (result: ModuleResult): ModuleResult => {
      settled?.(result);
      return result;
    };
    if (this._broken || this._disposed) return done('failed');
    if (this._held) {
      await new Promise<void>((go) => this._held?.push(go));
      if (this._broken || this._disposed) return done('failed');
    }
    let root: PageModule | null = null;
    try {
      // one fetched is the module at its URL for whatever imports it, the
      // same module for a second `<script>` of it, which runs it no more
      // and reports what it threw again (HTML's module map); an inline one
      // is at the document's, which it is no module of
      const known = external ? this._modules.get(url) : undefined;
      // one that did not parse is that module script, with that error, for
      // every `<script>` and import of it after (HTML's "parse error" a
      // module script keeps): only one that did not come is asked again
      if (known) {
        root = await known.catch((error: unknown) => {
          if (UNFETCHED.has(error as object)) return null;
          throw error;
        });
      }
      if (!root && !external) {
        const key = `${url}\u0000${code}`;
        root = this._prepared.get(key) ?? null;
        this._prepared.delete(key);
      }
      if (!root) {
        try {
          root = this._compile(code, external ? landed : url, at);
        } catch (error) {
          if (external) {
            const failed = Promise.reject(error);
            failed.catch(() => {});
            this._modules.set(url, failed);
          } else {
            // told in its turn, once a graph with nothing in it would have
            // run: an inline `async` module put in before it runs first
            await this._graph(this._compile('', url), false);
          }
          throw error;
        }
        if (external) this._modules.set(url, Promise.resolve(root));
      }
      // one an earlier graph fetched keeps the options it was fetched under
      if (options !== undefined && !this._optionsOf.has(root)) {
        this._optionsOf.set(root, options);
      }
      await this._graph(root, false);
    } catch (error) {
      if (UNFETCHED.has(error as object)) {
        this._options.log('error', messageOf(error as Error));
        return done('unfetched');
      }
      if (quiet) {
        this._options.log('error', messageOf(error as Error));
        return done('unparsed');
      }
      // a module that did not parse or link: the runtime's error, reported
      // in the page as its own, of its kind — a link's is a `SyntaxError`
      this._fault(this._parseError(error));
      return done('failed');
    }
    if (this._disposed) return done('failed');
    const ran = this._evaluate(root);
    // a worker's that threw, or that waits at a top-level `await`, where the
    // runtime can say so: a service worker with either is not started
    // (Service Workers 1, "Run Service Worker", step 14)
    if (quiet && (root.status === 'errored' || root.hasAsyncGraph?.())) {
      return done('failed');
    }
    return done(ran ? 'ran' : 'failed');
  }

  /** Inline modules compiled as they were prepared (`prepareInline`), by
   *  their text and base, for `module` to run. */
  private readonly _prepared = new Map<string, PageModule>();

  /**
   * An inline module script as it is prepared: compiled, and what it
   * imports resolved, which a later import map then leaves as it was (HTML
   * 8.1.5.6). What does not parse or resolve is left for its run to report.
   */
  prepareInline(code: string, base: string, at?: SourceAt | null): void {
    if (!SourceTextModule || this._broken || this._disposed) return;
    let module: PageModule;
    try {
      module = this._compile(code, base, at);
    } catch {
      return;
    }
    this._prepared.set(`${base}\u0000${code}`, module);
    const held = module as unknown as {
      moduleRequests?: { specifier: string }[];
      dependencySpecifiers?: string[];
    };
    const specifiers =
      held.moduleRequests?.map((request) => request.specifier) ??
      held.dependencySpecifiers ??
      [];
    for (const specifier of specifiers) {
      try {
        resolveSpecifier(specifier, base, this._importMap, this._resolved);
      } catch {
        // its run reports it
      }
    }
  }

  /** A module, compiled in this context: `import.meta.url` its address,
   *  and an `import()` in it resolved against that. */
  private _compile(
    code: string,
    url: string,
    at?: SourceAt | null,
  ): PageModule {
    const module = new SourceTextModule!(code, {
      context: this._context,
      identifier: url,
      ...(at && { lineOffset: at.line - 1, columnOffset: at.column - 1 }),
      initializeImportMeta: (meta, module) => {
        meta.url = module.identifier;
        meta.resolve = this._metaResolve(module.identifier);
      },
      importModuleDynamically: (specifier, referrer, attributes) =>
        this._imported(
          // Bun 1.4 hands an `import()` with some attributes no referrer
          this._dynamic(
            specifier,
            referrer?.identifier ?? url,
            attributes,
            referrer && this._optionsOf.has(referrer)
              ? (referrer as PageModule)
              : undefined,
          ),
        ),
    });
    this._noteScript(url, at, module);
    return module;
  }

  /**
   * An `import()`'s answer, with the context entered once it is settled:
   * the page's promise settles in the context's own queue, which runs only
   * as the host enters it (`microtaskMode`). A module's `import()` as much
   * as a classic script's — on Node 22 before its later releases, a
   * module's top-level `await` of one went on only where something else
   * entered the context after it.
   */
  private _imported(done: Promise<object>): Promise<object> {
    done.then(this._drainLater, this._drainLater);
    return done;
  }

  /**
   * The module at a URL, of a type, fetched and compiled once (`_modules`).
   * One that did not come, or was not what it was imported as, leaves no
   * entry, and is asked for again the next time it is imported, as WPT's
   * `repeated-imports` holds browsers to: a text module's URL imported as a
   * script fails, and imported as text after it, is text.
   */
  private _fetch(
    url: string,
    type: ModuleType = 'javascript',
    /** Of a graph an `import()` started (`EngineOptions.load`). A module in
     *  the map is the module at its URL whichever graph asked first. */
    dynamic = false,
    /** Who imports it, and so the referrer and the fetch options it is
     *  asked for under (`ModuleReferrer`). */
    from?: ModuleReferrer,
  ): Promise<PageModule> {
    const key = type === 'javascript' ? url : `${type} ${url}`;
    let module = this._modules.get(key);
    if (!module) {
      const load = this._options.load;
      // a blob URL this realm made is read as it is resolved, here, where
      // no network has it, and a revocation straight after the `import()`
      // takes nothing from it (URL 4.3, the blob URL entry a URL holds); one
      // it did not make is the host's to find
      const blob = BLOB_URL.test(url) ? this._blobModule(url, type) : null;
      const declared = type === 'css' ? this._declared.get(url) : undefined;
      const fetched = (
        declared
          ? Promise.resolve(declared)
          : blob !== null
            ? Promise.resolve(blob === false ? null : blob)
            : load
              ? load(url, type, dynamic, from)
              : Promise.resolve(null)
      ).then((got) => {
        if (got === null) {
          // kept while a graph that asked for it is still being fetched and
          // linked, which asks for it once
          if (this._graphs > 0) this._failedHeld.add(key);
          else if (this._modules.get(key) === fetched)
            this._modules.delete(key);
          const failed = new TypeError(`Failed to fetch module ${url}`);
          UNFETCHED.add(failed);
          throw failed;
        }
        const code = typeof got === 'string' ? got : got.text;
        // its base URL, `import.meta.url` and what its imports resolve
        // against, is where its response landed, a redirect's end; the map
        // keeps it by the URL it was asked for (HTML 8.1.4.2, "fetch a
        // single module script")
        // with the fragment it was asked for by, which a response's URL
        // keeps (Fetch 2.2.6) and a host's leaves out: two that differ in
        // it alone are two modules
        let landed = (typeof got !== 'string' && got.url) || url;
        if (url.includes('#') && !landed.includes('#')) {
          landed += url.slice(url.indexOf('#'));
        }
        const made =
          type === 'javascript'
            ? this._compile(code, landed)
            : this._synthetic(code, url, type, landed);
        // what it imports is fetched under these, whichever graph imports
        // it after
        const options = typeof got === 'string' ? from?.options : got.options;
        if (options !== undefined) this._optionsOf.set(made, options);
        return made;
      });
      module = fetched;
      this._modules.set(key, module);
    }
    return module;
  }

  /** The CSS modules the document's markup declares, by the address each has
   *  in the import map. */
  private readonly _declared = new Map<string, LoadedModule>();

  /**
   * A `<style type="module" specifier>`'s CSS module (declarative CSS
   * modules): an import of `specifier` with `type: 'css'` finds it, as
   * through an import map, which keeps the first of two of one name.
   * `base` is what its specifier and its URLs resolve against.
   */
  declareCssModule(specifier: string, text: string, base: string): void {
    const url = `about:css-module#${this._declared.size + 1}`;
    this._declared.set(url, { text, url: base, options: undefined });
    this.importMap(JSON.stringify({ imports: { [specifier]: url } }), base);
  }

  /** How many graphs are being fetched and linked (`_graph`), and the
   *  modules that failed to come meanwhile, forgotten once none is. */
  private _graphs = 0;
  private readonly _failedHeld = new Set<string>();

  /**
   * A graph fetched whole before it is linked, each module's imports asked
   * for at once (HTML's "fetch the descendants of a module script", in
   * parallel), and then linked: linking is one graph at a time (`_link`),
   * so an import still on its way held up every `async` graph after it.
   */
  private async _graph(module: PageModule, dynamic: boolean): Promise<void> {
    this._graphs += 1;
    try {
      const unfetched: unknown[] = [];
      await this._descendants(module, dynamic, new Set(), unfetched);
      // a graph with a module that did not come is not linked: the runtime
      // leaves a module whose link failed errored for good, and what did
      // come stays in the map, unlinked, for the next import to fetch what
      // is missing again (HTML 8.1.4.2, the module map keeps no failure)
      if (unfetched.length > 0) throw unfetched[0];
      try {
        await this._link(module, dynamic);
      } catch (error) {
        // linking is each `import()`'s own, and so is its error, where the
        // runtime remembers the one it threw (WPT's
        // dynamic-imports-script-error)
        throw dynamic && this._isSyntaxError(error)
          ? this._pageError(messageOf(error as Error), 'SyntaxError')
          : error;
      }
    } finally {
      this._graphs -= 1;
      if (this._graphs === 0) {
        for (const key of this._failedHeld) this._modules.delete(key);
        this._failedHeld.clear();
      }
    }
  }

  /** What a linker refused a graph with that is a module's own. */
  private readonly _ownErrors = new WeakSet<object>();

  /** Whether an error is the runtime's own of linking, the context's
   *  `SyntaxError`, and no module's. */
  private _isSyntaxError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      !this._ownErrors.has(error) &&
      Object.getPrototypeOf(error) === this._SyntaxError.prototype
    );
  }

  /** The errors of modules that name what resolves to nothing, which is
   *  each module script's own, made once (HTML 8.1.4.2, "create a JavaScript
   *  module script"). */
  private readonly _unresolved = new WeakMap<PageModule, object>();

  private _resolveIn(module: PageModule, specifier: string): string {
    try {
      return resolveSpecifier(
        specifier,
        module.identifier,
        this._importMap,
        this._resolved,
      );
    } catch (error) {
      let made = this._unresolved.get(module);
      if (!made) {
        made = this._pageError(messageOf(error as Error));
        this._unresolved.set(module, made);
      }
      throw made;
    }
  }

  private async _descendants(
    module: PageModule,
    dynamic: boolean,
    seen: Set<PageModule>,
    unfetched: unknown[],
  ): Promise<void> {
    if (seen.has(module) || module.status !== 'unlinked') return;
    seen.add(module);
    // only where the runtime says what each import is: Node 20's modules
    // name their specifiers alone, which would ask for a JSON or a text
    // module as a script, so there the graph is fetched as it is linked
    const requests = (
      module as {
        moduleRequests?: {
          specifier: string;
          attributes?: ImportAttributes;
        }[];
      }
    ).moduleRequests;
    if (!requests) return;
    await Promise.all(
      requests.map(async ({ specifier, attributes }) => {
        let child: PageModule;
        try {
          const type = this._typeAsked(attributes, 'SyntaxError');
          const url = this._resolveIn(module, specifier);
          child = await this._fetch(
            url,
            this._moduleType(type),
            dynamic,
            this._referrerOf(module),
          );
        } catch (error) {
          // what did not come fails the graph before it is linked; anything
          // else fails again as the graph is linked, which says so
          if (UNFETCHED.has(error as object)) unfetched.push(error);
          return;
        }
        await this._descendants(child, dynamic, seen, unfetched);
      }),
    );
  }

  /**
   * A `<link rel=modulepreload>`'s module, fetched into the module map as an
   * `import()` of it would be, so the two are one fetch (HTML 4.6.7.13):
   * whether it came. One that came and did not parse came, and is the
   * failure an `import()` of it finds. `options` are its fetch options, its
   * link's, which what it imports is fetched under too (`ModuleReferrer`).
   */
  preloadModule(
    url: string,
    type: ModuleType = 'javascript',
    options: unknown = null,
  ): Promise<boolean> {
    return this._came(this._fetch(url, type, false, { url: '', options }));
  }

  /** The URL a specifier of the document's names, by its import map, or null
   *  where it names none. */
  resolveModule(specifier: string, base: string): string | null {
    try {
      return resolveSpecifier(specifier, base, this._importMap, this._resolved);
    } catch {
      return null;
    }
  }

  /**
   * The CSS modules a declarative shadow root adopts
   * (`shadowrootadoptedstylesheets`), in order: each that is in the module
   * map, or that `now` has the text of, at once, and an empty sheet for each
   * other, which its own takes the place of as it comes, wherever the page
   * has it by then. A specifier that resolves to nothing adopts nothing, and
   * one that does not come leaves the empty sheet.
   */
  adoptModules(
    root: number,
    specifiers: readonly string[],
    base: string,
    at: {
      options: unknown;
      now: (url: string) => string | null;
      live: () => boolean;
    },
  ): void {
    const hand = this._handSheet;
    if (!hand) return;
    const first = this._sheetSlots + 1;
    const coming: [number, string][] = [];
    for (const specifier of specifiers) {
      let url: string;
      try {
        url = resolveSpecifier(
          specifier,
          base,
          this._importMap,
          this._resolved,
        );
      } catch {
        continue;
      }
      const key = `css ${url}`;
      if (!this._modules.has(key)) {
        const declared = this._declared.get(url);
        const text = declared ? declared.text : at.now(url);
        if (text !== null) {
          this._modules.set(
            key,
            Promise.resolve(this._synthetic(text, url, 'css')),
          );
        }
      }
      const slot = (this._sheetSlots += 1);
      const sheet = this._sheets.get(key);
      if (sheet) hand(slot, sheet);
      else coming.push([slot, url]);
    }
    if (this._sheetSlots < first) return;
    this.call('__adoptDeclared', [root, first, this._sheetSlots]);
    for (const [slot, url] of coming) {
      const done = (): void => {
        const sheet = at.live() ? this._sheets.get(`css ${url}`) : undefined;
        if (sheet) hand(slot, sheet);
        this.call('__adoptedModule', [slot]);
      };
      this._fetch(url, 'css', false, { url: '', options: at.options }).then(
        done,
        done,
      );
    }
  }

  /**
   * Whether the module at a URL came, where the module map has it or it is
   * on its way there, and null where it has not been asked for: a `<script
   * type=module src>` of it is that module, with no request of its own
   * (HTML 8.1.4.2, "fetch a single module script", step 5).
   */
  mappedModule(url: string): Promise<boolean> | null {
    const module = this._modules.get(url);
    return module ? this._came(module) : null;
  }

  private _came(module: Promise<PageModule>): Promise<boolean> {
    return module.then(
      () => true,
      (error: unknown) => !UNFETCHED.has(error as object),
    );
  }

  /** The text of a blob URL's module, where this realm made the blob: false
   *  where its type is not what the module is imported as, which fails to
   *  fetch as a response of that type would (`blobModuleAllowed`), and null
   *  where the realm has no such blob. */
  private _blobModule(url: string, type: ModuleType): string | false | null {
    const text = this.call('__blobText', [url]);
    if (typeof text !== 'string') return null;
    const blobType = this.call('__blobType', [url]);
    return blobModuleAllowed(String(blobType ?? ''), type) ? text : false;
  }

  /**
   * A JSON, a text or a CSS module (HTML's "create a JSON module script"
   * and "create a CSS module script"; the Import Text proposal): a module
   * whose one export, `default`, is the value — what the page's
   * `JSON.parse` makes of the text, the text, or a constructed
   * `CSSStyleSheet` of its rules, for the page to adopt. A JSON module that
   * does not parse is the page's `SyntaxError`, thrown as it is made, as a
   * script's is; a CSS module where the realm has no sheets — a worker's —
   * a `TypeError`.
   */
  private _synthetic(
    code: string,
    url: string,
    type: ValueModule,
    /** Its response's URL, a CSS module's base URL. */
    base: string = url,
  ): PageModule {
    if (!SyntheticModule) {
      throw new TypeError(`A ${type} module cannot be made here: ${url}`);
    }
    const value =
      type === 'json'
        ? this._json(code, url)
        : type === 'css'
          ? this._sheet(code, url, base)
          : code;
    return new SyntheticModule(
      ['default'],
      function () {
        this.setExport('default', value);
      },
      { context: this._context, identifier: url },
    );
  }

  /** A CSS module's sheet, made with the page's `CSSStyleSheet` as it was
   *  before page code ran, its rules replaced as `replaceSync` replaces
   *  them, which leaves out an `@import`, and its base URL its response's
   *  (HTML's "create a CSS module script"), which its `url()`s resolve
   *  against. */
  private _sheet(code: string, url: string, base: string): unknown {
    if (!this._makeSheet) {
      throw this._pageError(
        `Failed to load module script ${url}: CSS modules are not supported here.`,
        'TypeError',
      );
    }
    const sheet = this._makeSheet(code, base, url);
    this._sheets.set(`css ${url}`, sheet);
    return sheet;
  }

  /**
   * A JSON module's value, or the `SyntaxError` it fails with made again:
   * the page's `JSON.parse` makes its error with the engine's frames under
   * it, which its stack would name, and an error event's `filename` is read
   * from there. Made again, it is at the module, at the line and column the
   * runtime says where it says them, as Chrome reports one.
   */
  private _json(code: string, url: string): unknown {
    try {
      return this._parseJson(code);
    } catch (error) {
      const message = ownData(error, 'message');
      const text = typeof message === 'string' ? message : 'Invalid JSON';
      const place = /\(line (\d+) column (\d+)\)/.exec(text);
      const failed = this._pageError(text, 'SyntaxError');
      Object.defineProperty(failed, 'stack', {
        value: `SyntaxError: ${text}\n    at ${url}:${place?.[1] ?? 1}:${place?.[2] ?? 1}`,
        writable: true,
        configurable: true,
      });
      throw failed;
    }
  }

  /**
   * The type an import's attributes name, where they name one, in the order
   * of HTML's HostLoadImportedModule: a key other than `type` first,
   * which is a `SyntaxError` in an `import` and a `TypeError` in an
   * `import()`, as WPT's `import-attributes` holds them. An import with none,
   * which is nearly every import, reads no further than that there are
   * none.
   */
  private _typeAsked(
    attributes: ImportAttributes | undefined,
    unknownKey: 'SyntaxError' | 'TypeError',
  ): unknown {
    let type: unknown;
    for (const key in attributes) {
      if (key === 'type') type = attributes[key];
      // Bun's own, for the text modules it makes itself
      else if (key !== 'hostDefinedImportType') {
        throw this._pageError(
          `Import attribute "${key}" is not supported.`,
          unknownKey,
        );
      }
    }
    return type;
  }

  /** What a module type attribute's value makes a module, after its URL is
   *  resolved: none, a script; `json`, `text` or `css`; and anything else —
   *  `javascript`, the empty string — a `TypeError`. */
  private _moduleType(type: unknown): ModuleType {
    if (type === undefined) return 'javascript';
    if (
      isValueModule(type) &&
      (type !== 'css' || this._options.cssModules !== false)
    ) {
      return type;
    }
    throw this._pageError(
      `"${String(type)}" is not a valid module type.`,
      'TypeError',
    );
  }

  /** What a static `import` names, linked: the same module wherever it is
   *  imported from, fetched as its graph's are — the realm's own module
   *  script's, or one an `import()` started (HTML's load state, whose
   *  destination each static import of the graph is fetched with). */
  private _linkerFor(dynamic: boolean) {
    return async (
      specifier: string,
      referencing: PageModule,
      extra?: LinkExtra,
    ): Promise<PageModule> => {
      const type = this._typeAsked(
        extra?.attributes ?? extra?.assert,
        'SyntaxError',
      );
      const url = this._resolveIn(referencing, specifier);
      const module = await this._fetch(
        url,
        this._moduleType(type),
        dynamic,
        this._referrerOf(referencing),
      ).catch((error: unknown) => {
        // a dependency that did not parse has one error, whoever imports it
        if (typeof error === 'object' && error) this._ownErrors.add(error);
        throw error;
      });
      return module.status === 'errored' ? this._thrower(module) : module;
    };
  }

  /** A script's code is at `file` from a line and a column of it on. */
  private _noteScript(
    file: string,
    at: { line: number; column: number } | null | undefined,
    from: ModuleReferrer | PageModule,
  ): void {
    const script = { line: at?.line ?? 1, column: at?.column ?? 1, from };
    const scripts = this._scriptsAt.get(file);
    if (scripts) scripts.push(script);
    else this._scriptsAt.set(file, [script]);
  }

  /** The script whose code is at a place in a file, as a number `runNested`
   *  takes: of several in one document, which may be all on one line, the
   *  last to start by there. Where none does, the one a string running now is
   *  run as, or 0 for none of the page's. */
  initiatorAt(file: string, line: number, column: number): number {
    const by = (
      a: { line: number; column: number },
      b: { line: number; column: number },
    ): boolean =>
      a.line < b.line || (a.line === b.line && a.column <= b.column);
    let best: {
      line: number;
      column: number;
      from: ModuleReferrer | PageModule;
    } | null = null;
    for (const script of this._scriptsAt.get(file) ?? []) {
      if (by(script, { line, column }) && (!best || by(best, script))) {
        best = script;
      }
    }
    if (!best) return this._initiating;
    const at = this._initiators.indexOf(best.from);
    return at < 0 ? this._initiators.push(best.from) : at + 1;
  }

  /** The fetch options each module was fetched under, which what it imports
   *  is fetched under (HTML's "descendant script fetch options"): the host's,
   *  kept here unread (`ModuleReferrer`). */
  private readonly _optionsOf = new WeakMap<object, unknown>();

  /** A module as the importer of what it imports: its URL, its base URL,
   *  and its fetch options. */
  private _referrerOf(module: PageModule): ModuleReferrer {
    return {
      url: module.identifier,
      options: this._optionsOf.get(module) ?? null,
    };
  }

  /**
   * A module whose evaluation threw, as another graph imports it: a module
   * of the runtime's own with the names it exports, which throws what it
   * threw, the same object, as the graph is evaluated (HTML's "run a module
   * script", where Evaluate rethrows a dependency's remembered error). The
   * runtime links no errored module into a graph, and refused one with an
   * error of its own; HTML's Link has nothing to say of an evaluation
   * error. One a graph, since what was evaluated is not linked again.
   */
  private _thrower(module: PageModule): PageModule {
    if (!SyntheticModule) return module;
    const error = errorOf(module);
    const names = Reflect.ownKeys(module.namespace).filter(
      (name): name is string => typeof name === 'string',
    );
    return new SyntheticModule(
      names,
      function () {
        throw error;
      },
      { context: this._context, identifier: module.identifier },
    );
  }
  private readonly _linker = this._linkerFor(false);
  private readonly _dynamicLinker = this._linkerFor(true);

  /**
   * `import()`: the module, fetched, linked and evaluated, and its namespace
   * for the runtime to hand the page. Node takes a module or its namespace;
   * Bun 1.4 hands the page whatever this answers, and made a module answered
   * whole an object with none of its exports, so every `import()` there was
   * refused until it was answered with the namespace. What failed is the
   * context's own `TypeError`, with the message read here from an error of
   * ours.
   */
  private async _dynamic(
    specifier: string,
    base: string,
    attributes?: ImportAttributes,
    /** The module whose `import()` it is, where a module's: its fetch
     *  options are the graph's. */
    referencing?: PageModule,
    /** The classic script whose `import()` it is, where a script's: its
     *  base URL and its fetch options (`exec`). */
    classic?: ModuleReferrer,
  ): Promise<object> {
    let module: PageModule;
    try {
      if (this._options.dynamicImport === false) {
        throw this._pageError(
          'import() is disallowed on ServiceWorkerGlobalScope by the HTML specification.',
        );
      }
      const type = this._typeAsked(attributes, 'TypeError');
      const url = resolveSpecifier(
        specifier,
        base,
        this._importMap,
        this._resolved,
      );
      module = await this._fetch(
        url,
        this._moduleType(type),
        true,
        referencing
          ? this._referrerOf(referencing)
          : (classic ?? { url: base, options: null }),
      );
      await this._graph(module, true);
    } catch (error) {
      // the runtime's parse or link error is the context's already
      throw isHostError(error) ? this._pageError(messageOf(error)) : error;
    }
    // Evaluated here, as an entry runs: with the timeout, and once, however
    // many `import()`s are waiting on it — the runtime handed two of them a
    // module still evaluating, and its bindings before they were set.
    // What its code throws is the page's, and goes back to the page as is.
    let evaluated = this._evaluated.get(module);
    // One a module that imports it evaluated, as its dependency, is
    // evaluated already: run again it would be refused, and one still
    // evaluating is waiting on this very `import()` where it is the module
    // a top-level `await` is in.
    if (!evaluated && module.status !== 'linked') return module.namespace;
    if (!evaluated) {
      this.call('__task', null);
      const mark = this._enter();
      try {
        evaluated = module.evaluate({ timeout: this._ceiling });
      } catch (error) {
        evaluated = Promise.reject(error);
      } finally {
        this._leave(mark);
        if (!this._depth && !this._disposed) this._options.settled();
      }
      this._evaluated.set(module, evaluated);
    }
    try {
      await settledIn(evaluated, () => {
        if (this._disposed || this._broken) return false;
        this.call('__drain', null);
        return true;
      });
    } catch (error) {
      if (ownData(error, 'code') === TIMEOUT) {
        this._cut();
        throw this._pageError(`The module ${module.identifier} ran too long.`);
      }
      throw isHostError(error) ? this._pageError(messageOf(error)) : error;
    }
    return module.namespace;
  }

  /**
   * A module linked, once, and one graph at a time. Two graphs linked at
   * once that share a module — two `import()`s of pages that both import
   * the same helper — had the runtime hand the second a module the first
   * was still linking, and refuse it as one "that is not linked". One at a
   * time, the later graph finds what they share linked already, and a
   * cycle inside one graph is the runtime's own to link.
   */
  private _link(module: PageModule, dynamic = false): Promise<void> {
    let linked = this._linked.get(module);
    if (!linked) {
      const linker = dynamic ? this._dynamicLinker : this._linker;
      linked = this._linking.then(() =>
        // linked already, as a module an earlier graph imports
        module.status === 'unlinked' ? module.link(linker) : undefined,
      );
      this._linked.set(module, linked);
      this._linking = linked.catch(() => {});
    }
    return linked;
  }

  /** A `TypeError` of the page's own, or a `SyntaxError`, with nothing of
   *  the host's in its `stack`: made by the host, it would name the host's
   *  frames and files. */
  /**
   * The runtime's `SyntaxError` for a script that did not parse, made the
   * page's own, with where it failed as a frame of its stack: the runtime
   * says so on its first line, `file:line`, which a page reads as the
   * error's `filename` and `lineno` when it is reported.
   */
  private _syntaxErrorAt(error: Error): object {
    const made = this._pageError(error.message, 'SyntaxError');
    const at = /^(\S+):(\d+)\n/.exec(String(error.stack ?? ''));
    if (at) {
      Object.defineProperty(made, 'stack', {
        value: `SyntaxError: ${error.message}\n    at ${at[1]}:${at[2]}:1`,
        writable: true,
        configurable: true,
      });
    }
    return made;
  }

  /** The page's own `SyntaxError`s for the runtime's, one each: a module
   *  that did not parse or link reports the same error object to each
   *  `<script>` of it and of what imports it, as WPT's `compilation-error`
   *  tests hold a page to (`_parseError`). */
  private readonly _parseErrors = new WeakMap<object, object>();

  /** What a module that did not parse or link is reported with: the
   *  runtime's error made the page's, of its kind — a link's is a
   *  `SyntaxError` — once for each error the runtime threw. */
  private _parseError(error: unknown): unknown {
    if (!isHostError(error) || error.name !== 'SyntaxError') return error;
    let made = this._parseErrors.get(error);
    if (!made) {
      made = this._pageError(error.message, 'SyntaxError');
      this._parseErrors.set(error, made);
    }
    return made;
  }

  private _pageError(
    message: string,
    kind: 'TypeError' | 'SyntaxError' = 'TypeError',
  ): object {
    const error = new (
      kind === 'TypeError' ? this._TypeError : this._SyntaxError
    )(message);
    Object.defineProperty(error, 'stack', {
      value: `${kind}: ${message}`,
      writable: true,
      configurable: true,
    });
    return error;
  }

  /**
   * The context entered once the host has settled an `import()`, so that
   * the page's promise and what waits on it run. More than once: the
   * runtime hands the namespace over in steps that go through the
   * context's own queue, which runs only as the host enters it, and one
   * entry ran the first step alone — a module's top-level `await` of a
   * module evaluated already went on only when a timer of the page's
   * happened to enter the context after it.
   */
  private readonly _drainLater = (): void => {
    let turns = 0;
    const drain = (): void => {
      if (this._disposed) return;
      this.call('__drain', null);
      if ((turns += 1) < DRAIN_TURNS) setTimeout(drain, 0);
    };
    setTimeout(drain, 0);
  };

  /** A linked module evaluated as an entry is run: with the timeout, and
   *  the tree's changes handed over once it is done. What it throws is the
   *  page's, read only in the page (`__fault`, over `__thrown`). */
  private _evaluate(module: PageModule): boolean {
    // one an `import()` or another `<script>` has evaluated already ran
    // then, and what it threw is reported again (HTML's "run a module
    // script": its evaluation promise rejects with it each time)
    const before = this._evaluated.get(module);
    if (before) {
      // reported now, before its element hears `load`, where what it threw
      // is known already: a graph that has errored keeps its error
      if (thrown(module)) this._fault(errorOf(module));
      else before.then(undefined, (error) => this._fault(error));
      return true;
    }
    this.call('__task', null);
    const began =
      !this._depth && this._options.notesRuns?.() ? taskClock.now() : 0;
    const mark = this._enter();
    let done: Promise<void>;
    this._options.evaluating?.(true);
    try {
      done = module.evaluate({ timeout: this._ceiling });
    } catch (error) {
      this._fault(error);
      return false;
    } finally {
      this._options.evaluating?.(false);
      if (!mark.depth && this._options.notesRuns?.()) {
        const from = began || this._taskFrom;
        this._options.ran?.(true, module.identifier, from, from);
      }
      this._leave(mark);
      if (!this._depth && !this._disposed) this._options.settled();
    }
    this._evaluated.set(module, done);
    // what it threw as it ran to its end, with no top-level `await` before
    // it, is reported as it threw, in the same task, as a classic script's
    // is (HTML's "run a module script", step 7): told a microtask later,
    // its element's `load` came first
    if (thrown(module)) {
      done.catch(() => {});
      this._fault(errorOf(module));
      return true;
    }
    done.then(
      () => {
        if (!this._disposed) this._options.settled();
      },
      (error) => this._fault(error),
    );
    return true;
  }

  /**
   * What a module threw, or the timeout that stopped it, or what failed to
   * fetch, parse or link: reported in the page, as what a classic script
   * throws is. An error of the host's — a fetch's, the runtime's timeout on
   * a runtime that makes it in the host — is told apart without running
   * anything of the page's, made the page's own, and only then handed in.
   * Anything else is the page's, read only by the page, under the timeout:
   * its thrown object may be a proxy, or have getters that run its code.
   */
  private _fault(error: unknown): void {
    if (this._broken || this._disposed) return;
    if (isHostError(error)) {
      if ((error as { code?: unknown }).code === TIMEOUT) {
        this._cut();
        return;
      }
      error = this._pageError(messageOf(error));
    }
    try {
      (this._context as Record<string, unknown>).__thrown = error;
    } catch {
      return;
    }
    // Node makes the timeout's error in the context's realm, so it is told
    // apart only in the page, and its tree wants the same repair
    if (this.call('__fault', null) === 'timeout') this._cut();
  }

  /**
   * What a script of another origin threw or failed to parse with, reported
   * as HTML has it (8.1.4.6): that it did, and no more. The message of a
   * `ReferenceError` is the text of the script, which is what a page points
   * a `<script>` at another site's data to read. So what it threw stops here:
   * the page is told nothing the facade could be made to show it, and only
   * a timeout, read off it without running anything, is told apart.
   */
  private _mutedFault(error: unknown): void {
    if (this._broken || this._disposed) return;
    if (ownData(error, 'code') === TIMEOUT) {
      this._cut();
      return;
    }
    this.call('__muted', null);
  }

  /**
   * Whether a proxy is among what the global inherits from, which hears every
   * name a script looks up that the window has not got: what a CSV run as a
   * script is, word by word. Nothing here can run a page's code, since a
   * proxy is told from anything else without asking it. Browsers keep a
   * proxy off the window's own chain by making it immutable, and the facade
   * does (`setPrototypeOwn`), but only against its own realm's builtins: a
   * same-origin frame's `Object.setPrototypeOf` guards that frame's window
   * alone, and puts one on this one's. The window's named
   * properties are the facade's proxy, which hears nothing while such a
   * script runs (`namesUnheard`).
   */
  namesWatched(): boolean {
    let at: object | null = this._global;
    while (at) {
      if (types.isProxy(at) && !this._ownProxies.has(at)) return true;
      at = Object.getPrototypeOf(at) as object | null;
    }
    return false;
  }

  /** What `import.meta.resolve` answers a page: the specifier as the
   *  import map has it, or a `TypeError`'s message after a U+0002, which
   *  the page's function throws in its own realm. */
  private _resolveForPage(specifier: string, base: string): string {
    try {
      return resolveSpecifier(specifier, base, this._importMap, this._resolved);
    } catch (error) {
      return `\u0002${messageOf(error as Error)}`;
    }
  }

  /**
   * A `<script type="importmap">`'s JSON (HTML 8.1.5.6), its URLs against
   * `base`: what a bare specifier, `react`, resolves to from then on. A
   * second map's imports go under the first's, which keeps every key it
   * has, as HTML merges them; one that is not JSON is reported and left.
   */
  importMap(json: string, base: string): void {
    let raw: { imports?: unknown; scopes?: unknown };
    try {
      raw = JSON.parse(json) as typeof raw;
    } catch (error) {
      // reported in the page as the parse's `SyntaxError` (HTML 8.1.5.5,
      // "register an import map": the result's error to rethrow)
      this._fault(
        this._pageError(
          `Failed to parse import map: ${messageOf(error as Error)}`,
          'SyntaxError',
        ),
      );
      return;
    }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      this._fault(
        this._pageError(
          'Failed to parse import map: the top-level value needs to be a JSON object.',
        ),
      );
      return;
    }
    const imports = specifierMap(raw?.imports, base);
    const scopes = new Map<string, SpecifierMap>();
    if (raw?.scopes && typeof raw.scopes === 'object') {
      for (const [scope, map] of Object.entries(raw.scopes)) {
        // a scope's key is a URL against the map's base, a bare one as
        // much as `/scope/` (HTML 8.1.5.6, "sort and normalize scopes")
        let prefix: string;
        try {
          prefix = new URL(scope, base).href;
        } catch {
          continue;
        }
        scopes.delete(prefix);
        scopes.set(prefix, specifierMap(map, base));
      }
    }
    this._mergeImportMap({
      imports,
      scopes: [...scopes].sort((a, b) => b[0].length - a[0].length),
    });
  }

  /**
   * A new import map merged into the one the document has (HTML 8.1.5.6,
   * "merge existing and new import maps"): a rule that would change what a
   * specifier already resolved to is dropped, and so is one for a key the
   * old map has, which keeps its own.
   */
  private _mergeImportMap(next: ImportMap): void {
    const resolved = this._resolved;
    const was = (this._importMap ??= { imports: [], scopes: [] });
    for (const [prefix, imports] of next.scopes) {
      let kept = imports.filter(
        ([key]) =>
          !resolved.some(
            (record) =>
              (record.base === prefix ||
                (prefix.endsWith('/') && record.base.startsWith(prefix))) &&
              keyReaches(key, record.specifier),
          ),
      );
      const old = was.scopes.find(([scope]) => scope === prefix);
      if (old) {
        const has = new Set(old[1].map(([key]) => key));
        kept = kept.filter(([key]) => !has.has(key));
        old[1].push(...kept);
        old[1].sort((a, b) => b[0].length - a[0].length);
      } else {
        was.scopes.push([prefix, kept]);
      }
    }
    was.scopes.sort((a, b) => b[0].length - a[0].length);
    const has = new Set(was.imports.map(([key]) => key));
    for (const entry of next.imports) {
      const [key] = entry;
      if (has.has(key)) continue;
      if (resolved.some((record) => keyReaches(key, record.specifier)))
        continue;
      was.imports.push(entry);
    }
    was.imports.sort((a, b) => b[0].length - a[0].length);
  }

  /**
   * A page's classic script, run as HTML runs one (8.1.4.5): a script of
   * its own, compiled into the context, so its top-level declarations are
   * the global's — a `'use strict'` script's functions and `var`s, and any
   * script's `let`, `const` and `class`, which the next script reads. Run
   * through the facade's indirect `eval`, every one of those stayed in the
   * `eval`, and WPT's `computed-testcommon.js`, strict, defined nothing.
   * `currentScript` is the element with `script`'s id (0 for none) through
   * the microtasks it queued, which run as it ends. Whether it ran to its
   * end; what it threw, or why it did not parse, is reported in the page.
   */
  exec(
    code: string,
    url: string,
    script: number,
    muted = false,
    /** Where its text starts in the document that holds it, a line and a
     *  column from 1 each: an inline script's, whose frames are numbered
     *  from there. */
    at: { line: number; column: number } | null = null,
    /** A worker's own script, whose parse error is its `Worker`'s plain
     *  `error` and reported nowhere here (HTML 10.2.4, "run a worker"). */
    unparsed?: () => void,
    /** Its base URL (HTML 8.1.3.3, "create a classic script") and its
     *  fetch options: an inline one's document's base as it was prepared,
     *  and one from a file its response's URL. One whose errors are muted
     *  has `about:blank`, which nothing relative resolves against. Absent,
     *  the document's base now, and no options. */
    from?: ModuleReferrer,
  ): boolean {
    if (this._broken || this._disposed) return false;
    if (this._held) {
      this._held.push(
        () => void this.exec(code, url, script, muted, at, unparsed, from),
      );
      return false;
    }
    // inside another script, which put this one in (`_prepareScript`)
    // and where it starts, which is all that is known of where it threw a
    // value with no stack: the runtime says no more of a `throw 1`
    this.call('__exec', [
      script,
      this._depth > 0,
      muted,
      String(url),
      at?.line ?? 1,
      at?.column ?? 1,
    ]);
    const began =
      !this._depth && this._options.notesRuns?.() ? taskClock.now() : 0;
    let compiled: VmScript | null = null;
    try {
      compiled = new vm.Script(code, {
        // as the facade's stack reader finds a frame's file
        filename: String(url).replace(/\s/g, '%20'),
        ...(at && { lineOffset: at.line - 1, columnOffset: at.column - 1 }),
        importModuleDynamically: this._importer as never,
      });
      if (from) {
        const referrer = muted ? { ...from, url: 'about:blank' } : from;
        this._classic.set(compiled, referrer);
        this._noteScript(String(url).replace(/\s/g, '%20'), at, referrer);
      }
    } catch (error) {
      // the runtime's `SyntaxError`, the host's, made the page's own, at
      // the script's URL and the line it failed at, which its error event
      // reads (HTML 8.1.4.6)
      if (unparsed) unparsed();
      else if (muted) this._mutedFault(error);
      else {
        this._fault(
          !isHostError(error)
            ? error
            : error.name === 'SyntaxError'
              ? this._syntaxErrorAt(error)
              : this._pageError(messageOf(error)),
        );
      }
    }
    let ran = false;
    if (compiled) {
      const mark = this._enter();
      const entered = began ? taskClock.now() : 0;
      if (muted) this._noteMuted(url);
      if (muted) quiet(true);
      const outer = this.scriptUrl;
      this.scriptUrl = String(url);
      try {
        // what it completes with is the page's, and never read
        compiled.runInContext(this._context, {
          timeout: this._ceiling,
          ...UNDECORATED,
        });
        ran = true;
      } catch (error) {
        // the page's own exception, or the timeout: told apart and reported
        // without reading the page's object (`_fault`)
        if (muted) this._mutedFault(error);
        else this._fault(error);
      } finally {
        this.scriptUrl = outer;
        if (!mark.depth && this._options.notesRuns?.()) {
          // how long another origin's script took to compile is not told
          const from = began || this._taskFrom;
          const compiled = muted ? from : entered || from;
          this._options.ran?.(false, url, from, compiled);
        }
        this._leave(mark);
        if (muted) quiet(false);
      }
    }
    this.call('__ranScript', null);
    return ran;
  }

  /**
   * A worker's `importScripts` script, run as HTML runs one with "rethrow
   * errors" (10.3.4): a script of its own, as `exec` runs one, so its
   * declarations are the global's, from inside the page's call. What it
   * throws, or why it did not parse, is left at `__thrown` for the facade to
   * throw on to its caller, and never read here. Run through an indirect
   * `eval`, a `'use strict'` script's functions stayed in the `eval`, and
   * every worker variant of WPT's IndexedDB tests found none of the helpers
   * it imported. The context runs its microtasks as the script ends
   * (`microtaskMode: 'afterEvaluate'`), which HTML would leave for the end
   * of the task; a worker imports its scripts first, as a rule, with none
   * waiting. The outer call's timeout covers it.
   */
  runNested(
    code: string,
    url: string,
    muted = false,
    /** What `initiatorAt` answered for the script it is run as, whose base
     *  URL and fetch options are its own: a string a page handed a timer. */
    initiator = 0,
  ): 'ran' | 'threw' | 'muted' | null {
    if (this._broken || this._disposed) return null;
    const context = this._context as Record<string, unknown>;
    // what another origin's script threw is its own, and its text with it:
    // the caller throws a `NetworkError` of its own where it is called
    // (HTML 8.1.4.6, "rethrow errors" with muted errors)
    const thrown = (error: unknown): unknown => error;
    let compiled: VmScript;
    try {
      compiled = new vm.Script(code, {
        // a string's is at no file of the page's, as an `eval`'s is
        filename: initiator ? '<anonymous>' : String(url).replace(/\s/g, '%20'),
        importModuleDynamically: this._importer as never,
      });
      // its base URL its own, as a script from a file's is
      const as = initiator ? this._initiators[initiator - 1] : undefined;
      this._classic.set(
        compiled,
        !as
          ? { url: muted ? 'about:blank' : url, options: null }
          : 'identifier' in as
            ? this._referrerOf(as)
            : as,
      );
    } catch (error) {
      if (muted) return 'muted';
      context.__thrown = thrown(
        !isHostError(error)
          ? error
          : error.name === 'SyntaxError'
            ? this._syntaxErrorAt(error)
            : this._pageError(messageOf(error)),
      );
      return 'threw';
    }
    const initiating = this._initiating;
    if (initiator) this._initiating = initiator;
    if (muted) this._noteMuted(url);
    if (muted) quiet(true);
    try {
      compiled.runInContext(this._context, UNDECORATED);
      return 'ran';
    } catch (error) {
      if (muted) return 'muted';
      // the page's own exception, handed back unread
      context.__thrown = thrown(
        isHostError(error) ? this._pageError(messageOf(error)) : error,
      );
      return 'threw';
    } finally {
      this._initiating = initiating;
      if (muted) quiet(false);
    }
  }

  /** Run an entry of the facade's with its input, and answer what it
   *  answered: a primitive, or undefined where it was stopped or failed. */
  call(name: string, input: unknown, bare = false): Primitive {
    if (this._broken || this._disposed) return undefined;
    if (this._held) {
      this._hold(name, input, () => void this.call(name, input));
      return undefined;
    }
    // A task, and the drain pass after it, under one watchdog (`_underOne`):
    // the runtime starts and joins a thread for each `timeout`, some 55 µs on
    // a Mac where an entry with none is 0.3, and a page with a frame of its
    // own origin entered each realm three times over after every task.
    // NewsSite-Next made 17,562 of them in ten iterations, some 70 ms of its
    // 569 an iteration.
    if (!bare && !ScriptEngine._batching && !ScriptEngine._entered.length) {
      let out: Primitive;
      ScriptEngine._underOne(this._turnCeiling(), () => {
        out = this._run(name, input, false);
      });
      return out;
    }
    return this._run(name, input, bare);
  }

  /**
   * HTML's microtask checkpoint after a callback of the page's returns to a
   * task of the host's (8.1.4.4, "clean up after running script"), asked by
   * the facade from inside that task's entry (`dispatchTask`). The context
   * runs its microtasks as every script run in it ends, so `__drain`, run as
   * one from in here, is the checkpoint. Not where that entry is inside
   * another, of this realm or of any: a `focus()` telling its `focusin` has
   * the page's code under it still.
   */
  checkpoint(): void {
    if (this._depth === 1 && ScriptEngine._entered.length === 1) {
      this.call('__drain', null);
    }
  }

  /** How long a turn of host work may run under one watchdog: a task's
   *  ceiling, and a page's time past it, in which another task of the turn
   *  may start with none of its own (`_run`). */
  private _turnCeiling(): number {
    return this._ceiling + this._options.timeout;
  }

  /** `call` of an entry under whatever watchdog is outside it, or its own. */
  private _run(name: string, input: unknown, bare: boolean): Primitive {
    try {
      (this._context as Record<string, unknown>).__in = JSON.stringify(input);
    } catch {
      // the page made the slot read-only: it has stopped listening
      this._broken = true;
      this._options.log('error', 'The page broke its script engine.');
      return undefined;
    }
    // An entry the host makes from inside one of this realm's (a `focus()`
    // telling `focusin`, an op that dispatches an event) is a call and no
    // script of its own: under `microtaskMode: 'afterEvaluate'`, Node runs
    // the context's microtasks as every `runInContext` returns, however
    // deep, so a nested one ran the page's microtasks with its script still
    // on the stack, where HTML runs none until the stack is empty (8.1.4.4,
    // "clean up after running script"). The custom element backup queue is
    // one, and an element's `connectedCallback` ran in the middle of its
    // own constructor: Speedometer's TodoMVC web components app, whose
    // topbar focuses its input as it is connected. The outer entry's
    // timeout covers it. `__drain` is there to run them, so it never is.
    const nested = this._depth > 0 && name !== '__drain';
    // An entry made while another realm's is running is under that one's
    // watchdog, and starts none of its own: Speedometer's runner dispatches
    // every click and key into the TodoMVC frame's realm from inside its own
    // entry, 2,500 of them in three iterations of one app.
    // and one made inside a turn under one watchdog starts none of its own,
    // while the turn has a task's ceiling of it left: a turn of many tasks
    // gives the late ones their own, so each still runs a ceiling at least
    const under =
      ScriptEngine._entered.length > 0 ||
      ((bare || ScriptEngine._batching) &&
        ScriptEngine._watchdogEnd - taskClock.now() >= this._ceiling);
    const mark = this._enter();
    // where the watchdog outside stops it, no `finally` here runs: the entry
    // that one is in puts it back as it leaves (`_leave`)
    if (under) ScriptEngine._bare.push({ realm: this, mark });
    try {
      if (!under && !nested) watchdogs += 1;
      const out = nested
        ? this._entryFunction(name)()
        : this._entry(name).runInContext(
            this._context,
            under ? UNDECORATED : { timeout: this._ceiling, ...UNDECORATED },
          );
      // Only a primitive comes back. An entry answers one by design; a
      // function or object is a page value the host has no business
      // holding, so it is dropped, the mirror of the bridge's own guard.
      const kind = typeof out;
      return out === null ||
        kind === 'string' ||
        kind === 'number' ||
        kind === 'boolean' ||
        kind === 'undefined'
        ? (out as Primitive)
        : undefined;
    } catch (error) {
      // Node makes the timeout's error in the context's realm, so it is no
      // `instanceof Error` here, and Bun in the host's; its `code` says
      // which it is on both. Nothing of the page's is thrown out of an
      // entry — the facade reports what a page throws — so it is Node's.
      let code: unknown;
      try {
        code = (error as { code?: unknown } | null)?.code;
      } catch {}
      if (code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        this._cut();
      } else {
        this._options.log(
          'error',
          `The page's script engine failed in ${name}.`,
        );
      }
      return undefined;
    } finally {
      if (under) ScriptEngine._bare.pop();
      this._leave(mark);
      if (!this._depth && !this._disposed) this._options.settled();
    }
  }

  /** The entries under way that run under a watchdog outside them (`call`),
   *  innermost last, with what they began with. */
  private static _bare: { realm: ScriptEngine; mark: EntryMark }[] = [];

  /** The engines entered, outermost first, of every realm in the process:
   *  one realm's code that calls into another's objects enters nothing of
   *  that one's, so the last is the realm whose code is running. */
  private static _entered: ScriptEngine[] = [];

  /** The realm whose code is running now (HTML's incumbent realm, as near
   *  as entries tell it): the engine entered last, or null outside every
   *  entry. What a document of one realm asks of another's — a frame sent
   *  somewhere through its `location` — is that realm's to have asked. */
  static get incumbent(): ScriptEngine | null {
    const last = ScriptEngine._entered.length - 1;
    const backup = ScriptEngine._backup;
    if (backup && backup.depth === last) {
      const realm = backup.realm.deref();
      if (realm && !realm._disposed) return realm;
    }
    return ScriptEngine._entered[last] ?? null;
  }

  /** The realm that added the listener now running, where nothing of that is
   *  a script (HTML's backup incumbent settings object), for the entry it
   *  runs in alone. */
  private static _backup: {
    realm: WeakRef<ScriptEngine>;
    depth: number;
  } | null = null;
  /** The realms that added such a listener to another's target, by number. */
  private static _adders: (WeakRef<ScriptEngine> | undefined)[] = [];
  private _adder = 0;

  /** `incumbentRealm`: a number for the realm whose code is running where
   *  that is another than this, else 0; or, given one, that realm made the
   *  incumbent of this entry, and with 0 no longer. */
  incumbentRealm(number?: number): number {
    const last = ScriptEngine._entered.length - 1;
    if (number !== undefined) {
      const realm = ScriptEngine._adders[number - 1];
      // one whose global this realm was handed and no other, whatever number
      // the page came to say: who a message is from goes by it
      const linked = realm && this._realms.has(realm.deref()!);
      ScriptEngine._backup = linked ? { realm, depth: last } : null;
      return 0;
    }
    const by = ScriptEngine.incumbent;
    if (!by || by === this) return 0;
    if (!by._adder) {
      ScriptEngine._adders.push(new WeakRef(by));
      by._adder = ScriptEngine._adders.length;
    }
    return by._adder;
  }

  /** The classic script running at its top level, by its URL (`exec`). */
  scriptUrl: string | null = null;

  /** Whether the page's code is running: an entry under way, inside which
   *  the host is in one of its ops, or in what the page called. */
  get running(): boolean {
    return this._depth > 0;
  }

  /**
   * The document is no longer fully active — kept in a back-forward cache
   * (HTML 7.4.1, "bfcache") — and nothing of the page's runs until `thaw`:
   * no task, no timer, no message, no script. The context runs only as the
   * host enters it (`microtaskMode`), so holding what the host asks holds
   * the whole realm. What it asks meanwhile waits, in order, and answers
   * nothing; a timer that fires again, or a rendering step, waits once
   * (`HELD_ONCE`), as a frozen page's interval runs once when it is shown
   * again.
   */
  freeze(): void {
    if (this._broken || this._disposed) return;
    this._held ??= [];
  }

  /** Told as the engine thaws, before anything it held runs: what the
   *  host stopped with the document goes on (`DomHost.resumeTimers`). */
  onThaw: (() => void) | null = null;

  /** Whether the document is frozen (`freeze`). */
  get frozen(): boolean {
    return this._held !== null;
  }

  /**
   * The document is fully active again: `first` runs before anything that
   * waited — the entry that tells the page it is shown again — and then
   * what the host asked while it was frozen, in the order it asked.
   */
  thaw(first?: () => void): void {
    const held = this._held;
    if (!held) return;
    this._held = null;
    this._heldKeys.clear();
    this.onThaw?.();
    first?.();
    for (let i = 0; i < held.length; i++) {
      if (this._broken || this._disposed) return;
      // frozen again by what ran: the rest waits for the next thaw
      if (this._held) {
        (this._held as (() => void)[]).push(...held.slice(i));
        return;
      }
      held[i]();
    }
  }

  /** An entry asked while frozen, held to run as it thaws. */
  private _hold(name: string, input: unknown, run: () => void): void {
    if (HELD_ONCE.has(name)) {
      let key = name;
      try {
        key += JSON.stringify(input);
      } catch {}
      if (this._heldKeys.has(key)) return;
      this._heldKeys.add(key);
    }
    this._held!.push(run);
    if (this._held!.length === HELD_MAX) this._options.overflow?.();
  }

  /**
   * The bridge the facade is handed: the host's, on the page's clock. The
   * runtime's watchdog counts the whole of an entry, and nothing pauses it:
   * an op that forces a layout of a heavy document — 2.4 s of a webmail
   * page's on a Mac — ran the page past its time inside the layout, which
   * was stopped half way, every `finally` under it skipped, and the
   * page's script with it, over and over as the page loaded. So the
   * watchdog is set at `CEILING` times the page's time, and the page's
   * own is counted here, the host's time in each op left out. An op asked
   * once the page has run past it is refused, and the page's code is
   * thrown a `TimeoutError` there, which stops a runaway that touches the
   * document as the watchdog used to; one that touches nothing runs into
   * the ceiling. And no op is begun so near the ceiling that one as long
   * as the page's time could be cut by it: what a cut leaves half made is
   * the host's to make again (`interruptedSince`), and a refusal leaves
   * nothing half made. The ops the facade asks for itself and reads no
   * error from (`UNREFUSED`) are never refused. Outside a task — a
   * callback the runtime runs on its own — nothing is counted.
   */
  private _bridge(bridge: Bridge): Bridge {
    return (op, a, b, c, d) => {
      // the scheduling state's, which are never refused: what the page's
      // realm knows the state it runs with by, or 0, and its own to set
      if (op === 'scheduling') {
        if (!schedulingStore) return null;
        return this._stored()[0];
      }
      if (op === 'enterScheduling') {
        this._store(Number(a) || 0, this.interaction());
        return null;
      }
      // and the user's interaction its code runs for, beside it
      // (`soft-navigation.ts`)
      if (op === 'interaction') return this.interaction();
      if (op === 'enterInteraction') {
        this._store(this._stored()[0], Number(a) || 0);
        return null;
      }
      if (op === 'memory') return this._sharedMemory(a, b, c);
      if (!this._depth) return bridge(op, a, b, c, d);
      const was = this._stretch(false);
      if (this._spent() && !UNREFUSED.has(op)) {
        this._stretch(was);
        return REFUSED;
      }
      this._ops += 1;
      try {
        return bridge(op, a, b, c, d);
      } finally {
        this._ops -= 1;
        this._stretch(was);
      }
    };
  }

  /**
   * The realm's shared memory (`shared-memory.ts`), the one op that takes an
   * object and answers one: `copy` a value of this realm's or a linked one's,
   * `leave` it for the realm a message is read in and answer its token,
   * `collect` what a message's token names, and the `buffer` of a shared
   * `WebAssembly.Memory`. What it answers was made in the
   * realm's context and is no object of the host's; what it takes is looked
   * at by the runtime's own tests alone, and its message by none of a page's
   * code. Nothing for a realm that shares no memory, whatever it asks.
   */
  private _sharedMemory(
    what: Primitive,
    value: unknown,
    flag: Primitive,
  ): Primitive {
    const cluster = this._options.sharedMemory?.() ?? null;
    if (what === 'collect') {
      const left = collect(String(value), cluster);
      if (!left) return null;
      this._memory ??= new RealmMemory(this._context);
      return this._memory.again(left, String(flag).includes('m')) as Primitive;
    }
    if (cluster === null) return null;
    this._memory ??= new RealmMemory(this._context);
    if (what === 'buffer') return this._memory.bufferOf(value) as Primitive;
    // a new object of this realm's either way, so what is left for another
    // is one the page has no hold on
    const again = this._memory.again(value, String(flag).includes('m'));
    if (what === 'copy' || !again) return again as Primitive;
    return leave(value as object, cluster, String(flag).includes('k'));
  }
  private _memory: RealmMemory | null = null;

  /** How long the task under way may still wait on an op: the watchdog
   *  counts the wait and cannot be paused, and a little past this the page's
   *  next op is refused (`_spent`), so a wait that ends here leaves the page
   *  able to hear of it and go on. */
  get waitLeft(): number {
    const end = this._ceiling - this._options.timeout * 1.25;
    return end - (taskClock.now() - this._taskFrom);
  }

  /** Whose time it is from now, the page's or the host's; what it was. */
  private _stretch(page: boolean): boolean {
    const now = taskClock.now();
    if (this._inPage) this._pageUsed += now - this._since;
    this._since = now;
    const was = this._inPage;
    this._inPage = page;
    return was;
  }

  /** Whether the task has spent its time (`_bridge`): the page's own code
   *  past the timeout, or the task near enough the ceiling that an op as
   *  long as the timeout would be cut by it. Told once a task. */
  private _spent(): boolean {
    if (this._stopped) return true;
    const timeout = this._options.timeout;
    if (
      this._pageUsed <= timeout &&
      this._since - this._taskFrom <= this._ceiling - timeout
    ) {
      return false;
    }
    this._stopped = true;
    this._options.onTimeout();
    return true;
  }

  /** An entry ran into the ceiling and was stopped: told, unless the task
   *  was told already that it ran past its time (`_spent`). */
  private _cut(): void {
    this._timedOut = true;
    if (!this._stopped) this._options.onTimeout();
    this._stopped = true;
  }

  /** An entry begins: the outermost one is a task (`entered`), whose clock
   *  starts. What it answers is what `_leave` puts back. */
  private _enter(): EntryMark {
    const mark = {
      depth: this._depth,
      ops: this._ops,
      page: this._inPage,
      entered: ScriptEngine._entered.length,
      bare: ScriptEngine._bare.length,
    };
    ScriptEngine._entered.push(this);
    if (this._depth++ === 0) {
      // a task begins with no scheduling state: what the host armed while a
      // scheduled task ran — a timer, a request — kept the state the
      // runtime had then, and its task is no descendant of that one's
      if (this._scheduling && schedulingStore?.getStore() !== undefined) {
        schedulingStore.enterWith(undefined);
      }
      if (this.nextInteraction) this._store(0, this.nextInteraction);
      this.nextInteraction = 0;
      this._options.entered?.();
      this._taskFrom = this._since = taskClock.now();
      this._pageUsed = 0;
      this._inPage = true;
      this._stopped = false;
    } else this._stretch(true);
    return mark;
  }

  /** An entry ends, and what it began with is put back: where the runtime's
   *  watchdog cut it, the ops and the entries under it never returned, and
   *  ran none of their `finally`s. An op that never returned was stopped
   *  half way through what it did (`interruptedSince`). */
  private _leave(mark: EntryMark): void {
    // what ran under this entry's watchdog with none of its own and never
    // came back, stopped by it: put back, and cut, as its own would have
    // cut it
    while (ScriptEngine._bare.length > mark.bare) {
      const stopped = ScriptEngine._bare.pop()!;
      stopped.realm._leave(stopped.mark);
      stopped.realm._cut();
      if (!stopped.realm._depth && !stopped.realm._disposed) {
        stopped.realm._options.settled();
      }
    }
    if (this._ops > mark.ops) this._interrupted = true;
    this._ops = mark.ops;
    this._depth = mark.depth;
    ScriptEngine._entered.length = mark.entered;
    if (this._depth) this._stretch(mark.page);
    else {
      this._inPage = false;
      const took = taskClock.now() - this._taskFrom;
      this._busy += took;
      this._options.left?.(this._taskFrom, took);
      // any entry's, a script's as much as a task's: a popup's inline script
      // resolves its opener's promise as readily as a listener does
      if (
        this._realms.size > 1 &&
        !ScriptEngine._drainingRealms &&
        !this._disposed
      ) {
        // in a turn under one watchdog, at the turn's end and under it
        // (`_underOne`): HTML's checkpoint after a task runs every realm's
        // jobs before the next task, which a pass a host microtask later let
        // host work come between
        if (ScriptEngine._batching) ScriptEngine._owedDrains.add(this._realms);
        else this._drainRealms();
      }
    }
  }

  /** How long the page's tasks have taken, in ms, what they asked of the
   *  host included (`HtmlViewNode.viewportHeld`). */
  get busy(): number {
    return this._busy;
  }

  /**
   * This realm's global, for another page realm of the same page to reach
   * it as a browser's same-origin frames reach each other's windows
   * (`link`). A page's object, never handed to anything of the host's.
   */
  get global(): object {
    return this._global;
  }

  /**
   * Join this realm and another page realm, a frame's and the page it is
   * in. Of one origin-domain, each is handed the other's global through a
   * data slot, as a same-origin frame reaches its parent. Of two
   * (`crossOrigin`, which the host decides), neither is handed anything:
   * each has the other by a number, and what crosses origins goes through
   * the host (`post`, `wire` in `./popups.ts`). The facade runs in the
   * page's realm, where a page can replace what it calls, so a global it was
   * handed is a global the page has. Told through an entry (`__linkFrame`,
   * `__linkParent`) to make the window that stands for it there. Nothing of
   * the host's is handed to either. `again` where the two were linked
   * already and a `document.domain` set changed which they are of
   * (`relinkFrames`): what was handed is the page's for good, as it is in a
   * browser, and what changes is what each window reaches from then on.
   */
  link(
    frame: ScriptEngine,
    frameId: number,
    crossOrigin = false,
    again = false,
    /** The frame's element is in a document of this realm's that a frame
     *  shows, not in its own, so that document's window is the frame's
     *  parent (`__linkParent`). */
    nested = false,
  ): void {
    if (this._broken || this._disposed) return;
    if (crossOrigin) {
      this.call('__linkFrame', [frameId, true, again]);
      frame.call('__linkParent', [frameId, true, nested]);
      return;
    }
    const into = (engine: ScriptEngine, value: object): void => {
      (engine._context as Record<string, unknown>).__handed = value;
    };
    into(this, frame._global);
    this.call('__linkFrame', [frameId, false, again]);
    into(frame, this._global);
    frame.call('__linkParent', [frameId, false]);
    this.reached(frame);
  }

  /**
   * Tell a frame's realm the top of its frames, where it reaches it past a
   * parent of another origin's (`ScriptRunner.linkTop`): of one
   * origin-domain, handed its global, as `link` hands a parent's; of two,
   * nothing, and a message goes through the host. `number` is what the top
   * calls this realm, and `under` says the parent is the top's own frame.
   */
  linkTop(
    top: ScriptEngine,
    same: boolean,
    number: number,
    under: boolean,
  ): void {
    if (this._broken || this._disposed || top._disposed) return;
    if (same) {
      (this._context as Record<string, unknown>).__handed = top._global;
      top.reached(this);
    }
    this.call('__linkTop', [same, number, under]);
  }

  /** Hand this realm another's global (`__handed`): a frame beside its own,
   *  behind a parent of another origin's, of one origin-domain with it
   *  (`siblingGlobal`). */
  handOver(other: ScriptEngine): boolean {
    if (this._broken || this._disposed || other._disposed) return false;
    (this._context as Record<string, unknown>).__handed = other._global;
    other.reached(this);
    return true;
  }

  /** A frame's realm is gone, or has gone on to another document: the
   *  page's window for it stands for nothing of it any more. */
  unlink(frameId: number): void {
    this.call('__unlinkFrame', [frameId]);
  }

  /** Reach another window's realm of this one's group and origin
   *  (`./popups.ts`, which decides that): handed its global, as a frame's
   *  parent is, under its window's number. */
  linkWindow(id: number, other: ScriptEngine): void {
    if (this._broken || this._disposed || other._disposed) return;
    (this._context as Record<string, unknown>).__handed = other._global;
    this.call('__linkWindow', [id]);
  }

  /** That window's document has gone, and it may be for good. */
  unlinkWindow(id: number, discarded: boolean): void {
    this.call('__unlinkWindow', [id, discarded]);
  }

  /** This realm's document came after `was`, the `about:blank` its window
   *  opened with, of its origin: what a page put on that window is this
   *  window's, and whoever reached that window holds what this one resolves. */
  reuseWindow(was: ScriptEngine): void {
    if (this._broken || this._disposed || was._disposed) return;
    (this._context as Record<string, unknown>).__handed = was._global;
    this.call('__reuseWindow', null);
    this.reached(was);
  }

  /**
   * The realms that can hold each other's promises, itself among them, shared
   * as they join. A promise of one with a reaction of another's queues its
   * job in the other's queue (`then` goes by the handler's realm), and each
   * queue runs only as the host enters its realm (`microtaskMode`), so
   * `frame.contentWindow.fetch().then()` in a page, settled in the frame, and
   * `await new Promise((go) => (popup.onload = go))` went on only when a
   * timer of the page's happened to enter it.
   */
  private _realms = new Set<ScriptEngine>([this]);
  private _realmsOwed = false;
  /** Whether the realms are being entered for that, which those entries do
   *  not ask for again. */
  private static _drainingRealms = false;

  /** A script of this realm reached another's, a frame's as it is linked and
   *  a window's as a proxy is first read through (`windowReached`), and from
   *  now on either may hold what the other's task resolves. Noted then, and
   *  not as windows are linked: a page with many windows that it never
   *  touches would otherwise run them all after every task. */
  reached(other: ScriptEngine): void {
    if (other._realms === this._realms) return;
    for (const realm of other._realms) {
      this._realms.add(realm);
      realm._realms = this._realms;
    }
  }

  /** Enter each of the realms an entry may have left a job in, a host
   *  microtask on: what an entry outside a turn left (a script's, a
   *  module's), which no turn's end drains (`_underOne`). */
  private _drainRealms(): void {
    if (this._realmsOwed) return;
    this._realmsOwed = true;
    void Promise.resolve().then(() => {
      this._realmsOwed = false;
      if (this._disposed) return;
      ScriptEngine._owedDrains.add(this._realms);
      ScriptEngine._underOne(this._turnCeiling(), () => {});
    });
  }

  /** Whether host work is running under one watchdog (`_underOne`), which
   *  every entry it makes runs under. */
  private static _batching = false;

  /** When the watchdog of the turn under way stops it, by `taskClock`. */
  private static _watchdogEnd = 0;

  /** The realm sets a task of the turn under way left jobs in, drained at
   *  the turn's end (`_leave`). */
  private static _owedDrains = new Set<Set<ScriptEngine>>();

  /**
   * Run host work that makes a run of entries — the timers due together,
   * the events one input dispatches, the `load` of each sheet a restyle
   * applied — under one watchdog, each entry a task of its own with none of
   * its own watchdog (`call`'s `under`). Where the watchdog stops one, the
   * host work around it is stopped too, through no `finally` of its own,
   * and what it stopped is put back and cut. Run as it is where a turn or an
   * entry is under way already, whose watchdog it is under.
   */
  batched(fn: () => void): void {
    if (
      this._disposed ||
      ScriptEngine._batching ||
      ScriptEngine._entered.length > 0
    ) {
      fn();
      return;
    }
    ScriptEngine._underOne(this._turnCeiling(), fn);
  }

  /** `fn`, and the realms its tasks left jobs in drained `REALM_TURNS`
   *  times over, under one watchdog of `timeout` ms (`underWatchdog`). */
  private static _underOne(timeout: number, fn: () => void): void {
    const from = ScriptEngine._bare.length;
    ScriptEngine._batching = true;
    ScriptEngine._watchdogEnd = taskClock.now() + timeout;
    try {
      underWatchdog(() => {
        fn();
        ScriptEngine._drainOwed();
      }, timeout);
    } catch (error) {
      if (ownData(error, 'code') !== TIMEOUT) throw error;
      // stopped where no entry outside it puts back what it stopped
      while (ScriptEngine._bare.length > from) {
        const stopped = ScriptEngine._bare.pop()!;
        stopped.realm._leave(stopped.mark);
        stopped.realm._cut();
        if (!stopped.realm._depth && !stopped.realm._disposed) {
          stopped.realm._options.settled();
        }
      }
      // and what was owed waits for the next entry of its realms
      ScriptEngine._drainingRealms = false;
      ScriptEngine._owedDrains.clear();
    } finally {
      ScriptEngine._batching = false;
      ScriptEngine._watchdogEnd = 0;
    }
  }

  /**
   * What the tasks of the turn under way owe the realms they reached,
   * drained now, under the turn's watchdog, where the host is about to run
   * the next of them: HTML's checkpoint after each task, which same-origin
   * windows share, comes before it. Drained at the turn's end alone, two
   * timers due together ran with the drain after both, so an opener
   * awaiting a popup's `hashchange` went on only once the popup's next
   * traversal had run too (WPT's `navigate-history-traversal-during-
   * onnavigate`, under load).
   */
  drainOwed(): void {
    if (
      ScriptEngine._batching &&
      !ScriptEngine._drainingRealms &&
      ScriptEngine._owedDrains.size
    ) {
      ScriptEngine._drainOwed();
    }
  }

  /** The drain passes the turn under way owes (`_owedDrains`), each realm
   *  `REALM_TURNS` times, since a job of one can queue another's. */
  private static _drainOwed(): void {
    ScriptEngine._drainingRealms = true;
    for (const realms of ScriptEngine._owedDrains) {
      ScriptEngine._owedDrains.delete(realms);
      for (let turn = 0; turn < REALM_TURNS; turn += 1) {
        for (const realm of realms) {
          if (!realm._disposed && !realm.running) {
            realm.call('__drain', null, true);
          }
        }
      }
    }
    ScriptEngine._drainingRealms = false;
  }

  /** A promise of the page's rejected and nothing caught it: told in the
   *  page, as `unhandledrejection`, and reported there with its reason, as
   *  a browser reports one — read by the page, under the timeout, since the
   *  reason is the page's object (`__thrown`). */
  rejected(reason: unknown, promise: unknown): void {
    if (this._broken || this._disposed) return;
    // told in a task queued as the checkpoint ends, so what the page queued
    // before it runs first and may handle the promise, which then is told
    // of nothing (HTML 8.1.6.3, "notify about rejected promises")
    // Each in one of its own: told with those of an earlier checkpoint still
    // waiting, one went ahead of what its own task had queued before it
    const told: [unknown, unknown, number] = [
      promise,
      reason,
      ++this._rejectionCount,
    ];
    this._rejections.push(told);
    this._options.rejected?.(told[2]);
    setTimeout(() => {
      const at = this._rejections.indexOf(told);
      if (at < 0) return;
      this._rejections.splice(at, 1);
      this._tellRejected(reason, promise);
    }, 0);
  }

  /** How many rejections there have been, which a timer notes as it is
   *  armed (`tellRejections`). */
  rejections(): number {
    return this._rejectionCount;
  }

  private _rejectionCount = 0;

  /** The page told now of the rejections among the first `upTo` that wait
   *  to be told, ahead of a task queued after them; false where none do. */
  tellRejections(upTo: number): boolean {
    let any = false;
    while (this._rejections.length && this._rejections[0][2] <= upTo) {
      const [promise, reason] = this._rejections.shift()!;
      any = true;
      this._tellRejected(reason, promise);
    }
    return any;
  }

  /** Whether a script whose errors are muted has run in the realm: what it
   *  left there is not told by name (`scriptRan`). */
  ranMuted(): boolean {
    return this._ranMuted;
  }
  private _ranMuted = false;
  /** The names such scripts were compiled under (`RealmProfiler`). */
  private readonly _mutedScripts = new Set<string>();
  private _noteMuted(url: string): void {
    this._ranMuted = true;
    this._mutedScripts.add(String(url).replace(/\s/g, '%20'));
  }

  /** A sampler of the realm's own functions, which a page's `Profiler` is;
   *  null where there can be none. */
  profiler(
    interval: number,
    most: number,
    full: () => void,
  ): RealmProfiler | null {
    return RealmProfiler.start(
      {
        mark: (filename) =>
          new vm.Script('(() => {})', { filename }).runInContext(this._context),
        muted: (name) => this._mutedScripts.has(name),
        ranMuted: () => this._ranMuted,
      },
      interval,
      most,
      full,
    );
  }

  /** Whether any of the first `upTo` rejections waits to be told. */
  rejectionsOwed(upTo: number): boolean {
    return this._rejections.length > 0 && this._rejections[0][2] <= upTo;
  }

  /** Whether `then` waits for the rejections already queued to be told: a
   *  task the user agent queued after theirs. */
  afterRejections(then: () => void): boolean {
    if (!this._rejections.length) return false;
    setTimeout(then, 0);
    return true;
  }

  /** The promises rejected with no handler that the page has yet to hear of,
   *  with their reasons. */
  private readonly _rejections: [
    promise: unknown,
    reason: unknown,
    count: number,
  ][] = [];

  private _tellRejected(reason: unknown, promise: unknown): void {
    if (this._broken || this._disposed) return;
    if (this._held) {
      this._held.push(() => this._tellRejected(reason, promise));
      return;
    }
    try {
      (this._context as Record<string, unknown>).__thrown = reason;
      (this._context as Record<string, unknown>).__promise = promise;
    } catch {
      return;
    }
    // and outstanding only where it is still unhandled once the page has
    // heard (HTML 8.1.6.3, "notify about rejected promises"): the runtime
    // tells `rejectionHandled` of a promise the page's `unhandledrejection`
    // handled all the same, and the page heard `rejectionhandled` of it.
    // A handler made on it is a promise made from it, which the runtime's
    // promise hooks see; with none, every promise told is outstanding
    const watched = typeof promise === 'object' && promise ? promise : null;
    // one the page handled while it heard of another of the same batch is
    // not told (HTML 8.1.6.3, "notify about rejected promises": each is
    // skipped whose [[PromiseIsHandled]] is true by its turn), which the
    // runtime tells all the same
    if (watched && this._handledWhileTold.has(watched)) return;
    let handled = false;
    const stop =
      watched && promiseHooks
        ? promiseHooks.onInit((_made, parent) => {
            if (parent === watched) handled = true;
            else if (typeof parent === 'object' && parent) {
              this._handledWhileTold.add(parent);
            }
          })
        : null;
    try {
      this.call('__rejected', null);
    } finally {
      stop?.();
    }
    if (watched && !handled) this._outstanding.set(watched, reason);
  }

  /** The promises a handler was made on while the page heard of a rejected
   *  one (`rejected`). */
  private readonly _handledWhileTold = new WeakSet<object>();

  /** The page's promises it was told were rejected unhandled, with their
   *  reasons: HTML's outstanding rejected promises weak set. */
  private readonly _outstanding = new WeakMap<object, unknown>();

  /** One of them has a handler now: told in the page as
   *  `rejectionhandled`, in a task of its own (HTML 8.1.6.3). */
  handled(promise: object): void {
    const waiting = this._rejections.findIndex(([at]) => at === promise);
    if (waiting >= 0) {
      this._rejections.splice(waiting, 1);
      return;
    }
    if (!this._outstanding.has(promise)) return;
    const reason = this._outstanding.get(promise);
    this._outstanding.delete(promise);
    setTimeout(() => {
      if (this._broken || this._disposed) return;
      if (this._held) {
        this._held.push(() => this._tellHandled(promise, reason));
        return;
      }
      this._tellHandled(promise, reason);
    }, 0);
  }

  private _tellHandled(promise: object, reason: unknown): void {
    try {
      (this._context as Record<string, unknown>).__thrown = reason;
      (this._context as Record<string, unknown>).__promise = promise;
    } catch {
      return;
    }
    this.call('__handled', null);
  }

  /**
   * Whether an entry has timed out since this was last asked, clearing the
   * flag. The host calls it as it flushes, and repairs the tree if so:
   * V8's termination of a timed-out entry can stop a tree-moving bridge op
   * between updating a parent's `children` and the siblings' `prev`/`next`,
   * which a page then reads (`DomHost._repairTree`).
   */
  timedOutSince(): boolean {
    const was = this._timedOut;
    this._timedOut = false;
    return was;
  }

  /**
   * Whether an entry was stopped inside an op since this was last asked,
   * clearing the flag: an op asked so near the ceiling that the runtime's
   * watchdog cut it, which the page's clock keeps rare (`_bridge`) and
   * cannot keep from happening. What it was in the middle of — `<Html>`
   * styling or laying out the document — ran none of its `finally`s, and
   * the host has it made again (`HandleInternals.interrupted`).
   */
  interruptedSince(): boolean {
    const was = this._interrupted;
    this._interrupted = false;
    return was;
  }

  dispose(): void {
    this._disposed = true;
    this._held = null;
    this._memory?.dispose();
    this._memory = null;
    this._realms.delete(this);
    this._modules.clear();
    ENGINES.delete(this._promises);
    DISPOSED.add(this._promises);
  }
}

/** How much a frozen document may have waiting before it is let go
 *  (`EngineOptions.overflow`): a worker or a peer that goes on talking to a
 *  page nobody sees would otherwise grow it without end, as Chrome lets go
 *  a cached page that something keeps asking to run. */
const HELD_MAX = 4096;

/** The entries a frozen document waits for once, however often the host
 *  asked (`ScriptEngine.freeze`): each says only that something is due — a
 *  timer, by its id, the rendering steps, a scroll, the context's queue. */
const HELD_ONCE = new Set([
  '__timer',
  '__rendering',
  '__scrolled',
  '__scrollended',
  '__scrollsOwed',
  '__cssOwed',
  '__drain',
]);

/** How many turns of the host's the context is entered on after an
 *  `import()` settles (`_drainLater`). */
const DRAIN_TURNS = 4;

/** How many times linked realms are entered after an entry of one
 *  (`_drainRealms`). */
const REALM_TURNS = 3;

/** How many times the page's time a task may take at all, the host's in
 *  its ops included (`_bridge`): what bounds a runaway that touches nothing
 *  of the document, and what the ops the page asks may take. Ten seconds
 *  for a page's two, short of the fifteen a `<Frame>` pane's watchdog ends
 *  a tab after. */
const CEILING = 5;

/** What an op the page asks once its task has spent its time answers
 *  (`_bridge`): an error the facade throws as a `DOMException`. */
const REFUSED =
  '\u0001TimeoutError\u0001The script ran too long, and was stopped.';

/** The ops the facade asks for itself, through the bridge rather than
 *  through `call`, which reads no error from what they answer: a refusal
 *  would be taken for the answer (`_bridge`). */
const UNREFUSED = new Set([
  'log',
  'now',
  'timeOrigin',
  'rangeDrop',
  'iterDrop',
  'ceTake',
  'microtaskCheckpoint',
]);

/** What an entry found as it began, which it puts back as it ends. */
interface EntryMark {
  depth: number;
  ops: number;
  page: boolean;
  /** How many engines were entered (`ScriptEngine.incumbent`). */
  entered: number;
  /** How many entries ran under a watchdog outside them (`_bare`). */
  bare: number;
}

/** A blob URL, which a module may be imported from (`_blobModule`). */
const BLOB_URL = /^blob:/i;

/** The code of the error a `vm` timeout throws. */
const TIMEOUT = 'ERR_SCRIPT_EXECUTION_TIMEOUT';

/** What an errored module failed with: the runtime keeps it on the module,
 *  the same object for each graph that reaches it (`vm.Module#error`). */
function errorOf(module: PageModule): unknown {
  return module.error;
}

/** Whether a module errored by what its code threw, which is its `error`:
 *  one the timeout stopped is errored as well, with `error` null, and only
 *  its promise says it was the timeout, so a `null` is told from there — a
 *  page's `throw null` with it, a microtask later. */
function thrown(module: PageModule): boolean {
  return module.status === 'errored' && module.error !== null;
}

/**
 * Whether a value is an error of the host's realm, asked without running
 * anything of the page's: its prototype chain read one link at a time, a
 * proxy anywhere in it the page's, whose `getPrototypeOf` would run.
 */
function isHostError(value: unknown): value is Error {
  let at: unknown = value;
  while (at !== null && (typeof at === 'object' || typeof at === 'function')) {
    if (types.isProxy(at)) return false;
    if (at === Error.prototype) return true;
    at = Object.getPrototypeOf(at);
  }
  return false;
}

/** A value's own data property, read without running anything of the
 *  page's: undefined from a proxy, or where the property is an accessor. */
function ownData(value: unknown, key: string): unknown {
  if (
    value === null ||
    (typeof value !== 'object' && typeof value !== 'function')
  ) {
    return undefined;
  }
  if (types.isProxy(value)) return undefined;
  const found = Object.getOwnPropertyDescriptor(value, key);
  return found && 'value' in found ? found.value : undefined;
}

/** The message of an error of the host's own (`isHostError`), which the
 *  page's code cannot have changed, for the `TypeError` the page is handed:
 *  with its kind where that is another, and without where it is the same,
 *  which a page reported as `TypeError: TypeError: …`. */
function messageOf(error: Error): string {
  return error.name === 'TypeError'
    ? error.message
    : `${error.name}: ${error.message}`;
}
