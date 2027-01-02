// A page's worklets, on the host: each one a global scope of its own, a
// context with the few names its kind of worklet has, into which
// `addModule` fetches a module graph and runs it (HTML 8.1.5, Worklets 1).
//
// An audio worklet's processors run a quantum at a time as an offline render
// reaches them (`webaudio.ts`), and a paint worklet's painters as a `paint()`
// image is asked for (`paint-images.ts`). What is here is the module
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
import { builtinModule } from './platform.js';
import { paintScope } from './paint-scope.js';
import { FACADE, lockStacks } from './stacks.js';
import { workletScope } from './worklet-scope.js';

// the runtime's own, which the build's types leave out

/** What locks a scope's stacks (`lockStacks`), run in it as the engine runs
 *  it in a page's realm, with the one name a transpiler may call that it does
 *  not define (tsx keeps a function's name with a `__name` helper). The
 *  scope's own code, compiled at no file, is `evalmachine.<anonymous>`,
 *  whose frames it leaves out as the facade's. */
const STACKS = `(function () {
  'use strict';
  const __name = (target, value) => {
    try { Object.defineProperty(target, 'name', { value, configurable: true }); } catch {}
    return target;
  };
  (${lockStacks.toString()})(${JSON.stringify(FACADE)});
})()`;

declare const URL: new (url: string, base?: string) => { href: string };

const vm = builtinModule<VmModule>('vm');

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

/** What a worklet's global scope is given, as source text run in it
 *  (`worklet-scope.ts`). */
function scopeSource(
  kind: WorkletKind,
  sampleRate: number,
  quantum = 128,
): string {
  // with the one name a transpiler may call that the scope does not define,
  // as the facade's source has it (`engine.ts`'s `INSTALL`)
  return `(() => {
    const __name = (target, value) => {
      try { Object.defineProperty(target, 'name', { value, configurable: true }); } catch {}
      return target;
    };
    const scope = (${workletScope.toString()})(${JSON.stringify(kind)}, ${
      Number(sampleRate) || 0
    }, ${Number(quantum) || 128});
    ${kind === 'paint' ? `(${paintScope.toString()})(scope);` : ''}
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

/** A module that imports another: its URL, which the import's request is
 *  referred by, and the policy its response set for what it imports. */
export interface WorkletImporter {
  referrer: string;
  policy: string;
}

/** What the host hands the worklets. */
export interface WorkletSeams {
  /** A module's source as the document fetches it for a worklet, with the
   *  worklet's destination and its credentials mode, held to the document's
   *  policies, and where its response landed; null where it was refused or
   *  failed. `from` is the module that imports it. */
  fetch(
    url: string,
    destination: string,
    credentials: string,
    from?: WorkletImporter,
  ): Promise<{ text: string; url: string; policy: string } | null>;
  /** Whether the document's policies let a string be compiled, and
   *  WebAssembly. */
  compiles(): { strings: boolean; wasm: boolean };
  /** The page's `performance.now()`, which a scope's code reads. */
  now(): number;
}

/** How `addModule` came out: `ok` and the names now registered, `abort`
 *  where a module of its graph did not come (an `AbortError`), `type` where
 *  one imports what names no module (a `TypeError`), or the
 *  name of the error a module of it could not be compiled with. */
export interface WorkletAdded {
  status: 'ok' | 'abort' | 'syntax' | 'type';
  /** Each name its scope has registered, with a processor's parameters. */
  names: [string, WorkletParam[]][];
}

interface Scope {
  context: VmContext;
  /** What an `import()` in it is answered with. */
  refuse(): Promise<never>;
  /** Each module by its URL, which a second `addModule` of it finds. */
  modules: Map<string, Promise<WorkletModule>>;
  /** Each hook's call compiled once (`_hook`): a script compiled with an
   *  \`importModuleDynamically\` keeps no code cache, and an audio
   *  worklet's processor is called a quantum at a time. */
  calls: Map<string, VmScript>;
}

/** A document's worklets, by the number its page gave each. */
export class PageWorklets {
  private readonly _scopes = new Map<number, Scope>();

  constructor(private readonly _seams: WorkletSeams) {}

  /** A worklet's scope, made the first time it is asked for. */
  /** Each scope's render quantum size, as its context's says it
   *  (`quantum`), which its global's `renderQuantumSize` is. */
  private readonly _quanta = new Map<number, number>();

  /** The render quantum size of the context a scope is of, told before
   *  anything is asked of the scope. */
  quantum(id: number, size: number): void {
    this._quanta.set(id, size);
  }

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
      // its stacks locked to the module's own frames before anything runs,
      // as a page's are: a processor read the host's frames and the
      // install's absolute paths off any error it made, and posted them
      (
        new vm.Script(STACKS, {
          importModuleDynamically: refuse as never,
        }) as VmScript
      ).runInContext(context);
      (
        new vm.Script(
          scopeSource(kind, sampleRate, this._quanta.get(id) ?? 128),
          {
            importModuleDynamically: refuse as never,
          },
        ) as VmScript
      ).runInContext(context);
      scope = { context, modules: new Map(), refuse, calls: new Map() };
      this._scopes.set(id, scope);
    }
    return scope;
  }

  /** What each module's response set its own imports' referrer policy to. */
  private readonly _policies = new WeakMap<WorkletModule, string>();

  /** A module of a scope's graph, fetched and compiled once a URL. */
  private _module(
    scope: Scope,
    url: string,
    destination: string,
    credentials: string,
    from?: WorkletModule,
  ): Promise<WorkletModule> {
    let module = scope.modules.get(url);
    if (!module) {
      const importer = from && {
        referrer: from.identifier,
        policy: this._policies.get(from) ?? '',
      };
      module = this._seams
        .fetch(url, destination, credentials, importer)
        .then((came) => {
          if (!came) throw new WorkletFetchError(url);
          const made = new SourceTextModule!(came.text, {
            context: scope.context,
            identifier: came.url,
            importModuleDynamically: scope.refuse,
          });
          this._policies.set(made, came.policy);
          return made;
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
            // a URL, or one relative to its importer, which says so: a
            // worklet has no import map for a bare name to be in
            to = /^\.{0,2}\//.test(specifier)
              ? new URL(specifier, referencing.identifier).href
              : new URL(specifier).href;
          } catch {
            return Promise.reject(new WorkletSpecifierError(specifier));
          }
          return this._module(scope, to, destination, credentials, referencing);
        });
      }
    } catch (error) {
      return {
        status:
          error instanceof WorkletFetchError
            ? 'abort'
            : error instanceof WorkletSpecifierError
              ? 'type'
              : 'syntax',
        names: names(),
      };
    }
    try {
      if (root.status === 'linked') {
        this._give(scope, []);
        await root.evaluate({ timeout: 2000 });
      }
    } catch {
      // what it threw is its global scope's to report, and the module is
      // added all the same
    }
    return { status: 'ok', names: names() };
  }

  /** A hook of a scope's called with strings and numbers alone, and
   *  under the timeout a module's evaluation is (`worklet-scope.ts`): what
   *  it returns where that is a string or a number, or null where it threw,
   *  ran out or answered anything else. */
  private _hook(
    scope: Scope,
    name: string,
    args: (string | number)[],
  ): string | number | null {
    try {
      this._give(scope, args);
      const said = this._compiled(scope, `${name}()`).runInContext(
        scope.context,
        { timeout: 2000 },
      );
      // a string or a number, and nothing else: the callers `String()` what
      // they are handed, which on an object of the scope's would run its
      // `toString` in the host's call, so a hook that ever came to answer
      // one is answered as one that failed
      return typeof said === 'string' || typeof said === 'number' ? said : null;
    } catch {
      return null;
    }
  }

  /** A script of the host's for a scope, compiled once. */
  private _compiled(scope: Scope, code: string): VmScript {
    let script = scope.calls.get(code);
    if (!script) {
      script = new vm.Script(code, {
        importModuleDynamically: scope.refuse as never,
      }) as VmScript;
      scope.calls.set(code, script);
    }
    return script;
  }

  /** What the scope's code reads next: the page's time, and the arguments
   *  of the hook that is called. */
  private _give(scope: Scope, args: (string | number)[]): void {
    const give = this._compiled(scope, '__args').runInContext(
      scope.context,
    ) as (...a: (string | number)[]) => void;
    give(this._seams.now(), ...args);
  }

  /**
   * A processor made for an `AudioWorkletNode` (Web Audio 1, 1.32.4.2), in
   * its scope, with the node's options as `serializeClone` wrote them and
   * the context's frame: `ok`, `missing` where no processor has the name,
   * or `error` and what its constructor threw — its message and where it
   * was thrown, as JSON — which is the node's `processorerror`.
   */
  construct(
    id: number,
    sampleRate: number,
    port: number,
    name: string,
    options: string,
    frame: number,
  ): { status: 'ok' | 'missing' | 'error'; error: string } {
    const scope = this._scope(id, 'audio', sampleRate);
    const said = this._hook(scope, '__construct', [port, name, options, frame]);
    if (said === 'ok' || said === 'missing') return { status: said, error: '' };
    // what its constructor threw, read back as data alone
    let error: Record<string, unknown> = {};
    try {
      const read = JSON.parse(String(said)) as unknown;
      if (read && typeof read === 'object') {
        error = read as Record<string, unknown>;
      }
    } catch {}
    return {
      status: 'error',
      error: JSON.stringify({
        message: String(error.message ?? ''),
        filename: String(error.filename ?? ''),
        lineno: Number(error.lineno) || 0,
        colno: Number(error.colno) || 0,
      }),
    };
  }

  /** A quantum of a processor's (`worklet-scope.ts`'s `__process`): what
   *  it answers, as JSON, or null where its scope is gone or ran out. */
  process(
    id: number,
    sampleRate: number,
    port: number,
    frame: number,
    given: string,
  ): string | null {
    const scope = this._scope(id, 'audio', sampleRate);
    const said = this._hook(scope, '__process', [port, frame, given]);
    return typeof said === 'string' ? said : null;
  }

  /** A painter of a paint worklet's scope (`paint-scope.ts`'s `__paint`):
   *  what it reads, or, handed that, what it drew; null for none. */
  paint(id: number, name: string, given: string): string | null {
    const scope = this._scopes.get(id);
    const said = scope && this._hook(scope, '__paint', [name, given]);
    return typeof said === 'string' && said ? said : null;
  }

  /** A message to a port of an audio worklet's scope: 0 its own, the rest
   *  its processors'. */
  post(id: number, sampleRate: number, port: number, text: string): void {
    const scope = this._scope(id, 'audio', sampleRate);
    this._hook(scope, '__deliver', [port, text]);
  }

  /** What a scope has posted since it was last asked, each a port's number
   *  and the message as `serializeClone` writes it, and the names it has
   *  registered now, which a message it heard may have added to. */
  drain(id: number): {
    messages: [number, string][];
    names: [string, WorkletParam[]][];
  } {
    const scope = this._scopes.get(id);
    if (!scope) return { messages: [], names: [] };
    let messages: [number, string][] = [];
    try {
      const list = JSON.parse(
        String(this._hook(scope, '__drain', [])),
      ) as unknown;
      if (Array.isArray(list)) {
        messages = list.flatMap((m): [number, string][] =>
          Array.isArray(m) && typeof m[1] === 'string'
            ? [[Number(m[0]) || 0, m[1]]]
            : [],
        );
      }
    } catch {}
    return {
      messages,
      names: readRegistered(this._hook(scope, '__registered', [])),
    };
  }

  /** The worklets are let go with their document. */
  dispose(): void {
    this._scopes.clear();
  }
}

/** An import of what names no module (HTML 8.1.5.5, "resolve a module
 *  specifier"). */
class WorkletSpecifierError extends Error {
  constructor(specifier: string) {
    super(`A worklet's module imports no URL: ${specifier}`);
  }
}

/** A module of a worklet's graph that did not come. */
class WorkletFetchError extends Error {
  constructor(url: string) {
    super(`A worklet's module did not load: ${url}`);
  }
}
