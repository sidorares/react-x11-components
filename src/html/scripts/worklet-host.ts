// A page's worklets, on the host: each one a global scope of its own, a
// context with the few names its kind of worklet has, into which
// `addModule` fetches a module graph and runs it (HTML 8.1.5, Worklets 1).
//
// What a worklet is for is out of reach here: an audio worklet's processors
// would run on a render thread that a silent Web Audio has none of
// (`webaudio.ts`), and a paint worklet's painters for a `paint()` image the
// cascade reads none of. What is here is what a page can see: the module
// graph fetched as the document's for the worklet's destination, held to its
// policies, its insecure requests upgraded, its `Referer` the document's;
// evaluated where nothing of the page's is, so what it registers is known;
// and the promise `addModule` answered settled as HTML settles it.
//
// Three things are load-bearing.
//
//   - **Nothing of the host's is handed to the context.** Every function a
//     worklet's code can reach is made in its context, from source text, so
//     none has the host's `Function` for its `constructor.constructor`; what
//     it registered is read back as a string.
//   - **Its string compilation is what the document's policies allow**: a
//     context's `codeGeneration` refuses `eval` and `Function` natively, and
//     WebAssembly's compile, where a policy without `'unsafe-eval'` or
//     `'wasm-unsafe-eval'` would (CSP 3, 4.4, which a worklet's global is
//     held to as its document's owner set says).
//   - **`import()` is refused**, as a worklet's is (HTML, "HostLoadImported
//     Module": a worklet's global scope has none), with the context's own
//     `TypeError`.

import type { VmContext, VmModule, VmScript } from './platform.js';
import { nodeModule } from './platform.js';

declare const URL: new (url: string, base?: string) => { href: string };

const vm = await nodeModule<VmModule>('vm');

/** A module of a worklet's, as the runtime has it (`vm.SourceTextModule`). */
interface WorkletModule {
  readonly identifier: string;
  readonly status: string;
  link(
    linker: (
      specifier: string,
      referencing: WorkletModule,
    ) => Promise<WorkletModule>,
  ): Promise<void>;
  evaluate(options?: { timeout?: number }): Promise<void>;
}
type ModuleClass = new (
  source: string,
  options: {
    context: VmContext;
    identifier: string;
    importModuleDynamically(): Promise<never>;
  },
) => WorkletModule;
const SourceTextModule = vm.SourceTextModule as ModuleClass | undefined;

/** The kinds of worklet a page has: an audio worklet's global and a paint
 *  worklet's (Web Audio 1, 1.32; CSS Painting API 1, 4). */
export type WorkletKind = 'audio' | 'paint';

/** What a worklet's global scope is given, as source text run in it. */
function scopeSource(kind: WorkletKind, sampleRate: number): string {
  return `(() => {
    'use strict';
    // what the scope's own code is not to change of what it registers
    const stringify = JSON.stringify;
    const construct = Reflect.construct;
    const iterator = Symbol.iterator;
    const String_ = String;
    const Number_ = Number;
    const fround = Math.fround;
    const isFinite_ = Number.isFinite;
    const names = [];
    const define = (name, value) => Object.defineProperty(globalThis, name, {
      value, writable: true, configurable: true, enumerable: false });
    class DOMException extends Error {
      constructor(message = '', name = 'Error') {
        super(String_(message));
        Object.defineProperty(this, 'name', { value: String_(name),
          writable: true, configurable: true });
      }
    }
    define('DOMException', DOMException);
    const isConstructor = (f) => {
      if (typeof f !== 'function') return false;
      try { construct(function () {}, [], f); return true; } catch { return false; }
    };
    /** A float a descriptor names, as Web IDL converts one. */
    const float = (v, fallback) => {
      if (v === undefined) return fallback;
      const n = fround(Number_(v));
      if (!isFinite_(n)) throw new TypeError('A descriptor value is no finite float.');
      return n;
    };
    /** An AudioParamDescriptor, its members read as Web IDL reads a
     *  dictionary's: in order of their names (Web Audio 1, 1.32.4.1). */
    const descriptor = (d) => {
      if (d === null || (typeof d !== 'object' && typeof d !== 'function')) {
        throw new TypeError('A parameter descriptor is no dictionary.');
      }
      const rateGiven = d.automationRate;
      const automationRate = rateGiven === undefined ? 'a-rate' : String_(rateGiven);
      if (automationRate !== 'a-rate' && automationRate !== 'k-rate') {
        throw new TypeError('The provided value is not a valid enum value of type AutomationRate.');
      }
      const defaultValue = float(d.defaultValue, 0);
      const maxValue = float(d.maxValue, 3.4028234663852886e38);
      const minValue = float(d.minValue, -3.4028234663852886e38);
      const nameGiven = d.name;
      if (nameGiven === undefined) throw new TypeError('A parameter descriptor has no name.');
      return { automationRate, defaultValue, maxValue, minValue, name: String_(nameGiven) };
    };
    const register = (what) => function (name, definition) {
      name = String_(name);
      if (name === '') throw new TypeError('The name of a ' + what + ' is empty.');
      if (typeof definition !== 'function') {
        throw new TypeError('A ' + what + ' is a class.');
      }
      if (names.some((entry) => entry[0] === name)) {
        throw new TypeError('A ' + what + ' named ' + name + ' is registered already.');
      }
      names.push([name, []]);
    };
    /** registerProcessor (Web Audio 1, 1.32.2.1): a name not yet had, a
     *  constructor whose prototype is an object, and the parameters its
     *  descriptors say, whose names are its own and whose defaults are in
     *  their ranges. */
    const registerProcessor = function (name, processorCtor) {
      name = String_(name);
      if (name === '') {
        throw new DOMException('The name of a processor is empty.', 'NotSupportedError');
      }
      if (names.some((entry) => entry[0] === name)) {
        throw new DOMException('A processor named ' + name + ' is registered already.',
          'NotSupportedError');
      }
      if (!isConstructor(processorCtor)) {
        throw new TypeError('A processor is a constructor.');
      }
      const prototype = processorCtor.prototype;
      if (prototype === null || (typeof prototype !== 'object' && typeof prototype !== 'function')) {
        throw new TypeError("A processor's prototype is an object.");
      }
      const given = processorCtor.parameterDescriptors;
      const params = [];
      if (given !== undefined) {
        if (given === null || (typeof given !== 'object' && typeof given !== 'function') ||
            typeof given[iterator] !== 'function') {
          throw new TypeError("A processor's parameterDescriptors are a sequence.");
        }
        for (const d of given) params.push(descriptor(d));
        for (let i = 0; i < params.length; i += 1) {
          const p = params[i];
          for (let j = 0; j < i; j += 1) {
            if (params[j].name === p.name) {
              throw new DOMException('Two parameters are named ' + p.name + '.',
                'NotSupportedError');
            }
          }
          if (p.defaultValue < p.minValue || p.defaultValue > p.maxValue) {
            throw new DOMException('The default of ' + p.name + ' is outside its range.',
              'InvalidStateError');
          }
        }
      }
      names.push([name, params]);
    };
    Object.defineProperty(globalThis, '__registered', {
      value: () => stringify(names) });
    const nothing = () => {};
    define('console', { log: nothing, info: nothing, warn: nothing, error: nothing,
      debug: nothing, trace: nothing, assert: nothing });
    ${
      kind === 'audio'
        ? `define('registerProcessor', registerProcessor);
    define('AudioWorkletProcessor', class AudioWorkletProcessor {});
    define('sampleRate', ${Number(sampleRate) || 0});
    define('currentFrame', 0);
    define('currentTime', 0);`
        : `define('registerPaint', register('painter'));
    define('devicePixelRatio', 1);`
    }
  })()`;
}

/** An `AudioParamDescriptor` a processor registered, as the host reads it
 *  back (Web Audio 1, 1.32.4.1). */
export interface WorkletParam {
  name: string;
  defaultValue: number;
  minValue: number;
  maxValue: number;
  automationRate: 'a-rate' | 'k-rate';
}

/** What a scope has registered, read back from its string: each name and
 *  a processor's parameters, and nothing a scope's code made of it that is
 *  not that shape. */
export function readRegistered(text: unknown): [string, WorkletParam[]][] {
  let list: unknown;
  try {
    list = typeof text === 'string' ? JSON.parse(text) : [];
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const num = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : 0;
  return list.flatMap((entry): [string, WorkletParam[]][] => {
    // a scope before parameters said its names alone
    if (typeof entry === 'string') return [[entry, []]];
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') return [];
    const params = Array.isArray(entry[1]) ? entry[1] : [];
    return [
      [
        entry[0],
        params.flatMap((p: Record<string, unknown>) =>
          p && typeof p.name === 'string'
            ? [
                {
                  name: p.name,
                  defaultValue: num(p.defaultValue),
                  minValue: num(p.minValue),
                  maxValue: num(p.maxValue),
                  automationRate:
                    p.automationRate === 'k-rate' ? 'k-rate' : 'a-rate',
                } as WorkletParam,
              ]
            : [],
        ),
      ],
    ];
  });
}

/** What the host hands the worklets. */
export interface WorkletSeams {
  /** A module's source as the document fetches it for a worklet, with the
   *  worklet's destination and its credentials mode, held to the document's
   *  policies; null where it was refused or failed. */
  fetch(
    url: string,
    destination: string,
    credentials: string,
  ): Promise<string | null>;
  /** Whether the document's policies let a string be compiled, and
   *  WebAssembly. */
  compiles(): { strings: boolean; wasm: boolean };
}

/** How `addModule` came out: `ok` and the names now registered, `abort`
 *  where a module of its graph did not come (an `AbortError`), or the
 *  name of the error a module of it could not be compiled with. */
export interface WorkletAdded {
  status: 'ok' | 'abort' | 'syntax';
  /** Each name its scope has registered, with a processor's parameters. */
  names: [string, WorkletParam[]][];
}

interface Scope {
  context: VmContext;
  /** What an `import()` in it is answered with. */
  refuse(): Promise<never>;
  /** Each module by its URL, which a second `addModule` of it finds. */
  modules: Map<string, Promise<WorkletModule>>;
}

/** A document's worklets, by the number its page gave each. */
export class PageWorklets {
  private readonly _scopes = new Map<number, Scope>();

  constructor(private readonly _seams: WorkletSeams) {}

  /** A worklet's scope, made the first time it is asked for. */
  private _scope(id: number, kind: WorkletKind, sampleRate: number): Scope {
    let scope = this._scopes.get(id);
    if (!scope) {
      const { strings, wasm } = this._seams.compiles();
      // its global an object of no prototype, so `this.constructor` reaches
      // nothing of the host's (the engine's rule 1), and an `import()` in
      // code compiled with no callback of its own refused as one in a
      // module is (rule 5)
      let context: VmContext | null = null;
      const refuse = (): Promise<never> =>
        Promise.reject(
          new vm.Script(
            `new TypeError('A worklet cannot import().')`,
          ).runInContext(context!),
        );
      context = vm.createContext(Object.create(null), {
        name: `${kind} worklet`,
        codeGeneration: { strings, wasm },
        importModuleDynamically: refuse as never,
      });
      (
        new vm.Script(scopeSource(kind, sampleRate), {
          importModuleDynamically: refuse as never,
        }) as VmScript
      ).runInContext(context);
      scope = { context, modules: new Map(), refuse };
      this._scopes.set(id, scope);
    }
    return scope;
  }

  /** A module of a scope's graph, fetched and compiled once a URL. */
  private _module(
    scope: Scope,
    url: string,
    destination: string,
    credentials: string,
  ): Promise<WorkletModule> {
    let module = scope.modules.get(url);
    if (!module) {
      module = this._seams.fetch(url, destination, credentials).then((code) => {
        if (code === null) throw new WorkletFetchError(url);
        return new SourceTextModule!(code, {
          context: scope.context,
          identifier: url,
          importModuleDynamically: scope.refuse,
        });
      });
      // a module that did not come is asked for again by the next
      // `addModule`, as HTML's module map keeps none for it
      module.catch(() => {
        if (scope.modules.get(url) === module) scope.modules.delete(url);
      });
      scope.modules.set(url, module);
    }
    return module;
  }

  /**
   * `addModule` (HTML 8.1.5.2): the graph at `url` fetched into the
   * worklet's scope, linked and run. What its code throws as it runs is its
   * own, and leaves the module added; a module of the graph that did not
   * come is an `abort`, and one that does not compile a `syntax`.
   */
  async add(
    id: number,
    kind: WorkletKind,
    url: string,
    credentials: string,
    sampleRate = 0,
  ): Promise<WorkletAdded> {
    const scope = this._scope(id, kind, sampleRate);
    const destination = `${kind}worklet`;
    const names = (): [string, WorkletParam[]][] => {
      try {
        return readRegistered(
          (
            new vm.Script('__registered()', {
              importModuleDynamically: scope.refuse as never,
            }) as VmScript
          ).runInContext(scope.context),
        );
      } catch {
        return [];
      }
    };
    if (!SourceTextModule) return { status: 'abort', names: names() };
    let root: WorkletModule;
    try {
      root = await this._module(scope, url, destination, credentials);
      if (root.status === 'unlinked') {
        await root.link((specifier, referencing) => {
          let to: string;
          try {
            to = new URL(specifier, referencing.identifier).href;
          } catch {
            return Promise.reject(new WorkletFetchError(specifier));
          }
          return this._module(scope, to, destination, credentials);
        });
      }
    } catch (error) {
      return {
        status: error instanceof WorkletFetchError ? 'abort' : 'syntax',
        names: names(),
      };
    }
    try {
      if (root.status === 'linked') await root.evaluate({ timeout: 2000 });
    } catch {
      // what it threw is its global scope's to report, and the module is
      // added all the same
    }
    return { status: 'ok', names: names() };
  }

  /** The worklets are let go with their document. */
  dispose(): void {
    this._scopes.clear();
  }
}

/** A module of a worklet's graph that did not come. */
class WorkletFetchError extends Error {
  constructor(url: string) {
    super(`A worklet's module did not load: ${url}`);
  }
}
